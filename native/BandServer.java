package id.bandsync.app;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.Supplier;
import org.json.*;

/** Server room di dalam HP Host: HTTP + WebSocket (port 3000) dan penemuan otomatis (UDP 3001). */
public class BandServer {
    static final int PORT = 3000, DISCOVERY = 3001, MAX = 6;
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private final Set<Conn> conns = ConcurrentHashMap.newKeySet();
    private final Map<String, File> files = new HashMap<>();
    private String trackId, trackName, pendingId, pendingName;
    private String[] stems, pendingStems;
    private int pendingCount, pendingGot;
    private double pendingDuration;
    private double duration, position, target, calBusy, bpm = 120;
    private boolean playing;

    static double now() { return System.nanoTime() / 1e6; }

    static class Conn {
        final Socket socket;
        final DataOutputStream out;
        final ExecutorService writer = Executors.newSingleThreadExecutor();
        JSONObject peer; // null = masih di lobby
        Conn(Socket s, OutputStream o) { socket = s; out = new DataOutputStream(new BufferedOutputStream(o)); }
        void send(String text) { frame(1, () -> text.getBytes(StandardCharsets.UTF_8)); }
        void frame(int op, Supplier<byte[]> body) {
            try {
                writer.execute(() -> {
                    try {
                        byte[] d = body.get();
                        out.write(0x80 | op);
                        if (d.length < 126) out.write(d.length);
                        else if (d.length < 65536) { out.write(126); out.writeShort(d.length); }
                        else { out.write(127); out.writeLong(d.length); }
                        out.write(d);
                        out.flush();
                    } catch (IOException e) { close(); }
                });
            } catch (RejectedExecutionException ignored) { }
        }
        void close() {
            writer.shutdown();
            try { socket.close(); } catch (IOException ignored) { }
        }
    }

    public void start() throws IOException {
        ServerSocket server = new ServerSocket(PORT);
        DatagramSocket udp = new DatagramSocket(DISCOVERY);
        pool.execute(() -> {
            while (!server.isClosed()) {
                try { Socket s = server.accept(); pool.execute(() -> serve(s)); } catch (IOException ignored) { }
            }
        });
        pool.execute(() -> {
            byte[] answer = "BANDSYNC!".getBytes();
            while (!udp.isClosed()) {
                try {
                    DatagramPacket p = new DatagramPacket(new byte[16], 16);
                    udp.receive(p);
                    if (new String(p.getData(), 0, p.getLength()).equals("BANDSYNC?"))
                        udp.send(new DatagramPacket(answer, answer.length, p.getSocketAddress()));
                } catch (IOException ignored) { }
            }
        });
        Executors.newSingleThreadScheduledExecutor().scheduleAtFixedRate(() -> {
            synchronized (this) {
                if (playing && pos() >= duration) { playing = false; position = 0; broadcast(); }
            }
        }, 500, 500, TimeUnit.MILLISECONDS);
    }

    /** Cari Host di jaringan yang sama. Mengembalikan IP, atau null. */
    public static String discover(int timeoutMs) throws IOException {
        try (DatagramSocket s = new DatagramSocket()) {
            s.setBroadcast(true);
            s.setSoTimeout(timeoutMs);
            byte[] q = "BANDSYNC?".getBytes();
            for (NetworkInterface n : Collections.list(NetworkInterface.getNetworkInterfaces()))
                for (InterfaceAddress a : n.getInterfaceAddresses())
                    if (a.getBroadcast() != null)
                        try { s.send(new DatagramPacket(q, q.length, a.getBroadcast(), DISCOVERY)); } catch (IOException ignored) { }
            DatagramPacket reply = new DatagramPacket(new byte[16], 16);
            s.receive(reply);
            return reply.getAddress().getHostAddress();
        } catch (SocketTimeoutException e) {
            return null;
        }
    }

    private static String line(InputStream in) throws IOException {
        StringBuilder b = new StringBuilder();
        for (int c; (c = in.read()) != '\n'; ) {
            if (c < 0 || b.length() > 8192) throw new EOFException();
            if (c != '\r') b.append((char) c);
        }
        return b.toString();
    }

