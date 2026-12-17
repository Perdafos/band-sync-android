/** Decode MP3/WAV, buang hening awal, encode ulang ke WAV PCM 16-bit. */
export async function toTrimmedWav(file: File, ctx: AudioContext, threshold = 0.001) {
  const buf = await ctx.decodeAudioData(await file.arrayBuffer())
  const ch = Array.from({ length: Math.min(2, buf.numberOfChannels) }, (_, i) => buf.getChannelData(i))
  let start = 0
  while (start < buf.length && ch.every((c) => Math.abs(c[start]) <= threshold)) start++
  if (start === buf.length) throw new Error('File audio hanya berisi keheningan')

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
