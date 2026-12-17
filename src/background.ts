import { MediaSession } from '@capgo/capacitor-media-session'
import { isApp } from './server'

function silentWav(seconds = 10) {
  const sr = 8000, size = sr * seconds * 2
  const v = new DataView(new ArrayBuffer(44 + size))
  const text = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)))
  text(0, 'RIFF'); v.setUint32(4, 36 + size, true); text(8, 'WAVEfmt ')
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true)
  v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true)
  text(36, 'data'); v.setUint32(40, size, true)
  return URL.createObjectURL(new Blob([v.buffer], { type: 'audio/wav' }))
}
/** Harus dipanggil dari klik pengguna. */
export function startKeepAlive() {
  const session = (navigator as any).audioSession
  if (session) session.type = 'playback' // iOS 16.4+
  const audio = new Audio(silentWav())
  audio.loop = true
  const play = () => { audio.play().catch(() => {}) }
  play()
  document.addEventListener('visibilitychange', play)
  return { stop() { document.removeEventListener('visibilitychange', play); audio.pause() } }
}
export function setMediaSession(title: string, playing: boolean, play: () => void, pause: () => void) {
  if (isApp) { // WebView Android tidak punya Media Session, pakai plugin native
    MediaSession.setMetadata({ title, artist: 'Band Sync' })
    MediaSession.setPlaybackState({ playbackState: playing ? 'playing' : 'paused' })
    MediaSession.setActionHandler({ action: 'play' }, play)
    MediaSession.setActionHandler({ action: 'pause' }, pause)
    return
  }
  if (!('mediaSession' in navigator)) return
  const ms = navigator.mediaSession
  ms.metadata = new MediaMetadata({ title, artist: 'Band Sync', artwork: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' }] })
  ms.playbackState = playing ? 'playing' : 'paused'
  ms.setActionHandler('play', play)
  ms.setActionHandler('pause', pause)
}
