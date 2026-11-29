// DSP maison : FFT, MFCC, F0, vocodeur LPC, filigrane, WAV. Tout reste dans le navigateur.
export const SR = 16000;

export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const a = i + j, b = a + len / 2;
        const vr = re[b] * cr - im[b] * ci, vi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - vr; im[b] = im[a] - vi; re[a] += vr; im[a] += vi;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}

/* ---------- MFCC : trames 1024, pas 512, 26 filtres 80–4000 Hz, DCT-II, 13 coefficients ---------- */
const hzToMel = (h) => 2595 * Math.log10(1 + h / 700);
const melToHz = (m) => 700 * (10 ** (m / 2595) - 1);

export function mfcc(d) {
  const N = 1024, hop = 512, M = 26, K = 13;
  const lo = hzToMel(80), hi = hzToMel(4000);
  const bins = Array.from({ length: M + 2 }, (_, i) => Math.round((melToHz(lo + ((hi - lo) * i) / (M + 1)) * N) / SR));
  const mean = new Array(K).fill(0);
  let count = 0;
  for (let off = 0; off + N <= d.length; off += hop) {
    const re = new Float32Array(N), im = new Float32Array(N);
    for (let i = 0; i < N; i++) re[i] = d[off + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)));
    fft(re, im);
    const p = new Float32Array(N / 2);
    for (let k = 0; k < N / 2; k++) p[k] = re[k] * re[k] + im[k] * im[k];
    const e = [];
    for (let f = 0; f < M; f++) {
      let s = 0;
      for (let k = bins[f]; k < bins[f + 1]; k++) s += (p[k] * (k - bins[f])) / (bins[f + 1] - bins[f] || 1);
      for (let k = bins[f + 1]; k < bins[f + 2]; k++) s += (p[k] * (bins[f + 2] - k)) / (bins[f + 2] - bins[f + 1] || 1);
      e.push(Math.log(1 + s));
    }
    for (let c = 0; c < K; c++) {
      let s = 0;
      for (let m = 0; m < M; m++) s += e[m] * Math.cos((Math.PI * c * (m + 0.5)) / M);
      mean[c] += s;
    }
    count++;
  }
  return mean.map((v) => v / (count || 1));
}

export function similarity(a, b) {
  let dot = 0, na = 0, nb = 0;
  for (let i = 1; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] ** 2; nb += b[i] ** 2; }
  return na && nb ? Math.max(0, Math.min(1, dot / Math.sqrt(na * nb))) : 0;
}

/* ---------- Hauteur (F0) par autocorrélation normalisée ---------- */
export function framePitch(x, start, size = 640) {
  const minLag = Math.floor(SR / 400), maxLag = Math.ceil(SR / 65);
  if (start < 0 || start + size + maxLag >= x.length) return 0;
  let e0 = 0;
  for (let i = 0; i < size; i++) e0 += x[start + i] ** 2;
  if (e0 / size < 4e-5) return 0;
  const r = new Float32Array(maxLag + 1);
  let best = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let c = 0, e = 0;
    for (let i = 0; i < size; i++) { c += x[start + i] * x[start + i + lag]; e += x[start + i + lag] ** 2; }
    r[lag] = c / Math.sqrt(e0 * e + 1e-12);
    if (r[lag] > best) best = r[lag];
  }
  if (best < 0.5) return 0;
  for (let lag = minLag + 1; lag < maxLag; lag++) {
    if (r[lag] >= best * 0.9 && r[lag] >= r[lag - 1] && r[lag] >= r[lag + 1]) {
      const d = r[lag - 1] - 2 * r[lag] + r[lag + 1];
      return SR / (lag + (d ? (0.5 * (r[lag - 1] - r[lag + 1])) / d : 0));
    }
  }
  return 0;
}

export function toneProfile(x) {
  const f0 = [];
  for (let s = 0; s < x.length; s += 320) { const f = framePitch(x, s); if (f) f0.push(f); }
  f0.sort((a, b) => a - b);
  const q = (p) => (f0.length ? f0[Math.min(f0.length - 1, Math.floor(p * f0.length))] : 0);
  let e = 0;
  for (const v of x) e += v * v;
  let voicedFrames = 0, frames = 0;
  for (let s = 0; s + 320 <= x.length; s += 320, frames++) {
    let w = 0;
    for (let i = s; i < s + 320; i++) w += x[i] ** 2;
    if (Math.sqrt(w / 320) > 0.015) voicedFrames++;
  }
  return {
    median: q(0.5), low: q(0.1), high: q(0.9),
    level: 10 * Math.log10(e / (x.length || 1) + 1e-12),
    speech: frames ? voicedFrames / frames : 0,
    seconds: x.length / SR,
  };
}

