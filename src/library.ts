import type { Stem } from './audioConverter'

export type Saved = { id: string; name: string; bpm: number; stems: Stem[]; savedAt: number }

const open = () => new Promise<IDBDatabase>((resolve, reject) => {
  const r = indexedDB.open('bandsync', 1)
  r.onupgradeneeded = () => r.result.createObjectStore('songs', { keyPath: 'id' })
  r.onsuccess = () => resolve(r.result)
  r.onerror = () => reject(r.error)
})
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) {
  const db = await open()
  return new Promise<T>((resolve, reject) => {
    const r = fn(db.transaction('songs', mode).objectStore('songs'))
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}
export const saveSong = (s: Saved) => tx('readwrite', (o) => o.put(s))
export const listSongs = () => tx<Saved[]>('readonly', (o) => o.getAll())
export const deleteSong = (id: string) => tx('readwrite', (o) => o.delete(id))
