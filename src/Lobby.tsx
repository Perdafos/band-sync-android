import { useEffect, useState } from 'react'
import { Session, btn } from './App'
import { Player } from './player'
import { startKeepAlive } from './background'
import { isApp, wsUrl, setServer, normalizeUrl, BandServer, LOCAL } from './server'

export const clientId = sessionStorage.getItem('cid') || Math.random().toString(36).slice(2)
sessionStorage.setItem('cid', clientId)

export default function Lobby() {
  const [name, setName] = useState(localStorage.getItem('bandName') ?? '')
  const [wantHost, setWantHost] = useState(false)
  const [info, setInfo] = useState<any>(null)
  const [msg, setMsg] = useState('')
  const [serverUrl, setServerUrl] = useState(localStorage.getItem('serverUrl') || 'https://band.perdafos.my.id')
  const [draft, setDraft] = useState(serverUrl)
  const [found, setFound] = useState('')
  const [key, setKey] = useState(localStorage.getItem('bandKey') ?? '')
  const [live, setLive] = useState<{ player: Player; keep: { stop(): void }; host: boolean; name: string } | null>(null)
  const address = isApp ? serverUrl || found : '' // kosong di APK = mode hotspot lokal
  const local = !serverUrl && found === LOCAL
  const remote = !isApp || !!serverUrl

  useEffect(() => { // APK mode hotspot: cari room Host secara otomatis
    if (!isApp || serverUrl || live || local) return
    let stop = false, timer = 0
    const search = async () => {
      const ip = (await BandServer.discover().catch(() => null))?.ip
      if (stop) return
      if (ip) setFound(`${ip}:3000`)
      timer = window.setTimeout(search, 2000)
    }
    search()
    return () => { stop = true; clearTimeout(timer) }
  }, [live, local, serverUrl])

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

  function join(host: boolean) {
    const who = name.trim() || (host ? 'Host' : `Personel ${Math.floor(10 + Math.random() * 90)}`)
    localStorage.setItem('bandName', name.trim())
    const player = new Player()
    player.ctx.resume()
    setMsg('')
    setLive({ player, keep: startKeepAlive(), host, name: who })
  }
  async function createRoom() {
    try { await BandServer.start(); setServer(LOCAL); setFound(LOCAL); join(true) }
    catch (e) { setMsg((e as Error).message) }
  }

  if (live) return <Session player={live.player} name={live.name} host={live.host} onFull={(why) => {
    live.keep.stop(); live.player.ctx.close(); setLive(null); setMsg(why ?? 'Room sudah penuh.')
  }} />

  const mine = info?.hostId === clientId
  const full = !!info && info.count >= info.max
  const asHost = remote && (mine || (!info?.host && wantHost))
  return (
    <main className="mx-auto max-w-sm space-y-5 p-6">
      <h1 className="text-4xl font-black">Band Sync</h1>
      <input className={btn + ' w-full'} placeholder="Nama / instrumen (opsional)" value={name} onChange={(e) => setName(e.target.value)} />
      {info?.locked && <input className={btn + ' w-full'} type="password" placeholder="Kode akses" value={key}
        onChange={(e) => { setKey(e.target.value); localStorage.setItem('bandKey', e.target.value) }} />}
      {remote && info && (!info.host || mine) && <label className="flex gap-3"><input type="checkbox" checked={wantHost} onChange={(e) => setWantHost(e.target.checked)} />Saya Host</label>}
      {info && (info.host || remote) ? (
        <button className="block w-full rounded-lg border-2 border-amber-400 p-4 text-left active:bg-slate-800 disabled:opacity-40" disabled={full} onClick={() => join(asHost)}>
          <p className="text-xl font-bold">{info.host ? `Room ${info.host}` : 'Belum ada Host'}</p>
          <p>{info.count}/{info.max} Terhubung</p>
          <p className="text-slate-300">{info.song ? `${info.playing ? 'Memutar' : 'Siap'}: ${info.song}` : 'Belum ada lagu'}</p>
          <p className="mt-2 font-bold text-amber-300">{full ? 'Room penuh' : 'Ketuk untuk gabung'}</p>
        </button>
      ) : <p className="rounded-lg border-2 border-slate-700 p-4">{isApp && !serverUrl ? 'Mencari room…' : 'Menghubungi server…'}</p>}
      {isApp && !serverUrl && !info?.host && <button className={btn + ' w-full'} onClick={createRoom}>+ Buat room di HP ini</button>}
      {isApp && (
        <details className="text-sm" open={!!serverUrl}>
          <summary>Server (kosong = pakai hotspot lokal)</summary>
          <div className="flex gap-2 pt-2">
            <input className={btn + ' w-full min-w-0'} placeholder="https://band.contoh.com" value={draft} onChange={(e) => setDraft(e.target.value)} />
            <button className={btn} onClick={() => { const v = normalizeUrl(draft); localStorage.setItem('serverUrl', v); setServerUrl(v); setInfo(null) }}>Simpan</button>
          </div>
        </details>
      )}
      {msg && <p className="text-amber-300">{msg}</p>}
    </main>
  )
}