/* ---------- Vocodeur LPC : écoute la voix, la reconstruit avec sa hauteur et son timbre ---------- */
function levinson(r, order) {
  const a = new Float64Array(order + 1), k = new Float64Array(order);
  a[0] = 1;
  let err = r[0];
  for (let i = 1; i <= order; i++) {
    let acc = r[i];
    for (let j = 1; j < i; j++) acc += a[j] * r[i - j];
    const ki = err > 1e-12 ? -acc / err : 0;
    k[i - 1] = ki;
    const prev = a.slice();
    for (let j = 1; j < i; j++) a[j] = prev[j] + ki * prev[i - j];
    a[i] = ki;
    err *= 1 - ki * ki;
  }
  return { a, err: Math.max(err, 0) };
}

export function voiceEcho(x, { semitones = 0, speed = 1 } = {}) {
  const ORDER = 18, WIN = 480, HOP = 160;
  const pre = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) pre[i] = x[i] - 0.94 * (x[i - 1] || 0);

  const frames = [];
  for (let s = 0; s < x.length; s += HOP) {
    const from = s - (WIN - HOP) / 2;
    const w = new Float32Array(WIN);
    let power = 0;
    for (let i = 0; i < WIN; i++) {
      const h = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (WIN - 1));
      w[i] = (pre[from + i] || 0) * h;
      power += h * h;
    }
    const r = new Float64Array(ORDER + 1);
    for (let l = 0; l <= ORDER; l++) for (let i = l; i < WIN; i++) r[l] += w[i] * w[i - l];
    r[0] *= 1.0001;
    const { a, err } = levinson(r, ORDER);
    frames.push({ a, gain: Math.sqrt(err / power), f0: framePitch(x, Math.max(0, s - 240)) });
  }
  // Lissage médian de F0 pour éviter les sauts
  const raw = frames.map((f) => f.f0);
  frames.forEach((f, i) => {
    const w = raw.slice(Math.max(0, i - 2), i + 3).sort((p, q) => p - q);
    f.f0 = w[Math.floor(w.length / 2)];
  });

  const out = new Float32Array(Math.floor(x.length / speed));
  const mem = new Float64Array(ORDER);
  const ratio = 2 ** (semitones / 12);
  let next = 0, de = 0, seed = 99;
  const noise = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296) * 2 - 1;
  for (let n = 0; n < out.length; n++) {
    const pos = (n * speed) / HOP;
    const i = Math.min(frames.length - 1, Math.floor(pos));
    const f = frames[i], g = frames[Math.min(frames.length - 1, i + 1)], t = pos - i;
    const gain = f.gain * (1 - t) + g.gain * t;
    let exc;
    if (f.f0) {
      const period = SR / (f.f0 * ratio);
      exc = noise() * 0.12;
      if (n >= next) { exc += Math.sqrt(period); next = n + period * (1 + noise() * 0.008); }
    } else exc = noise() * 1.5;
    let y = exc * gain;
    for (let j = 0; j < ORDER; j++) y -= f.a[j + 1] * mem[j];
    for (let j = ORDER - 1; j > 0; j--) mem[j] = mem[j - 1];
    mem[0] = y;
    de = y + 0.94 * de;
    out[n] = de;
  }
  return normalise(out, x);
}

function normalise(out, ref) {
  const rms = (a) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / (a.length || 1));
  const g = rms(ref) / (rms(out) || 1);
  let peak = 0;
  for (let i = 0; i < out.length; i++) { out[i] *= g; peak = Math.max(peak, Math.abs(out[i])); }
  if (peak > 0.95) for (let i = 0; i < out.length; i++) out[i] *= 0.95 / peak;
  return out;
}

/* ---------- Filigrane ConAudio (étalement de spectre). Même algorithme dans local_clone.py ---------- */
export function watermark(x, strength = 0.003) {
  const chips = new Float32Array(4096);
  let s = 0x0c0a0d10;
  for (let i = 0; i < chips.length; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; chips[i] = s >>> 31 ? 1 : -1; }
  const out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = Math.max(-1, Math.min(1, x[i] + strength * chips[i % 4096]));
  return out;
}

/* ---------- Audio ---------- */
export async function decodeTo16k(arrayBuffer, maxSeconds = 30) {
  const ctx = new AudioContext();
  try {
    const buf = await ctx.decodeAudioData(arrayBuffer);
    const off = new OfflineAudioContext(1, Math.max(1, Math.floor(Math.min(buf.duration, maxSeconds) * SR)), SR);
    const src = off.createBufferSource();
    src.buffer = buf; src.connect(off.destination); src.start();
    return (await off.startRendering()).getChannelData(0).slice();
  } finally { await ctx.close(); }
}

export function encodeWav(x) {
  const v = new DataView(new ArrayBuffer(44 + x.length * 2));
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); v.setUint32(4, 36 + x.length * 2, true); w(8, "WAVE"); w(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, SR, true); v.setUint32(28, SR * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, "data"); v.setUint32(40, x.length * 2, true);
  for (let i = 0; i < x.length; i++) {
    const s = Math.max(-1, Math.min(1, x[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return v.buffer;
}
