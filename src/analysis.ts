// Analisis audio murni (tanpa DOM): pemisah Drum/Bass/Melodi (HPSS) dan deteksi BPM.
const N = 2048, H = 512, BINS = N / 2 + 1, K = 17
const win = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N))
const rev = new Uint16Array(N)
for (let i = 1; i < N; i++) rev[i] = (rev[i >> 1] >> 1) | (i & 1 ? N >> 1 : 0)
const cosT = Float32Array.from({ length: N / 2 }, (_, k) => Math.cos((2 * Math.PI * k) / N))
const sinT = Float32Array.from({ length: N / 2 }, (_, k) => Math.sin((2 * Math.PI * k) / N))

function fft(re: Float32Array, im: Float32Array, inverse: boolean) {
  for (let i = 0; i < N; i++) {
    const j = rev[i]
    if (j > i) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]] }
  }
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1, step = N / size
    for (let i = 0; i < N; i += size)
      for (let k = 0; k < half; k++) {
        const wr = cosT[k * step], wi = (inverse ? 1 : -1) * sinT[k * step]
        const a = i + k, b = a + half
        const tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti
      }
  }
  if (inverse) for (let i = 0; i < N; i++) { re[i] /= N; im[i] /= N }
}

/** Satu potongan sinyal -> [drum, bass, melodi][kanal]. Drum = bagian perkusif, sisanya harmonik dipecah di ~200 Hz. */
function hpssChunk(chs: Float32Array[], sr: number) {
  const L = chs[0].length, T = Math.ceil((L + N) / H) + 1, P = (T - 1) * H + N
  const pad = chs.map((c) => { const p = new Float32Array(P); p.set(c, N); return p })
  const re = chs.map(() => new Float32Array(T * BINS)), im = chs.map(() => new Float32Array(T * BINS))
  const fr = new Float32Array(N), fi = new Float32Array(N)
  chs.forEach((_, c) => {
    for (let t = 0; t < T; t++) {
      for (let i = 0; i < N; i++) { fr[i] = pad[c][t * H + i] * win[i]; fi[i] = 0 }
      fft(fr, fi, false)
      re[c].set(fr.subarray(0, BINS), t * BINS); im[c].set(fi.subarray(0, BINS), t * BINS)
    }
  })
  const mag = new Float32Array(T * BINS)
  for (let k = 0; k < mag.length; k++) {
    let a = 0, b = 0
    for (let c = 0; c < chs.length; c++) { a += re[c][k]; b += im[c][k] }
    mag[k] = Math.hypot(a, b) / chs.length
  }
  // median pada sumbu waktu = harmonik, pada sumbu frekuensi = perkusif
  const harm = new Float32Array(mag.length), perc = new Float32Array(mag.length)
  const w = new Float32Array(K), r = K >> 1
  const med = (n: number) => {
    for (let i = 1; i < n; i++) { const v = w[i]; let j = i - 1; while (j >= 0 && w[j] > v) { w[j + 1] = w[j]; j-- } w[j + 1] = v }
    return w[n >> 1]
  }
  for (let t = 0; t < T; t++)
    for (let f = 0; f < BINS; f++) {
      let n = 0
      for (let d = -r; d <= r; d++) { const u = t + d; if (u >= 0 && u < T) w[n++] = mag[u * BINS + f] }
      harm[t * BINS + f] = med(n); n = 0
      for (let d = -r; d <= r; d++) { const g = f + d; if (g >= 0 && g < BINS) w[n++] = mag[t * BINS + g] }
      perc[t * BINS + f] = med(n)
    }
  const lo = 200 / (sr / N), hi = 400 / (sr / N)
  const bass = Float32Array.from({ length: BINS }, (_, f) => Math.min(1, Math.max(0, (hi - f) / (hi - lo))))
  const S = chs.length === 2 ? 4 : 3 // stereo: Drum, Bass, Vokal, Instrumen. Mono: Drum, Bass, Melodi
  const out = Array.from({ length: S }, () => chs.map(() => new Float32Array(P)))
  const mh = new Float32Array(BINS), cen = new Float32Array(BINS)
  for (let t = 0; t < T; t++) {
    for (let f = 0; f < BINS; f++) {
      const h2 = harm[t * BINS + f] ** 2, p2 = perc[t * BINS + f] ** 2
      mh[f] = h2 / (h2 + p2 + 1e-12)
      if (S === 4) { // seberapa "di tengah" suara ini: kesamaan level dan fase kiri-kanan
        const k = t * BINS + f, l2 = re[0][k] ** 2 + im[0][k] ** 2, r2 = re[1][k] ** 2 + im[1][k] ** 2, ab = Math.sqrt(l2 * r2)
        cen[f] = (((2 * ab) / (l2 + r2 + 1e-12)) * Math.max(0, (re[0][k] * re[1][k] + im[0][k] * im[1][k]) / (ab + 1e-12))) ** 2
      }
    }
    for (let c = 0; c < chs.length; c++)
      for (let s = 0; s < S; s++) {
        for (let f = 0; f < BINS; f++) {
          const rest = mh[f] * (1 - bass[f])
          const g = s === 0 ? 1 - mh[f] : s === 1 ? mh[f] * bass[f] : s === 2 ? (S === 4 ? rest * cen[f] : rest) : rest * (1 - cen[f])
          fr[f] = re[c][t * BINS + f] * g; fi[f] = im[c][t * BINS + f] * g
        }
        for (let f = BINS; f < N; f++) { fr[f] = fr[N - f]; fi[f] = -fi[N - f] }
        fft(fr, fi, true)
        const o = out[s][c]
        for (let i = 0; i < N; i++) o[t * H + i] += (fr[i] * win[i]) / 1.5
      }
  }
  return out.map((stem) => stem.map((o) => o.slice(N, N + L)))
}

