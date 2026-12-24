/** Decode file audio, buang hening awal yang SAMA untuk semua stem (agar tetap sejajar), encode WAV 16-bit. */
const decode = async (f: File, ctx: AudioContext) => ctx.decodeAudioData(await f.arrayBuffer())

function firstLoud(buf: AudioBuffer, threshold: number) {
  const ch = Array.from({ length: Math.min(2, buf.numberOfChannels) }, (_, i) => buf.getChannelData(i))
  let i = 0
  while (i < buf.length && ch.every((c) => Math.abs(c[i]) <= threshold)) i++
  return i
}

function encode(buf: AudioBuffer, start: number) {
  const ch = Array.from({ length: Math.min(2, buf.numberOfChannels) }, (_, i) => buf.getChannelData(i))
  const n = ch.length, frames = buf.length - start, size = frames * n * 2, sr = buf.sampleRate
  const v = new DataView(new ArrayBuffer(44 + size))
  const text = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)))
  const u32 = (o: number, x: number) => v.setUint32(o, x, true)
  const u16 = (o: number, x: number) => v.setUint16(o, x, true)
  text(0, 'RIFF'); u32(4, 36 + size); text(8, 'WAVE'); text(12, 'fmt ')
  u32(16, 16); u16(20, 1); u16(22, n); u32(24, sr); u32(28, sr * n * 2); u16(32, n * 2); u16(34, 16)
  text(36, 'data'); u32(40, size)
  for (let i = 0, o = 44; i < frames; i++)
    for (let c = 0; c < n; c++, o += 2) {
      const s = Math.max(-1, Math.min(1, ch[c][start + i]))
      v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true)
    }
  return { blob: new Blob([v.buffer], { type: 'audio/wav' }), duration: frames / sr }
}

/** Satu atau beberapa stem. Dua putaran agar memori tidak menumpuk: analisis dulu, lalu konversi satu per satu. */
export async function toTrimmedWavs(
  files: File[], ctx: AudioContext, progress: (text: string) => void,
  onStem: (index: number, blob: Blob, duration: number) => Promise<void>, threshold = 0.001,
) {
  let start = Infinity
  for (const [k, f] of files.entries()) {
    progress(`Menganalisis ${k + 1}/${files.length}…`)
    start = Math.min(start, firstLoud(await decode(f, ctx), threshold))
  }
  for (const [k, f] of files.entries()) {
    progress(`Mengonversi ${k + 1}/${files.length}…`)
    const buf = await decode(f, ctx)
    if (start >= buf.length) throw new Error(`${f.name} hanya berisi keheningan`)
    const { blob, duration } = encode(buf, start)
    await onStem(k, blob, duration)
  }
}
