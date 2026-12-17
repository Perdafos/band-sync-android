import { useEffect, useState } from 'react'
import { Session, btn, on } from './App'
import { Player } from './player'
import { startKeepAlive } from './background'
import { isApp, cleanAddress, wsUrl } from './server'

export const clientId = sessionStorage.getItem('cid') || Math.random().toString(36).slice(2)
sessionStorage.setItem('cid', clientId)

export default function Lobby() {
  const [name, setName] = useState('')
  const [wantHost, setWantHost] = useState(false)
  const [info, setInfo] = useState<any>(null)
  const [msg, setMsg] = useState('')
  const [live, setLive] = useState<{ player: Player; keep: { stop(): void }; host: boolean } | null>(null)

  const [address, setAddress] = useState(localStorage.getItem('serverHost') ?? '')
  const [draft, setDraft] = useState(address)

  useEffect(() => {
    if (live || (isApp && !address)) return
    setInfo(null)
    let ws: WebSocket, retry = 0, closed = false
    const connect = () => {
      ws = new WebSocket(wsUrl())
      ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.type === 'LOBBY') setInfo(m) }
      ws.onclose = () => { if (closed) return; setInfo(null); retry = window.setTimeout(connect, 1000) }
    }
    connect()
    return () => { closed = true; clearTimeout(retry); ws.close() }
  }, [live, address])

  if (live) return <Session player={live.player} name={name} host={live.host} onFull={() => {
    live.keep.stop(); live.player.ctx.close(); setLive(null); setMsg('Room sudah penuh.')
  }} />

  const mine = info?.hostId === clientId
  const taken = !!info?.host && !mine
  const isHost = !taken && (wantHost || mine)
  return (
    <main className="mx-auto max-w-sm space-y-5 p-6">
      <h1 className="text-4xl font-black">Band Sync</h1>
      {isApp && <div className="flex gap-2">
        <input className={btn + ' w-full min-w-0'} placeholder="IP server, mis. 192.168.43.1" value={draft} onChange={(e) => setDraft(e.target.value)} />
        <button className={btn} onClick={() => { const a = cleanAddress(draft); localStorage.setItem('serverHost', a); setAddress(a) }}>Hubungkan</button>
      </div>}
      <section className="rounded-lg border-2 border-slate-700 p-4">
        {!info ? 'Mencari server…' : !info.host ? `Belum ada room aktif (${info.count}/${info.max} menunggu)` : <>
          <p className="text-xl font-bold">Room {info.host}</p>
          <p>{info.count}/{info.max} Terhubung</p>
          <p className="text-slate-300">{info.song ? `${info.playing ? 'Memutar' : 'Siap'}: ${info.song}` : 'Belum ada lagu'}</p>
        </>}
      </section>
      <input className={btn + ' w-full'} placeholder="Nama / instrumen" value={name} onChange={(e) => setName(e.target.value)} />
      {info && !taken && <label className="flex gap-3"><input type="checkbox" checked={isHost} onChange={(e) => setWantHost(e.target.checked)} />Saya Host</label>}
      <button className={`${btn} w-full ${on}`} disabled={!name.trim() || !info || info.count >= info.max} onClick={() => {
        const player = new Player(); player.ctx.resume(); setMsg('')
        setLive({ player, keep: startKeepAlive(), host: isHost })
      }}>{taken ? `Gabung ke Room ${info.host}` : isHost ? 'Buat room' : 'Gabung sesi'}</button>
      {msg && <p className="text-amber-300">{msg}</p>}
    </main>
  )
}
