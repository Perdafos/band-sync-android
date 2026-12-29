import { useEffect, useState } from 'react'
import { Session, btn } from './App'
import { Player } from './player'
import { startKeepAlive } from './background'
import { api, wsUrl } from './server'

export const clientId = sessionStorage.getItem('cid') || Math.random().toString(36).slice(2)
sessionStorage.setItem('cid', clientId)

type SavedRoom = { id: string; name: string; created_at?: string }

export default function Lobby() {
  const [name, setName] = useState(localStorage.getItem('bandName') ?? '')
  const [wantHost, setWantHost] = useState(false)
  const [info, setInfo] = useState<any>(null)
  const [msg, setMsg] = useState('')
  const [live, setLive] = useState<{ player: Player; keep: { stop(): void }; host: boolean; name: string } | null>(null)

  // State daftar room tersimpan
  const [rooms, setRooms] = useState<SavedRoom[]>([])
  const [showForm, setShowForm] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [roomName, setRoomName] = useState('')
  const [saving, setSaving] = useState(false)

  const loadRooms = async () => {
    try {
      const res = await fetch(api('/rooms'))
      if (res.ok) setRooms(await res.json())
    } catch {
      /* abaikan jika server sedang restart */
    }
  }

  useEffect(() => {
    if (live) return
    loadRooms()
    let ws: WebSocket,
      retry = 0,
      closed = false
    const connect = () => {
      ws = new WebSocket(wsUrl())
      ws.onmessage = (e) => {
        const m = JSON.parse(e.data)
        if (m.type === 'LOBBY') setInfo(m)
      }
      ws.onclose = () => {
        if (closed) return
        setInfo(null)
        retry = window.setTimeout(connect, 1000)
      }
    }
    connect()
    return () => {
      closed = true
      clearTimeout(retry)
      ws.close()
    }
  }, [live])

  function openAdd() {
    setEditingId(null)
    setRoomName('')
    setShowForm(true)
    setMsg('')
  }

  function openEdit(r: SavedRoom) {
    setEditingId(r.id)
    setRoomName(r.name)
    setShowForm(true)
    setMsg('')
  }

  async function handleSave() {
    const trimmed = roomName.trim()
    if (!trimmed) return setMsg('Nama room tidak boleh kosong.')
    setSaving(true)
    setMsg('')
    try {
      const url = editingId ? api(`/rooms/${editingId}`) : api('/rooms')
      const method = editingId ? 'PUT' : 'POST'
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: trimmed }),
      })
      if (!res.ok) throw new Error('Gagal menyimpan room.')
      setShowForm(false)
      setEditingId(null)
      setRoomName('')
      await loadRooms()
    } catch (e) {
      setMsg((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(id: string) {
    setMsg('')
    try {
      const res = await fetch(api(`/rooms/${id}`), { method: 'DELETE' })
      if (!res.ok) throw new Error('Gagal menghapus room.')
      await loadRooms()
    } catch (e) {
      setMsg((e as Error).message)
    }
  }

  function join(host: boolean, targetRoomName?: string) {
    const who = name.trim() || (host ? targetRoomName || 'Host' : `Personel ${Math.floor(10 + Math.random() * 90)}`)
    localStorage.setItem('bandName', name.trim())
    const player = new Player()
    player.ctx.resume()
    setMsg('')
    setLive({ player, keep: startKeepAlive(), host, name: who })
  }

  if (live) {
    return (
      <Session
        player={live.player}
        name={live.name}
        host={live.host}
        onFull={(why) => {
          live.keep.stop()
          live.player.ctx.close()
          setLive(null)
          setMsg(why ?? 'Room sudah penuh.')
        }}
      />
    )
  }

  const mine = info?.hostId === clientId
  const full = !!info && info.count >= info.max
  const asHost = mine || (!info?.host && wantHost)

  return (
    <main className="mx-auto max-w-sm space-y-5 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-4xl font-black">Band Sync</h1>
        <button className={btn + ' !py-2 !px-3 text-sm bg-amber-400 !border-amber-400 text-black'} onClick={openAdd}>
          + Tambah Room
        </button>
      </div>

      <input
        className={btn + ' w-full'}
        placeholder="Nama / instrumen (opsional)"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />

      {/* Form Tambah / Edit Room */}
      {showForm && (
        <section className="space-y-3 rounded-lg border-2 border-amber-400 p-4">
          <p className="font-bold">{editingId ? 'Edit Room' : 'Tambah Room Baru'}</p>
          <input
            className={btn + ' w-full'}
            placeholder="Contoh: Studio Latihan / Demikian"
            value={roomName}
            onChange={(e) => setRoomName(e.target.value)}
          />
          <div className="grid grid-cols-2 gap-2">
            <button
              className={btn + ' bg-amber-400 !border-amber-400 text-black'}
              disabled={saving}
              onClick={handleSave}
            >
              {saving ? 'Menyimpan…' : 'Simpan'}
            </button>
            <button
              className={btn}
              disabled={saving}
              onClick={() => {
                setShowForm(false)
                setEditingId(null)
              }}
            >
              Batal
            </button>
          </div>
        </section>
      )}

      {/* Status Room Aktif */}
      {info && (!info.host || mine) && (
        <label className="flex gap-3 text-sm">
          <input type="checkbox" checked={wantHost} onChange={(e) => setWantHost(e.target.checked)} />
          Saya Host
        </label>
      )}

      {info ? (
        <button
          className="block w-full rounded-lg border-2 border-amber-400 p-4 text-left active:bg-slate-800 disabled:opacity-40"
          disabled={full}
          onClick={() => join(asHost)}
        >
          <p className="text-xl font-bold">{info.host ? `Room aktif: ${info.host}` : 'Belum ada Host'}</p>
          <p>{info.count}/{info.max} Terhubung</p>
          <p className="text-slate-300">{info.song ? `${info.playing ? 'Memutar' : 'Siap'}: ${info.song}` : 'Belum ada lagu'}</p>
          <p className="mt-2 font-bold text-amber-300">{full ? 'Room penuh' : 'Ketuk untuk gabung'}</p>
        </button>
      ) : (
        <p className="rounded-lg border-2 border-slate-700 p-4">Menghubungi server…</p>
      )}

      {/* Daftar Room Tersimpan */}
      <section className="space-y-3">
        <p className="text-sm font-bold text-slate-400">Room Tersimpan</p>
        {rooms.length === 0 ? (
          <p className="rounded-lg border-2 border-dashed border-slate-800 p-4 text-sm text-slate-500">
            Belum ada room tersimpan. Tekan "+ Tambah Room" untuk membuat.
          </p>
        ) : (
          <div className="space-y-2">
            {rooms.map((r) => (
              <div key={r.id} className="space-y-2 rounded-lg border-2 border-slate-700 p-3">
                <p className="truncate text-lg font-bold">{r.name}</p>
                <div className="grid grid-cols-[1fr_auto_auto] gap-2">
                  <button
                    className={btn + ' !py-2 text-sm bg-amber-400 !border-amber-400 text-black'}
                    disabled={full}
                    onClick={() => join(asHost, r.name)}
                  >
                    Masuk
                  </button>
                  <button className={btn + ' !py-2 !px-3 text-sm'} onClick={() => openEdit(r)}>
                    Edit
                  </button>
                  <button
                    className={btn + ' !py-2 !px-3 text-sm border-red-500 text-red-400'}
                    onClick={() => handleDelete(r.id)}
                  >
                    Hapus
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {msg && <p className="text-amber-300">{msg}</p>}
    </main>
  )
}