/** Dikerjakan per 8 detik (dengan margin) agar memori kecil; UI diberi napas di antara potongan. */
export async function hpssSplit(chs: Float32Array[], sr: number, progress: (p: number) => void) {
  const L = chs[0].length, CH = 8 * sr, M = Math.round(0.5 * sr)
  const S = chs.length === 2 ? 4 : 3
  const out = Array.from({ length: S }, () => chs.map(() => new Float32Array(L)))
  for (let a = 0; a < L; a += CH) {
    const b = Math.min(L, a + CH), s0 = Math.max(0, a - M), s1 = Math.min(L, b + M)
    const parts = hpssChunk(chs.map((c) => c.subarray(s0, s1)), sr)
    for (let s = 0; s < S; s++)
      for (let c = 0; c < chs.length; c++) out[s][c].set(parts[s][c].subarray(a - s0, a - s0 + (b - a)), a)
    progress(b / L)
    await new Promise((res) => setTimeout(res))
  }
  return out
}

/** BPM dari autokorelasi envelope onset. Bisa meleset satu oktaf (setengah / dua kali): tersedia tombol koreksi. */
export function detectBpm(x: Float32Array, sr: number): number | null {
  const hop = 512, fps = sr / hop
  const n = Math.min(Math.floor(x.length / hop) - 2, Math.floor(150 * fps))
  if (n < fps * 8) return null
  const o = new Float32Array(n)
  let prev = 0, mean = 0
  for (let t = 0; t < n; t++) {
    let e = 0
    for (let i = t * hop + 1; i < t * hop + 1024; i++) { const d = x[i] - x[i - 1]; e += d * d }
    const v = Math.log(1 + 1e4 * Math.sqrt(e / 1024))
    o[t] = Math.max(0, v - prev); prev = v; mean += o[t]
  }
  mean /= n
  for (let t = 0; t < n; t++) o[t] -= mean
  const maxLag = Math.floor(fps * 4) + 2, ac = new Float32Array(maxLag + 1)
  for (let l = 1; l <= maxLag; l++) {
    let s = 0
    for (let t = l; t < n; t++) s += o[t] * o[t - l]
    ac[l] = s / (n - l)
  }
  const at = (l: number) => { const i = Math.floor(l); return i + 1 > maxLag ? 0 : ac[i] * (1 - (l - i)) + ac[i + 1] * (l - i) }
  let best = 0, top = -Infinity
  for (let bpm = 60; bpm <= 200; bpm += 0.25) {
    const L = (60 * fps) / bpm
    const score = (at(L) + 0.5 * at(2 * L) + 0.25 * at(4 * L)) * Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.8) ** 2)
    if (score > top) { top = score; best = bpm }
  }
  return Math.round(best * 10) / 10
}
