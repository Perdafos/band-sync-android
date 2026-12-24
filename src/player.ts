export type Route = 'stereo' | 'left' | 'right'

export class Player {
  ctx = new AudioContext({ latencyHint: 'interactive' })
  buffers = new Map<number, AudioBuffer>()
  private sources: AudioBufferSourceNode[] = []
  private gen = 0
  private input = this.ctx.createGain()
  private splitter = this.ctx.createChannelSplitter(2)
  private merger = this.ctx.createChannelMerger(2)

  private master = this.ctx.createGain()

  constructor() {
    this.input.channelCount = 2
    this.input.channelCountMode = 'explicit' // file mono tetap terdengar di L dan R
    this.input.connect(this.splitter)
    this.merger.connect(this.master).connect(this.ctx.destination)
    this.setRoute('stereo')
  }
  /** L Only / R Only: kanal terpilih dikirim ke kedua telinga. */
  setRoute(r: Route) {
    this.splitter.disconnect()
    this.splitter.connect(this.merger, r === 'right' ? 1 : 0, 0)
    this.splitter.connect(this.merger, r === 'left' ? 0 : 1, 1)
  }
  /** Muat hanya stem yang dipilih (satu per satu agar memori tidak melonjak), buang yang tidak dipilih. */
  async sync(urlOf: (i: number) => string, wanted: number[]) {
    const gen = ++this.gen
    for (const k of [...this.buffers.keys()]) if (!wanted.includes(k)) this.buffers.delete(k)
    for (const i of wanted) {
      if (this.buffers.has(i)) continue
      const res = await fetch(urlOf(i))
      if (!res.ok) throw new Error('Gagal mengunduh stem')
      const buffer = await this.ctx.decodeAudioData(await res.arrayBuffer())
      if (gen !== this.gen) return
      this.buffers.set(i, buffer)
    }
  }
  clear() { this.gen++; this.stop(); this.buffers.clear() }
  toCtxTime(localMs: number) {
    return this.ctx.currentTime + (localMs - performance.now()) / 1000
  }
  play(localMs: number, pos: number) {
    this.stop()
    let when = this.toCtxTime(localMs)
    const late = this.ctx.currentTime + 0.05 - when
    if (late > 0) { when += late; pos += late } // terlambat: lompat ke posisi yang benar
    for (const buffer of this.buffers.values()) { // semua stem dijadwalkan pada waktu yang sama
      if (pos >= buffer.duration) continue
      const source = this.ctx.createBufferSource()
      source.buffer = buffer
      source.connect(this.input)
      source.start(when, pos)
      this.sources.push(source)
    }
  }
  stop() {
    for (const s of this.sources) { try { s.stop() } catch { /* sudah selesai */ } s.disconnect() }
    this.sources = []
  }
  mute(m: boolean) { this.master.gain.value = m ? 0 : 1 }
  beep(localMs: number, freq = 1000) {
    const t = this.toCtxTime(localMs)
    if (t < this.ctx.currentTime) return
    const osc = this.ctx.createOscillator()
    osc.frequency.value = freq
    osc.connect(this.ctx.destination)
    osc.start(t); osc.stop(t + 0.02)
  }
}