    private void serve(Socket s) {
        Conn c = null;
        try {
            s.setSoTimeout(15000);
            DataInputStream in = new DataInputStream(new BufferedInputStream(s.getInputStream()));
            OutputStream out = s.getOutputStream();
            String[] request = line(in).split(" ");
            Map<String, String> headers = new HashMap<>();
            for (String l; !(l = line(in)).isEmpty(); ) {
                int i = l.indexOf(':');
                if (i > 0) headers.put(l.substring(0, i).toLowerCase(Locale.ROOT), l.substring(i + 1).trim());
            }
            String key = headers.get("sec-websocket-key");
            if (key == null) { http(s, request[0], request[1], headers, in, out); return; }

            byte[] sha = MessageDigest.getInstance("SHA-1")
                .digest((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").getBytes(StandardCharsets.US_ASCII));
            out.write(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: "
                + Base64.getEncoder().encodeToString(sha) + "\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
            s.setSoTimeout(0);
            s.setTcpNoDelay(true);
            c = new Conn(s, out);
            conns.add(c);
            synchronized (this) { c.send(lobby()); }

            while (true) {
                int b0 = in.readUnsignedByte(), b1 = in.readUnsignedByte();
                long len = b1 & 127;
                if (len == 126) len = in.readUnsignedShort();
                else if (len == 127) len = in.readLong();
                if (len < 0 || len > 65536 || (b0 & 15) == 8) break;
                byte[] mask = new byte[4], data = new byte[(int) len];
                in.readFully(mask);
                in.readFully(data);
                for (int i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
                if ((b0 & 15) == 9) c.frame(10, () -> data);
                if ((b0 & 15) != 1) continue;
                double t1 = now();
                JSONObject m = new JSONObject(new String(data, StandardCharsets.UTF_8));
                if (m.optString("type").equals("PING")) {
                    double t0 = m.getDouble("t0");
                    c.frame(1, () -> ("{\"type\":\"PONG\",\"t0\":" + t0 + ",\"t1\":" + t1 + ",\"t2\":" + now() + "}").getBytes());
                } else handle(c, m);
            }
        } catch (Exception ignored) {
        } finally {
            if (c == null) { try { s.close(); } catch (IOException ignored) { } }
            else {
                c.close();
                synchronized (this) { if (conns.remove(c)) broadcast(); }
            }
        }
    }

    private void http(Socket s, String method, String url, Map<String, String> headers, DataInputStream in, OutputStream out) throws Exception {
        String[] u = url.split("\\?", 2);
        if (method.equals("OPTIONS")) reply(out, "204 No Content", new byte[0]);
        else if (method.equals("POST") && u[0].equals("/upload") && u.length == 2 && s.getInetAddress().isLoopbackAddress()) {
            Map<String, String> q = new HashMap<>();
            for (String pair : u[1].split("&")) {
                String[] kv = pair.split("=", 2);
                q.put(kv[0], URLDecoder.decode(kv[1], "UTF-8"));
            }
            File f = File.createTempFile("stem", ".wav");
            f.deleteOnExit();
            try (OutputStream file = new FileOutputStream(f)) {
                byte[] buf = new byte[65536];
                for (long left = Long.parseLong(headers.get("content-length")); left > 0; ) {
                    int n = in.read(buf, 0, (int) Math.min(buf.length, left));
                    if (n < 0) throw new EOFException();
                    file.write(buf, 0, n);
                    left -= n;
                }
            }
            synchronized (this) { store(q, f); }
            reply(out, "200 OK", new byte[0]);
        } else {
            File f;
            synchronized (this) { f = files.get(u[0].startsWith("/tracks/") ? u[0].substring(8) : ""); }
            if (f == null) { reply(out, "404 Not Found", new byte[0]); return; }
            head(out, "200 OK", f.length());
            try (InputStream data = new FileInputStream(f)) {
                byte[] buf = new byte[65536];
                for (int n; (n = data.read(buf)) > 0; ) out.write(buf, 0, n);
            }
            out.flush();
        }
    }

    /** Simpan satu stem; setelah semua stem masuk, lagu diumumkan ke semua perangkat. */
    private void store(Map<String, String> q, File f) {
        String set = q.get("set");
        if (!set.equals(pendingId)) {
            pendingId = set;
            pendingCount = Integer.parseInt(q.get("count"));
            pendingStems = new String[pendingCount];
            pendingGot = 0;
            pendingDuration = 0;
            pendingName = q.get("name");
        }
        int i = Integer.parseInt(q.get("i"));
        files.put(set + "/" + i, f);
        pendingStems[i] = q.get("stem");
        pendingDuration = Math.max(pendingDuration, Double.parseDouble(q.get("duration")));
        if (++pendingGot < pendingCount) return;
        for (Iterator<Map.Entry<String, File>> it = files.entrySet().iterator(); it.hasNext(); ) {
            Map.Entry<String, File> e = it.next();
            if (!e.getKey().startsWith(set + "/")) { e.getValue().delete(); it.remove(); }
        }
        trackId = set;
        trackName = pendingName;
        stems = pendingStems;
        duration = pendingDuration;
        playing = false;
        position = 0;
        broadcast();
    }

    private static void head(OutputStream out, String status, long length) throws IOException {
        out.write(("HTTP/1.1 " + status + "\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, POST\r\n"
            + "Access-Control-Allow-Headers: *\r\nAccess-Control-Allow-Private-Network: true\r\nContent-Type: audio/wav\r\n"
            + "Content-Length: " + length + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
    }

    private static void reply(OutputStream out, String status, byte[] body) throws IOException {
        head(out, status, body.length);
        out.write(body);
        out.flush();
    }

    private double pos() { return playing ? position + Math.max(0, now() - target) / 1000 : position; }

    private Conn hostConn() {
        for (Conn c : conns) if (c.peer != null && c.peer.optBoolean("host")) return c;
        return null;
    }

    private int peerCount() {
        int n = 0;
        for (Conn c : conns) if (c.peer != null) n++;
        return n;
    }

    private String lobby() throws JSONException {
        Conn h = hostConn();
        return new JSONObject().put("type", "LOBBY").put("host", h == null ? JSONObject.NULL : h.peer.getString("name"))
            .put("count", peerCount()).put("max", MAX).put("song", trackName == null ? JSONObject.NULL : trackName)
            .put("playing", playing).toString();
    }

    private void broadcast() {
        try {
            JSONObject state = new JSONObject().put("playing", playing).put("targetServerTime", target)
                .put("position", position).put("bpm", bpm).put("track", trackId == null ? JSONObject.NULL
                    : new JSONObject().put("id", trackId).put("name", trackName).put("duration", duration)
                    .put("stems", new JSONArray(Arrays.asList(stems))));
            JSONArray peers = new JSONArray();
            for (Conn c : conns) if (c.peer != null) peers.put(c.peer);
            for (Conn c : conns)
                c.send(c.peer == null ? lobby() : new JSONObject().put("type", "STATE").put("state", state)
                    .put("peers", peers).put("you", c.peer).toString());
        } catch (JSONException ignored) { }
    }

    private synchronized void handle(Conn c, JSONObject m) throws Exception {
        String type = m.optString("type");
        if (type.equals("HELLO")) {
            String id = m.getString("id"), name = m.optString("name");
            for (Conn old : conns)
                if (old != c && old.peer != null && old.peer.getString("id").equals(id)) { conns.remove(old); old.close(); }
            boolean host = m.optBoolean("host") && c.socket.getInetAddress().isLoopbackAddress();
            int members = peerCount() - (hostConn() == null ? 0 : 1);
            if (!host && members >= MAX - 1) { c.send("{\"type\":\"FULL\"}"); return; }
            c.peer = new JSONObject().put("id", id).put("name", name.substring(0, Math.min(24, name.length())))
                .put("host", host).put("ready", JSONObject.NULL).put("rtt", JSONObject.NULL);
            c.socket.setSoTimeout(70000); // klien aktif mengirim PING tiap 10 detik
            broadcast();
            return;
        }
        if (c.peer == null) return;
        if (type.equals("STATUS")) {
            c.peer.put("ready", m.opt("ready") == null ? JSONObject.NULL : m.opt("ready"));
            c.peer.put("rtt", m.opt("rtt") == null ? JSONObject.NULL : m.opt("rtt"));
            broadcast();
            return;
        }
        if (type.equals("CAL_REQ")) {
            Conn h = hostConn();
            if (h == null || h == c || playing || now() < calBusy) { c.send("{\"type\":\"CAL_FAIL\"}"); return; }
            calBusy = now() + 4000;
            String cal = new JSONObject().put("type", "CAL").put("targetServerTime", now() + 1500).toString();
            h.send(cal);
            c.send(cal);
            return;
        }
        if (!c.peer.optBoolean("host") || trackId == null) return;
        boolean start = false;
        if (type.equals("PLAY") && now() >= calBusy) {
            start = true;
            for (Conn p : conns) if (p.peer != null && !trackId.equals(p.peer.optString("ready"))) start = false;
        }
        if (type.equals("PAUSE")) { position = pos(); playing = false; }
        if (type.equals("STOP")) { position = 0; playing = false; }
        if (type.equals("SEEK")) {
            position = Math.min(duration, Math.max(0, m.optDouble("position", 0)));
            start = playing;
        }
        if (type.equals("BPM")) bpm = Math.min(300, Math.max(30, m.optDouble("bpm", 120)));
        if (start) { target = now() + 1500; playing = true; }
        broadcast();
    }
}
