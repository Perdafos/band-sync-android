import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { WebSocketServer, WebSocket } from 'ws'
import { createServer } from 'node:https'
import { existsSync, readFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { createClient } from '@supabase/supabase-js'

const PORT = Number(process.env.PORT) || 3000
const HOST = process.env.HOST ?? '0.0.0.0'
const KEY = process.env.BAND_KEY ?? ''

const supabase =
  process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY
    ? createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
    : null

const now = () => performance.now()
type Peer = { id: string; name: string; host: boolean; ready: string | null; rtt: number | null }
const peers = new Map<WebSocket, Peer>()
const tracks = new Map<string, ArrayBuffer>()
const memoryRooms = new Map<string, { id: string; name: string; created_at: string }>()

const state = {
  track: null as null | { id: string; name: string; duration: number; stems: string[] },
  playing: false,
  targetServerTime: 0,
  position: 0,
  bpm: 120,
}

const position = () =>
  state.playing ? state.position + Math.max(0, now() - state.targetServerTime) / 1000 : state.position

const MAX = 6
let wss: WebSocketServer
let host: { id: string; name: string; until: number } | null = null
let calBusyUntil = 0

const lobby = () =>
  JSON.stringify({
    type: 'LOBBY',
    host: host?.name ?? null,
    hostId: host?.id,
    count: peers.size,
    max: MAX,
    song: state.track?.name ?? null,
    playing: state.playing,
    locked: !!KEY,
  })

function broadcast() {
  const list = [...peers.values()]
  for (const ws of wss.clients) {
    if (ws.readyState !== WebSocket.OPEN) continue
    const me = peers.get(ws)
    ws.send(me ? JSON.stringify({ type: 'STATE', state, peers: list, you: me }) : lobby())
  }
}

const halt = (at: number) => {
  state.playing = false
  state.position = at
}

const app = new Hono()
app.use('*', cors({ origin: '*' }))

let pending = { id: '', count: 0, names: [] as string[], got: 0, duration: 0, name: '' }

app.post('/upload', async (c) => {
  const q = c.req.query()
  if ((KEY && q.key !== KEY) || !host || host.id !== q.cid) return c.text('ditolak', 403)
  const data = await c.req.arrayBuffer()
  if (pending.id !== q.set) {
    pending = { id: q.set, count: Number(q.count), names: [], got: 0, duration: 0, name: q.name ?? '' }
  }
  tracks.set(`${q.set}/${q.i}`, data)
  pending.names[Number(q.i)] = q.stem ?? ''
  pending.duration = Math.max(pending.duration, Number(q.duration))

  if (++pending.got === pending.count) {
    for (const k of [...tracks.keys()]) if (!k.startsWith(`${q.set}/`)) tracks.delete(k)
    state.track = { id: q.set, name: pending.name, duration: pending.duration, stems: pending.names }
    halt(0)
    broadcast()

    // Simpan permanen ke Supabase Storage & tabel songs (non-blocking)
    if (supabase) {
      const { id, count, names, duration, name } = pending
      ;(async () => {
        try {
          const stemMeta = []
          for (let i = 0; i < count; i++) {
            const buf = tracks.get(`${id}/${i}`)
            if (!buf) continue
            const path = `${id}/${i}.wav`
            await supabase.storage.from('stems').upload(path, buf, {
              contentType: 'audio/wav',
              upsert: true,
            })
            stemMeta.push({ name: names[i], path })
          }
          await supabase.from('songs').upsert({
            id,
            name,
            bpm: state.bpm,
            duration,
            stems: stemMeta,
          })
        } catch (err) {
          console.error('Supabase upload error:', err)
        }
      })()
    }
  }
  return c.json({ ok: true })
})

app.get('/tracks/:set/:i', async (c) => {
  if (KEY && c.req.query('key') !== KEY) return c.text('ditolak', 403)
  const set = c.req.param('set')
  const i = c.req.param('i')
  const key = `${set}/${i}`
  let data = tracks.get(key)

  // Fallback: jika tidak ada di RAM, ambil dari Supabase Storage
  if (!data && supabase) {
    const { data: blob, error } = await supabase.storage.from('stems').download(`${set}/${i}.wav`)
    if (!error && blob) {
      data = await blob.arrayBuffer()
      tracks.set(key, data)
    }
  }

  return data ? c.body(data, 200, { 'Content-Type': 'audio/wav' }) : c.notFound()
})

app.get('/songs', async (c) => {
  if (!supabase) return c.json([])
  const { data, error } = await supabase.from('songs').select('*').order('created_at', { ascending: false })
  if (error) return c.json({ error: error.message }, 500)
  return c.json(data)
})

// CRUD Room tersimpan (Supabase + fallback in-memory)
app.get('/rooms', async (c) => {
  if (supabase) {
    const { data, error } = await supabase
      .from('rooms')
      .select('*')
      .order('created_at', { ascending: false })
    if (error) return c.json({ error: error.message }, 500)
    return c.json(data)
  }
  return c.json([...memoryRooms.values()])
})

app.post('/rooms', async (c) => {
  const { name } = await c.req.json<{ name: string }>()
  const cleanName = String(name ?? '').trim().slice(0, 40)
  if (!cleanName) return c.json({ error: 'Nama room wajib diisi' }, 400)
  const room = {
    id: Math.random().toString(36).slice(2, 10),
    name: cleanName,
    created_at: new Date().toISOString(),
  }
  if (supabase) {
    const { data, error } = await supabase.from('rooms').insert(room).select().single()
    if (error) return c.json({ error: error.message }, 500)
    return c.json(data)
  }
  memoryRooms.set(room.id, room)
  return c.json(room)
})

app.put('/rooms/:id', async (c) => {
  const id = c.req.param('id')
  const { name } = await c.req.json<{ name: string }>()
  const cleanName = String(name ?? '').trim().slice(0, 40)
  if (!cleanName) return c.json({ error: 'Nama room wajib diisi' }, 400)
  if (supabase) {
    const { data, error } = await supabase
      .from('rooms')
      .update({ name: cleanName })
      .eq('id', id)
      .select()
      .single()
    if (error) return c.json({ error: error.message }, 500)
    return c.json(data)
  }
  const existing = memoryRooms.get(id)
  if (!existing) return c.notFound()
  existing.name = cleanName
  return c.json(existing)
})

app.delete('/rooms/:id', async (c) => {
  const id = c.req.param('id')
  if (supabase) {
    const { error } = await supabase.from('rooms').delete().eq('id', id)
    if (error) return c.json({ error: error.message }, 500)
    return c.json({ ok: true })
  }
  memoryRooms.delete(id)
  return c.json({ ok: true })
})

app.use('/*', serveStatic({ root: './dist' }))

const tls = existsSync('certs/key.pem') && existsSync('certs/cert.pem')
const server = serve({
  fetch: app.fetch,
  port: PORT,
  hostname: HOST,
  ...(tls ? { createServer, serverOptions: { key: readFileSync('certs/key.pem'), cert: readFileSync('certs/cert.pem') } } : {}),
})

wss = new WebSocketServer({ server: server as any, path: '/ws' })
const alive = new WeakSet<WebSocket>()

wss.on('connection', (ws) => {
  alive.add(ws)
  ws.on('pong', () => alive.add(ws))
  ws.on('error', () => ws.terminate())
  ws.send(lobby())
  ws.on('message', (raw) => {
    const t1 = now()
    let m: any
    try {
      m = JSON.parse(String(raw))
    } catch {
      return
    }
    if (m.type === 'PING') return ws.send(JSON.stringify({ type: 'PONG', t0: m.t0, t1, t2: now() }))
    if (m.type === 'HELLO') {
      const id = String(m.id),
        name = String(m.name).slice(0, 24)
      if (KEY && m.key !== KEY) return ws.send(JSON.stringify({ type: 'DENIED' }))
      for (const [old, p] of peers)
        if (p.id === id) {
          peers.delete(old)
          old.terminate()
        }
      const isHost = !!m.host && (!host || host.id === id)
      if (!isHost && [...peers.values()].filter((p) => !p.host).length >= MAX - 1)
        return ws.send(JSON.stringify({ type: 'FULL' }))
      if (isHost) host = { id, name, until: Infinity }
      peers.set(ws, { id, name, host: isHost, ready: null, rtt: null })
      return broadcast()
    }
    const me = peers.get(ws)
    if (!me) return
    if (m.type === 'STATUS') {
      me.ready = m.ready
      me.rtt = m.rtt
      return broadcast()
    }
    if (m.type === 'CAL_REQ') {
      const h = [...peers].find(([, p]) => p.host)?.[0]
      if (!h || h === ws || state.playing || now() < calBusyUntil) return ws.send(JSON.stringify({ type: 'CAL_FAIL' }))
      calBusyUntil = now() + 4000
      const msg = JSON.stringify({ type: 'CAL', targetServerTime: now() + 1500 })
      h.send(msg)
      return ws.send(msg)
    }
    if (!me.host || !state.track) return
    const { duration, id } = state.track
    const startSoon = () => {
      state.targetServerTime = now() + 1500
      state.playing = true
    }
    if (m.type === 'PLAY' && now() >= calBusyUntil && [...peers.values()].every((p) => p.ready === id)) startSoon()
    if (m.type === 'PAUSE') halt(position())
    if (m.type === 'STOP') halt(0)
    if (m.type === 'SEEK') {
      state.position = Math.min(duration, Math.max(0, Number(m.position) || 0))
      if (state.playing) startSoon()
    }
    if (m.type === 'BPM') state.bpm = Math.min(300, Math.max(30, Number(m.bpm) || 120))
    broadcast()
  })
  ws.on('close', () => {
    const p = peers.get(ws)
    peers.delete(ws)
    if (p?.host && host) host.until = now() + 30_000
    broadcast()
  })
})

setInterval(() => {
  for (const ws of wss.clients) {
    if (!alive.has(ws)) ws.terminate()
    else {
      alive.delete(ws)
      ws.ping()
    }
  }
}, 10_000)

setInterval(() => {
  if (host && now() > host.until) {
    host = null
    broadcast()
  }
  if (state.playing && state.track && position() >= state.track.duration) {
    halt(0)
    broadcast()
  }
}, 500)

for (const n of Object.values(networkInterfaces()).flat())
  if (n?.family === 'IPv4' && !n.internal) console.log(`${tls ? 'https' : 'http'}://${n.address}:${PORT}`)