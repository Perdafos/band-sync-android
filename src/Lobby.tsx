import { useEffect, useState } from 'react'
import { Session, btn, on } from './App'
import { Player } from './player'
import { startKeepAlive } from './background'
import { isApp, wsUrl, setServer, BandServer, LOCAL } from './server'

export const clientId = sessionStorage.getItem('cid') || Math.random().toString(36).slice(2)
sessionStorage.setItem('cid', clientId)

export default function Lobby() {
  const [name, setName] = useState('')
  const [wantHost, setWantHost] = useState(false)
  const [info, setInfo] = useState<any>(null)
  const [msg, setMsg] = useState('')
  const [live, setLive] = useState<{ player: Player; keep: { stop(): void }; host: boolean } | null>(null)

  const [address, setAddress] = useState('')
  const local = address === LOCAL

  useEffect(() => { // APK: cari room Host secara otomatis
    if (!isApp || live || local) return
    let stop = false, timer = 0
    const search = async () => {
      const ip = (await BandServer.discover().catch(() => null))?.ip
      if (stop) return
      if (ip) setAddress(`${ip}:3000`)
      timer = window.setTimeout(search, 2000)
    }
    search()
    return () => { stop = true; clearTimeout(timer) }
  }, [live, local])

  useEffect(() => {
    if (live || (isApp && !address)) return
    setInfo(null)
    setServer(address)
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
  const isHost = isApp ? local : !taken && (wantHost || mine)
  return (
    <main className="mx-auto max-w-sm space-y-5 p-6">
      <h1 className="text-4xl font-black">Band Sync</h1>
      {isApp && !info && <button className={btn + ' w-full'} onClick={() => BandServer.start().then(() => setAddress(LOCAL)).catch((e) => setMsg(e.message))}>Buat room di HP ini</button>}
      <section className="rounded-lg border-2 border-slate-700 p-4">
        {!info ? 'Mencari room…' : !info.host ? `Belum ada room aktif (${info.count}/${info.max} menunggu)` : <>
          <p className="text-xl font-bold">Room {info.host}</p>
          <p>{info.count}/{info.max} Terhubung</p>
          <p className="text-slate-300">{info.song ? `${info.playing ? 'Memutar' : 'Siap'}: ${info.song}` : 'Belum ada lagu'}</p>
        </>}
      </section>
      <input className={btn + ' w-full'} placeholder="Nama / instrumen" value={name} onChange={(e) => setName(e.target.value)} />
      {!isApp && info && !taken && <label className="flex gap-3"><input type="checkbox" checked={isHost} onChange={(e) => setWantHost(e.target.checked)} />Saya Host</label>}
      <button className={`${btn} w-full ${on}`} disabled={!name.trim() || !info || info.count >= info.max} onClick={() => {
        const player = new Player(); player.ctx.resume(); setMsg('')
        setLive({ player, keep: startKeepAlive(), host: isHost })
      }}>{taken ? `Gabung ke Room ${info.host}` : isHost ? 'Buat room' : 'Gabung sesi'}</button>
      {msg && <p className="text-amber-300">{msg}</p>}
    </main>
  )
}
