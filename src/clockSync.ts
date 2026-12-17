export type Sync = { offset: number; rtt: number } // offset = jamServer - jamLokal (ms)

export function startClockSync(send: (m: object) => void, onSync: (s: Sync) => void) {
  let samples: Sync[] = []
  let burstStart = 0
  let timers: number[] = []
  const burst = () => {
    timers.forEach(clearTimeout)
    samples = []
    burstStart = performance.now()
    timers = Array.from({ length: 10 }, (_, i) =>
      window.setTimeout(() => send({ type: 'PING', t0: performance.now() }), i * 80))
  }
  burst()
  const interval = window.setInterval(burst, 10_000)
  return {
    pong(m: { t0: number; t1: number; t2: number }) {
      const t3 = performance.now()
      if (m.t0 < burstStart) return
      samples.push({ rtt: t3 - m.t0 - (m.t2 - m.t1), offset: (m.t1 - m.t0 + (m.t2 - t3)) / 2 })
      if (samples.length !== 10) return
      const best = [...samples].sort((a, b) => a.rtt - b.rtt).slice(0, 5) // buang 5 RTT tertinggi
      onSync({ offset: best.map((s) => s.offset).sort((a, b) => a - b)[2], rtt: best[2].rtt })
    },
    stop() { clearInterval(interval); timers.forEach(clearTimeout) },
  }
}
