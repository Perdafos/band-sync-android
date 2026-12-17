import { MutableRefObject, useEffect, useRef, useState } from 'react'
import { Player } from './player'
import { btn } from './App'

const WORKLET = `registerProcessor('tap', class extends AudioWorkletProcessor {
  process([[x]]) { if (x) this.port.postMessage({ t: currentTime, x: x.slice() }); return true }
})`
const loaded = new WeakSet<AudioContext>()
const peakOf = (x: Float32Array) => x.reduce((p, v) => Math.max(p, Math.abs(v)), 0)
const session = (type: string) => { const s = (navigator as any).audioSession; if (s) s.type = type }

async function openMic(ctx: AudioContext, onLevel: (v: number) => void) {
  session('play-and-record')
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
  if (!loaded.has(ctx)) {
    await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' })))
    loaded.add(ctx)
  }
  const source = ctx.createMediaStreamSource(stream)
  const filter = new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 2000, Q: 5 })
  const tap = new AudioWorkletNode(ctx, 'tap')
  const mute = new GainNode(ctx, { gain: 0 })
  source.connect(filter).connect(tap).connect(mute).connect(ctx.destination)
  const blocks: { t: number; x: Float32Array }[] = []
  tap.port.onmessage = ({ data }) => {
    blocks.push(data)
    if (blocks.length > 2000) blocks.shift()
    onLevel(peakOf(data.x))
  }
  return {
    /** Rata-rata keterlambatan (ms) tiga beep terhadap jadwal (waktu ctx). */
    async measure(expected: number[]) {
      await new Promise((r) => setTimeout(r, Math.max(0, expected[2] + 0.5 - ctx.currentTime) * 1000))
      const noise = blocks.map((b) => peakOf(b.x)).sort((a, b) => a - b)[blocks.length >> 1] ?? 0
      const delays = expected.map((e) => {
        const win = blocks.filter((b) => b.t >= e - 0.1 && b.t < e + 0.38)
        const peak = win.reduce((p, b) => Math.max(p, peakOf(b.x)), 0)
        if (peak < Math.max(0.01, noise * 4)) throw new Error('Beep tidak terdengar jelas. Dekatkan sumber suara dan ulangi.')
        for (const b of win) {
          const i = b.x.findIndex((v) => Math.abs(v) >= peak * 0.4)
          if (i >= 0) return b.t + i / ctx.sampleRate - e
        }
        return 0
      })
      if (Math.max(...delays) - Math.min(...delays) > 0.03) throw new Error('Hasil tidak konsisten. Cari tempat lebih tenang.')
      return (delays.reduce((a, b) => a + b) / 3) * 1000
    },
    close() {
      tap.port.onmessage = null
      source.disconnect(); tap.disconnect()
      stream.getTracks().forEach((t) => t.stop())
      session('playback')
    },
  }
}

type Props = {
  player: Player; host: boolean; hw: number; setHw: (v: number) => void
  send: (m: object) => void; offset: MutableRefObject<number>
  handler: MutableRefObject<(m: any) => void>
}

export default function AutoSync({ player, host, hw, setHw, send, offset, handler }: Props) {
  const [status, setStatus] = useState('')
  const [step, setStep] = useState<'idle' | 'busy' | 'self'>('idle')
  const mic = useRef<Awaited<ReturnType<typeof openMic>> | null>(null)
  const level = useRef(0)
  const hostDelay = useRef(0)
  const timeout = useRef(0)
  const close = () => { clearTimeout(timeout.current); mic.current?.close(); mic.current = null; level.current = 0 }
  const fail = (text: string) => { close(); setStep('idle'); setStatus(text) }
  const times = (start: number) => [0, 1, 2].map((k) => start + k * 500)
  useEffect(() => close, [])

  handler.current = async (m) => {
    if (m.type === 'CAL_FAIL') return fail('Gagal: pastikan ada Host, lagu berhenti, dan tidak ada HP lain yang sedang kalibrasi.')
    const start = m.targetServerTime - offset.current
    if (host) return times(start + hw).forEach((t) => player.beep(t, 2000))
    if (!mic.current) return
    clearTimeout(timeout.current)
    try {
      hostDelay.current = await mic.current.measure(times(start).map((t) => player.toCtxTime(t)))
      setStep('self'); setStatus('Langkah 2: lepas earphone dari telinga, tempelkan ke mikrofon, lalu tekan Lanjut.')
    } catch (e) { fail((e as Error).message) }
  }

  async function start() {
    setStep('busy'); setStatus('Langkah 1: mendengarkan beep dari speaker Host…')
    try {
      await player.ctx.resume()
      mic.current = await openMic(player.ctx, (v) => { level.current = v })
      send({ type: 'CAL_REQ' })
      timeout.current = window.setTimeout(() => fail('Server tidak merespons.'), 3000)
    } catch { fail('Mikrofon tidak bisa dipakai. Buka lewat HTTPS dan beri izin mikrofon.') }
  }

  async function self() {
    if (!mic.current) return
    setStep('busy'); setStatus('Mengukur earphone-mu…')
    try {
      const beeps = times(performance.now() + 800)
      beeps.forEach((t) => player.beep(t, 2000))
      const own = await mic.current.measure(beeps.map((t) => player.toCtxTime(t)))
      const value = Math.round(hostDelay.current - own) // latensi mikrofon saling meniadakan
      if (Math.abs(value) > 150) return fail(`Hasil ${value} ms di luar rentang ±150 ms. Ulangi.`)
      setHw(value); close(); setStep('idle'); setStatus(`Kalibrasi Berhasil (Offset: ${value} ms)`)
    } catch (e) { fail((e as Error).message) }
  }

  if (host) return <p className="text-sm text-slate-400">Saat anggota menjalankan Auto-Sync, cabut headset HP ini dan keraskan speaker.</p>
  return (
    <div className="space-y-2">
      <button className={btn + ' w-full'} disabled={step === 'busy'} onClick={step === 'self' ? self : start}>
        {step === 'self' ? 'Lanjut' : 'Auto-Sync (Mic)'}
      </button>
      {step !== 'idle' && <div className="h-3 rounded bg-slate-800"><div className="h-full rounded bg-cyan-300" style={{ width: `${Math.min(100, Math.sqrt(level.current) * 100)}%` }} /></div>}
      <p className="text-amber-300" aria-live="polite">{status}</p>
    </div>
  )
}
