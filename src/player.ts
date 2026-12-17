export type Route = 'stereo' | 'left' | 'right'

export class Player {
  ctx = new AudioContext({ latencyHint: 'interactive' })
  buffer: AudioBuffer | null = null
  private source: AudioBufferSourceNode | null = null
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
  async load(url: string) {
    this.stop(); this.buffer = null
    const res = await fetch(url)
    if (!res.ok) throw new Error('Gagal mengunduh lagu')
    this.buffer = await this.ctx.decodeAudioData(await res.arrayBuffer())
  }
  toCtxTime(localMs: number) {
    return this.ctx.currentTime + (localMs - performance.now()) / 1000
  }
  play(localMs: number, pos: number) {
    this.stop()
    if (!this.buffer) return
    let when = this.toCtxTime(localMs)
    const late = this.ctx.currentTime + 0.05 - when
    if (late > 0) { when += late; pos += late } // terlambat: lompat ke posisi yang benar
    if (pos >= this.buffer.duration) return
    this.source = this.ctx.createBufferSource()
    this.source.buffer = this.buffer
    this.source.connect(this.input)
    this.source.start(when, pos)
  }
  stop() {
    this.source?.stop(); this.source?.disconnect(); this.source = null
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
