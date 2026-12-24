import { detectBpm, hpssSplit } from './analysis'
/** Decode file audio, buang hening awal yang SAMA untuk semua stem (agar tetap sejajar), encode WAV 16-bit. */
const decode = async (f: File, ctx: AudioContext) => ctx.decodeAudioData(await f.arrayBuffer())

export type Stem = { name: string; blob: Blob; duration: number }
const base = (f: File) => f.name.replace(/\.[^.]+$/, '')
const channels = (buf: AudioBuffer) => Array.from({ length: Math.min(2, buf.numberOfChannels) }, (_, i) => buf.getChannelData(i))

function firstLoud(buf: AudioBuffer, threshold: number) {
  const ch = channels(buf)
  let i = 0
  while (i < buf.length && ch.every((c) => Math.abs(c[i]) <= threshold)) i++
  return i
}

function mono(buf: AudioBuffer) {
  const ch = channels(buf), m = new Float32Array(buf.length)
  for (const c of ch) for (let i = 0; i < m.length; i++) m[i] += c[i] / ch.length
  return m
}

function encode(ch: Float32Array[], sr: number) {
  const n = ch.length, frames = ch[0].length, size = frames * n * 2
  const v = new DataView(new ArrayBuffer(44 + size))
  const text = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)))
  const u32 = (o: number, x: number) => v.setUint32(o, x, true)
  const u16 = (o: number, x: number) => v.setUint16(o, x, true)
  text(0, 'RIFF'); u32(4, 36 + size); text(8, 'WAVE'); text(12, 'fmt ')
  u32(16, 16); u16(20, 1); u16(22, n); u32(24, sr); u32(28, sr * n * 2); u16(32, n * 2); u16(34, 16)
  text(36, 'data'); u32(40, size)
  for (let i = 0, o = 44; i < frames; i++)
    for (let c = 0; c < n; c++, o += 2) {
      const s = Math.max(-1, Math.min(1, ch[c][i]))
      v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true)
    }
  return { blob: new Blob([v.buffer], { type: 'audio/wav' }), duration: frames / sr }
}

/** Trim hening awal yang sama untuk semua file, baca BPM, dan (opsional) pisahkan 1 file jadi Drum/Bass/Melodi. */
export async function prepareSong(files: File[], ctx: AudioContext, progress: (text: string) => void, split: boolean, threshold = 0.001) {
  const bpmFile = files.find((f) => /drum|perc|click|kick/i.test(f.name)) ?? files[0]
  let start = Infinity, bpm: number | null = null
  for (const [k, f] of files.entries()) {
    progress(`Menganalisis ${k + 1}/${files.length}…`)
    const buf = await decode(f, ctx)
    start = Math.min(start, firstLoud(buf, threshold))
    if (f === bpmFile) bpm = detectBpm(mono(buf), buf.sampleRate)
  }
  const stems: Stem[] = []
  for (const [k, f] of files.entries()) {
    progress(`Mengonversi ${k + 1}/${files.length}…`)
    const buf = await decode(f, ctx)
    if (start >= buf.length) throw new Error(`${f.name} hanya berisi keheningan`)
    const ch = channels(buf).map((c) => c.subarray(start))
    if (split && files.length === 1) {
      const parts = await hpssSplit(ch, buf.sampleRate, (p) => progress(`Memisahkan audio… ${Math.round(p * 100)}%`))
      ;['Drum', 'Bass', 'Melodi'].forEach((name, i) => stems.push({ name, ...encode(parts[i], buf.sampleRate) }))
    } else stems.push({ name: base(f), ...encode(ch, buf.sampleRate) })
  }
  const name = split && files.length === 1 ? base(files[0]) : stems.map((s) => s.name).join(' + ')
  return { name, bpm, stems }
}
