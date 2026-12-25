import { useEffect, useRef, useState } from 'react'
import { Player, Route } from './player'
import { startClockSync, Sync } from './clockSync'
import { prepareSong, Stem } from './audioConverter'
import { Saved, saveSong, listSongs, deleteSong } from './library'
import { setMediaSession } from './background'
import { clientId } from './Lobby'
import AutoSync from './AutoSync'
import { api, wsUrl, secret } from './server'

export const btn = 'rounded-md border-2 border-slate-600 px-4 py-3 font-bold active:bg-slate-700 disabled:opacity-30'
export const on = 'bg-amber-400 !border-amber-400 text-black'
const clock = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`

export function Session({ player, name, host, onFull }: { player: Player; name: string; host: boolean; onFull: (why?: string) => void }) {
  const ws = useRef<WebSocket | null>(null)
  const [room, setRoom] = useState<any>(null)
  const [sync, setSync] = useState<Sync | null>(null)
  const offset = useRef(0)
  const [conn, setConn] = useState(0)
  const [kick, setKick] = useState(0)
  const [ready, setReady] = useState<string | null>(null)
  const [hw, setHw] = useState(() => Number(localStorage.getItem('userHardwareOffsetMs')) || 0)
  const [route, setRoute] = useState<Route>('stereo')
  const [test, setTest] = useState(false)
  const [note, setNote] = useState('')
  const [drag, setDrag] = useState<number | null>(null)
  const [autoSplit, setAutoSplit] = useState(true)
  const [draft, setDraft] = useState<{ name: string; bpm: number | null; stems: Stem[] } | null>(null)
  const [library, setLibrary] = useState<Saved[]>([])
  const refresh = () => listSongs().then((v) => setLibrary(v.sort((a, b) => b.savedAt - a.savedAt))).catch(() => {})
  useEffect(() => { refresh() }, [])
  const [, frame] = useState(0)
  const [muted, setMuted] = useState(false)
  const cal = useRef<(m: any) => void>(() => {})
  const scheduled = useRef(0)

  const send = (m: object) => { if (ws.current?.readyState === 1) ws.current.send(JSON.stringify(m)) }
  const s = room?.state
  const track = s?.track
  const [sel, setSel] = useState<Record<string, boolean>>(() => {
    try { return JSON.parse(localStorage.getItem('stemSel') ?? '{}') } catch { return {} }
  })
  const stems: string[] = track?.stems ?? []
  const wanted = stems.map((_, i) => i).filter((i) => sel[stems[i]] !== false)
  const wantedKey = wanted.join()
  const loadedSet = useRef('')
  const pick = (next: Record<string, boolean>) => { setSel(next); localStorage.setItem('stemSel', JSON.stringify(next)) }

  useEffect(() => {
    let closed = false, retry = 0
    let cs: ReturnType<typeof startClockSync> | null = null
    const connect = () => {
      const sock = new WebSocket(wsUrl())
      ws.current = sock
      sock.onopen = () => {
        send({ type: 'HELLO', id: clientId, name, host, key: secret() })
        cs = startClockSync(send, (v) => { offset.current = v.offset; setSync(v); if (Math.abs(v.offset - scheduled.current) > 30) setKick((k) => k + 1) })
        setConn((c) => c + 1)
      }
      sock.onmessage = (e) => {
        const m = JSON.parse(e.data)
        if (m.type === 'PONG') cs?.pong(m)
        if (m.type === 'FULL') onFull()
        if (m.type === 'DENIED') onFull('Kode akses salah.')
        if (m.type.startsWith('CAL')) cal.current(m)
        if (m.type === 'STATE') setRoom(m)
      }
      sock.onclose = () => {
        cs?.stop() // state, offset, dan audio tetap dipertahankan
        if (!closed) retry = window.setTimeout(connect, 300)
      }
    }
    connect()
    return () => { closed = true; clearTimeout(retry); cs?.stop(); ws.current?.close() }
  }, [])

  // Layar tetap menyala; pulihkan audio setelah kembali ke aplikasi
  useEffect(() => {
    let lock: WakeLockSentinel | undefined
    const wake = async () => {
      if (document.visibilityState !== 'visible') return
      try { lock = await navigator.wakeLock?.request('screen') } catch { /* ditolak */ }
      await player.ctx.resume()
    }
    player.ctx.onstatechange = () => { if (player.ctx.state === 'running') setKick((k) => k + 1) }
    wake()
    document.addEventListener('visibilitychange', wake)
    let id = requestAnimationFrame(function loop(t) { frame(t); id = requestAnimationFrame(loop) })
    return () => { document.removeEventListener('visibilitychange', wake); cancelAnimationFrame(id); lock?.release() }
  }, [])

  useEffect(() => {
    if (!track) return
    let stale = false
    if (loadedSet.current !== track.id) { player.clear(); loadedSet.current = track.id }
    setReady(null); setNote('Memuat…')
    player.sync((i) => api(`/tracks/${track.id}/${i}?key=${encodeURIComponent(secret())}`), wanted)
      .then(() => { if (!stale) { setReady(track.id); setNote('') } })
      .catch((e) => !stale && setNote(`${e.message}. Muat ulang halaman.`))
    return () => { stale = true }
  }, [track?.id, wantedKey])

  useEffect(() => { send({ type: 'STATUS', ready, rtt: sync?.rtt ?? null }) }, [ready, sync, conn])

  // Jadwal pemutaran. Sengaja tidak bergantung pada pembaruan offset tiap 10 detik.
  useEffect(() => {
    if (s?.playing && sync && ready === s.track.id)
      scheduled.current = offset.current, player.play(s.targetServerTime - offset.current + hw, s.position)
    else player.stop()
  }, [s?.playing, s?.targetServerTime, ready, !!sync, hw, kick])

  useEffect(() => { player.setRoute(route) }, [route])
  useEffect(() => {
    player.mute(muted)
    setMediaSession(track?.name ?? 'Band Sync', !!s?.playing && !muted,
      () => { setMuted(false); player.ctx.resume(); if (room?.you.host) send({ type: 'PLAY' }) },
      () => { if (room?.you.host) send({ type: 'PAUSE' }); else setMuted(true) })
  }, [track?.name, s?.playing, muted, room?.you.host])
  useEffect(() => { localStorage.setItem('userHardwareOffsetMs', String(hw)) }, [hw])

  // Metronom sync test: semua HP memakai grid detik jam server
  useEffect(() => {
    if (!test || !sync) return
    let last = 0
    const id = setInterval(() => {
      const next = Math.ceil((performance.now() + offset.current) / 1000) * 1000
      if (next !== last && next - offset.current - performance.now() < 300) {
        last = next; player.beep(next - offset.current + hw)
      }
    }, 50)
    return () => clearInterval(id)
  }, [test, !!sync, hw])

  const run = async (job: () => Promise<void>, done = '') => {
    try { await job(); setNote(done) } catch (e) { setNote((e as Error).message) }
  }
  async function publish(name: string, bpm: number | null, list: Stem[]) {
    const set = Math.random().toString(36).slice(2)
    for (const [i, st] of list.entries()) {
      setNote(`Mengunggah ${st.name}…`)
      const q = Object.entries({ set, i, count: list.length, name, stem: st.name, duration: st.duration, cid: clientId, key: secret() })
        .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&')
      const res = await fetch(api(`/upload?${q}`), { method: 'POST', body: st.blob })
      if (!res.ok) throw new Error('Unggah gagal')
    }
    if (bpm) send({ type: 'BPM', bpm })
  }
  function process(list: FileList | null) {
    const files = [...(list ?? [])].sort((a, b) => a.name.localeCompare(b.name))
    if (files.length) run(async () => {
      const song = await prepareSong(files, player.ctx, setNote, autoSplit)
      setDraft(song)
      await publish(song.name, song.bpm, song.stems)
    })
  }
  const save = () => run(async () => {
    if (!draft) return
    await saveSong({ id: Math.random().toString(36).slice(2), name: draft.name, bpm: s?.bpm ?? draft.bpm ?? 0, stems: draft.stems, savedAt: Date.now() })
    setDraft(null); await refresh()
  }, 'Tersimpan ke pustaka ✓')

  const elapsed = s?.playing ? Math.max(0, performance.now() + offset.current - s.targetServerTime) / 1000 : 0
  const pos = s && track ? Math.min(track.duration, s.position + elapsed) : 0
  const beat = s?.playing && elapsed > 0 ? Math.floor((pos * s.bpm) / 60) % 4 : -1
  const allReady = !!track && room.peers.every((p: any) => p.ready === track.id)
  const seek = () => { if (drag !== null) send({ type: 'SEEK', position: drag }); setDrag(null) }

  return (
    <main className="mx-auto max-w-md space-y-6 p-4">
      <p className="text-slate-300">{sync ? `Tersinkron, RTT ${sync.rtt.toFixed(1)} ms` : 'Menyinkronkan jam…'}</p>
      {host && room && !room.you.host && <p className="text-amber-300">Sudah ada Host. Kamu masuk sebagai anggota.</p>}
      <section className="space-y-3">
        <p className="truncate text-lg font-bold">{track?.name ?? 'Belum ada lagu'}</p>
        <p className="text-7xl font-black tabular-nums">{clock(drag ?? pos)}</p>
        <div className="grid grid-cols-4 gap-2">
          {[0, 1, 2, 3].map((i) => <div key={i} className={`h-6 rounded ${i === beat ? (i ? 'bg-cyan-300' : 'bg-amber-400') : 'bg-slate-800'}`} />)}
        </div>
        <input type="range" className="w-full accent-amber-400" min={0} max={track?.duration ?? 1} step={0.1} value={drag ?? pos}
          disabled={!room?.you.host || !track} onChange={(e) => setDrag(Number(e.target.value))} onPointerUp={seek} onKeyUp={seek} />
        {note && <p className="text-amber-300">{note}</p>}
      </section>

      {room?.you.host && (
        <section className="space-y-3">
          <label className="block text-sm">Pilih 1 file lagu, atau beberapa file stem (nama file = nama stem)
            <input type="file" multiple accept=".mp3,.wav,audio/*" onChange={(e) => { process(e.target.files); e.target.value = '' }} /></label>
          <label className="flex gap-2 text-sm"><input type="checkbox" checked={autoSplit} onChange={(e) => setAutoSplit(e.target.checked)} />Pisahkan otomatis jika 1 file (Drum / Bass / Melodi)</label>
          <div className="grid grid-cols-3 gap-2">
            <button className={btn + ' ' + on} disabled={!s.playing && !allReady} onClick={() => send({ type: s.playing ? 'PAUSE' : 'PLAY' })}>{s.playing ? 'Pause' : 'Play'}</button>
            <button className={btn} onClick={() => send({ type: 'STOP' })}>Stop</button>
            <label className="text-sm">BPM<input key={s.bpm} type="number" className="w-full rounded border border-slate-600 p-1" defaultValue={s.bpm} onBlur={(e) => send({ type: 'BPM', bpm: e.target.value })} /></label>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <button className={btn} onClick={() => send({ type: 'BPM', bpm: s.bpm / 2 })}>½×</button>
            <button className={btn} onClick={() => send({ type: 'BPM', bpm: s.bpm * 2 })}>2×</button>
            <button className={btn + ' ' + on} disabled={!draft} onClick={save}>Simpan</button>
          </div>
          {library.length > 0 && (
            <div className="space-y-2">
              <p className="font-bold">Pustaka lagu</p>
              {library.map((v) => (
                <div key={v.id} className="grid grid-cols-[1fr_auto] gap-2">
                  <button className={btn + ' text-left'} onClick={() => run(() => publish(v.name, v.bpm, v.stems))}>{v.name} · {v.bpm || '?'} BPM · {v.stems.length} stem</button>
                  <button className={btn} aria-label="Hapus" onClick={() => deleteSong(v.id).then(refresh)}>✕</button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {stems.length > 1 && (
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <p className="font-bold">Suara yang kudengar</p>
            <button className="underline" onClick={() => pick({ ...sel, ...Object.fromEntries(stems.map((n) => [n, true])) })}>Semua</button>
          </div>
          {stems.map((n) => (
            <div key={n} className="grid grid-cols-[1fr_auto] gap-2">
              <button className={`${btn} ${sel[n] !== false ? on : ''}`} onClick={() => pick({ ...sel, [n]: sel[n] === false })}>{n}</button>
              <button className={btn} onClick={() => pick({ ...sel, ...Object.fromEntries(stems.map((x) => [x, x === n])) })}>Solo</button>
            </div>
          ))}
        </section>
      )}

      <section className="space-y-3">
        <div className="grid grid-cols-3 gap-2">
          {([['stereo', 'L+R'], ['left', 'L (Click)'], ['right', 'R (Backing)']] as const).map(([v, l]) =>
            <button key={v} className={`${btn} ${route === v ? on : ''}`} onClick={() => setRoute(v)}>{l}</button>)}
        </div>
        <p>Kalibrasi: <b>{hw} ms</b> (positif = bunyi lebih lambat)</p>
        <input type="range" className="w-full accent-amber-400" min={-150} max={150} value={hw} onChange={(e) => setHw(Number(e.target.value))} />
        <div className="grid grid-cols-4 gap-2">
          {[-5, -1, 1, 5].map((d) => <button key={d} className={btn} onClick={() => setHw((v) => Math.min(150, Math.max(-150, v + d)))}>{d > 0 ? `+${d}` : d}</button>)}
        </div>
        <AutoSync player={player} host={!!room?.you.host} hw={hw} setHw={setHw} send={send} offset={offset} handler={cal} />
        {muted && <button className={`${btn} w-full ${on}`} onClick={() => setMuted(false)}>Aktifkan suara lagi</button>}
        <button className={`${btn} w-full ${test ? on : ''}`} onClick={() => setTest(!test)}>{test ? 'Matikan' : 'Nyalakan'} sync test</button>
      </section>

      <ul className="grid grid-cols-2 gap-2">
        {Array.from({ length: 6 }, (_, i) => {
          const p = [...(room?.peers ?? [])].sort((x: any, y: any) => Number(y.host) - Number(x.host))[i]
          const ok = !!p && !!track && p.ready === track.id
          return (
            <li key={i} className={`rounded-md border-2 p-2 ${!p ? 'border-dashed border-slate-800 text-slate-500' : ok ? 'border-cyan-300' : 'border-amber-400'}`}>
              <p className="truncate font-bold">{p ? p.name + (p.host ? ' (Host)' : '') : `Slot ${i + 1} kosong`}</p>
              {p && <p className="text-sm">{!track ? 'Menunggu lagu' : ok ? 'Ready' : 'Loading'}, RTT {p.rtt?.toFixed(0) ?? '?'} ms</p>}
            </li>
          )
        })}
      </ul>
    </main>
  )
}
