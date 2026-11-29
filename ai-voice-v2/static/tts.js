/* indic-tiny-tts in the browser: text -> speech with ONNX Runtime Web (wasm) and the released 0.3.0 text frontend
   running in Pyodide. A port of indic_tiny_tts/export/onnx_infer.py (MIT), the code the models ship with.

   The same steps as the Python runtime, in the same float32 arithmetic:
   - durations: w = ceil(exp(d)) * length_scale in float32, frames = max(sum, 1) truncated;
   - length regulation: frame j copies symbol i when cum[i-1] <= j < cum[i];
   - Euler solver over torch.linspace(0, 1, n + 1) in float32;
   - mel = x * std + mean in float32;
   - ISTFT (periodic Hann window, overlap-add, window-square normalisation) in float64 with an own radix-2 FFT;
   - 150 ms of silence between sentences, 16-bit PCM WAV.
   The noise comes from an own seeded generator, so a seed here does not give the same audio as the Python runtime.

   The module has no imports: the caller passes the loaded `ort` module and a Pyodide instance.

     const fe = await Frontend.create(pyodide, bundleBytes);
     fe.addLanguage(config);
     const synth = await Synth.create(ort, { config, onnxManifest, graphs: { text_encoder, flow_decoder, vocoder } });
     const { wav, sampleRate } = await speak(fe, synth, "text", { voice: "female", speed: 1, seed: 7 });
     const bytes = wavBytes(wav, sampleRate);
*/

export const SPEED_RANGE = [0.25, 4.0];
export const MIN_FRAMES = 2;  // a sentence shorter than this many mel frames is skipped (the ISTFT needs >= 2)
export const SEED_MAX = 2147483647;

const f32 = Math.fround;

export class TTSError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "TTSError";
    this.code = code;
  }
}

export function checkSpeed(speed) {
  const s = Number(speed);
  if (typeof speed === "boolean" || !Number.isFinite(s) || s < SPEED_RANGE[0] || s > SPEED_RANGE[1]) {
    throw new TTSError("invalid", `speed must be between ${SPEED_RANGE[0]} and ${SPEED_RANGE[1]}`);
  }
  return s;
}

export function checkSeed(seed) {
  if (!Number.isInteger(seed) || seed < 0 || seed > SEED_MAX) {
    throw new TTSError("invalid", `seed must be an integer between 0 and ${SEED_MAX}`);
  }
  return seed;
}

/* float32 torch.linspace (two-sided formula, equal to torch bit for bit) */
export function torchLinspace(start, end, steps) {
  if (steps === 1) return Float32Array.of(start);
  const step = f32((end - start) / (steps - 1));
  const half = Math.floor(steps / 2);
  const out = new Float32Array(steps);
  for (let i = 0; i < steps; i++) {
    out[i] = i < half ? f32(f32(start) + f32(step * i)) : f32(f32(end) - f32(step * (steps - 1 - i)));
  }
  return out;
}

/* d[Tx] (float32, natural units) -> { w: Float32Array, yLen, yPad }, exactly as the Python runtime:
   w = ceil(exp(d)) * length_scale in float32; yLen = max(float32(sum in float64), 1) truncated. */
export function durations(d, lengthScale, frameMultiple) {
  const ls = f32(lengthScale);
  const w = new Float32Array(d.length);
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    w[i] = f32(Math.ceil(f32(Math.exp(d[i]))) * ls);
    sum += w[i];
  }
  const yLen = Math.trunc(Math.max(f32(sum), 1));
  const yPad = Math.ceil(yLen / frameMultiple) * frameMultiple;
  return { w, yLen, yPad };
}

/* muX[C, Tx] (row-major) -> { muY: [C, yPad], yMask: [yPad] } */
export function lengthRegulate(muX, channels, tx, w, yLen, yPad) {
  const cum = new Float32Array(tx);
  let acc = 0;
  for (let i = 0; i < tx; i++) { acc += w[i]; cum[i] = f32(acc); }
  const muY = new Float32Array(channels * yPad);
  const yMask = new Float32Array(yPad);
  let tok = 0;
  for (let j = 0; j < yPad; j++) {
    while (tok < tx && !(cum[tok] > j)) tok++;  // first i with cum[i] > j
    if (tok >= tx || !(j < yLen)) continue;
    yMask[j] = 1;
    for (let c = 0; c < channels; c++) muY[c * yPad + j] = muX[c * tx + tok];
  }
  return { muY, yMask };
}

const fftTables = new Map();

function fftTable(n) {
  let t = fftTables.get(n);
  if (t) return t;
  if (n < 2 || (n & (n - 1)) !== 0) throw new TTSError("config", `n_fft must be a power of two, got ${n}`);
  const bits = Math.round(Math.log2(n));
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    rev[i] = r;
  }
  const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
  for (let k = 0; k < n / 2; k++) { cos[k] = Math.cos(2 * Math.PI * k / n); sin[k] = Math.sin(2 * Math.PI * k / n); }
  const win = new Float64Array(n);  // periodic Hann, as torch.hann_window
  for (let i = 0; i < n; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n);
  t = { rev, cos, sin, win };
  fftTables.set(n, t);
  return t;
}

/* in-place inverse complex FFT without the 1/n factor (radix 2, decimation in time) */
function ifftInPlace(re, im, tab) {
  const n = re.length;
  const { rev, cos, sin } = tab;
  for (let i = 0; i < n; i++) {
    const j = rev[i];
    if (j > i) {
      let x = re[i]; re[i] = re[j]; re[j] = x;
      x = im[i]; im[i] = im[j]; im[j] = x;
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1, stride = n / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k++) {
        const wr = cos[k * stride], wi = sin[k * stride];  // exp(+2 pi i k / size)
        const a = start + k, b = a + half;
        const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
      }
    }
  }
}

/* [F, T] spectrum (row-major float32, F = nFft / 2 + 1) -> waveform (float32), equal to torch.istft(center=True,
   Hann window) ("center" padding) or the Vocos "same"-padding ISTFT. Computed in float64. */
export function istft(real, imag, frames, nFft, hop, padding = "center") {
  if (padding !== "center" && padding !== "same") throw new TTSError("config", `unknown padding ${padding}`);
  const bins = nFft / 2 + 1;
  if (real.length !== bins * frames || imag.length !== bins * frames) throw new TTSError("config", "spectrum shape");
  const tab = fftTable(nFft);
  const win = tab.win;
  const total = nFft + hop * (frames - 1);
  const y = new Float64Array(total), env = new Float64Array(total);
  const re = new Float64Array(nFft), im = new Float64Array(nFft);
  const half = nFft / 2;
  for (let t = 0; t < frames; t++) {
    // Hermitian spectrum of a real frame; the imaginary parts of the DC and Nyquist bins are ignored (as irfft)
    re[0] = real[t]; im[0] = 0;
    re[half] = real[half * frames + t]; im[half] = 0;
    for (let k = 1; k < half; k++) {
      const r = real[k * frames + t], i = imag[k * frames + t];
      re[k] = r; im[k] = i;
      re[nFft - k] = r; im[nFft - k] = -i;
    }
    ifftInPlace(re, im, tab);
    const off = t * hop;
    for (let n = 0; n < nFft; n++) {
      y[off + n] += (re[n] / nFft) * win[n];
      env[off + n] += win[n] * win[n];
    }
  }
  const pad = padding === "center" ? Math.floor(nFft / 2) : Math.floor((nFft - hop) / 2);
  const len = total - 2 * pad;
  const out = new Float32Array(Math.max(len, 0));
  for (let n = 0; n < len; n++) {
    const e = env[pad + n];
    if (e < 1e-11) throw new TTSError("config", "istft: window overlap-add is ~0");
    out[n] = y[pad + n] / e;
  }
  return out;
}

/* seeded N(0, 1) float32 noise: xoshiro128** uniform bits, Box-Muller pairs */
export function gaussianNoise(seed) {
  let s = (Number(seed) >>> 0) || 0;
  const splitmix = () => {
    s = (s + 0x9e3779b9) >>> 0;
    let z = s;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
    return (z ^ (z >>> 16)) >>> 0;
  };
  let a = splitmix(), b = splitmix(), c = splitmix(), d = splitmix();
  if ((a | b | c | d) === 0) a = 1;
  const next = () => {
    const r = Math.imul(((Math.imul(b, 5) << 7) | (Math.imul(b, 5) >>> 25)), 9) >>> 0;
    const t = (b << 9) >>> 0;
    c ^= a; d ^= b; b ^= c; a ^= d; c ^= t;
    d = ((d << 11) | (d >>> 21)) >>> 0;
    a >>>= 0; b >>>= 0; c >>>= 0;
    return r;
  };
  let spare = null;
  return (shape) => {
    const n = Array.isArray(shape) ? shape.reduce((p, x) => p * x, 1) : shape;
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      if (spare !== null) { out[i] = spare; spare = null; continue; }
      const u1 = (next() + 0.5) / 4294967296, u2 = next() / 4294967296;
      const r = Math.sqrt(-2 * Math.log(u1));
      out[i] = r * Math.cos(2 * Math.PI * u2);
      spare = f32(r * Math.sin(2 * Math.PI * u2));
    }
    return out;
  };
}

export function randomSeed() {
  const u = new Uint32Array(1);
  globalThis.crypto.getRandomValues(u);
  return u[0] % (SEED_MAX + 1);
}

/* mono float32 [-1, 1] -> 16-bit PCM WAV bytes (the same bytes as Python's wave module writes) */
export function wavBytes(wav, sampleRate) {
  const n = wav.length, buf = new ArrayBuffer(44 + 2 * n), v = new DataView(buf);
  const tag = (o, s) => { for (let i = 0; i < 4; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  tag(0, "RIFF"); v.setUint32(4, 36 + 2 * n, true); tag(8, "WAVE");
  tag(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  tag(36, "data"); v.setUint32(40, 2 * n, true);
  for (let i = 0; i < n; i++) {
    const x = wav[i] > 1 ? 1 : wav[i] < -1 ? -1 : wav[i];  // NaN stays NaN and becomes 0 below
    v.setInt16(44 + 2 * i, Math.trunc(f32(x * 32767)) || 0, true);
  }
  return new Uint8Array(buf);
}

const ENCODER_INPUTS = ["tokens", "token_lengths", "language", "speaker", "style"];
const DECODER_INPUTS = ["x", "mask", "mu", "t", "cond"];

function graphNames(onnxManifest, graph, kind) {
  const g = onnxManifest && onnxManifest.graphs && onnxManifest.graphs[graph];
  if (!g || !Array.isArray(g[kind])) throw new TTSError("config", `onnx_manifest.json has no ${graph} ${kind}`);
  return g[kind].map((x) => x.name);
}

function sameNames(a, b) {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/* One language: its text encoder and flow decoder, plus the shared vocoder. */
export class Synth {
  constructor(ort, config, onnxManifest, sessions, owned) {
    this.ort = ort;
    this.config = config;
    this.lang = config.language;
    this.sampleRate = Number(config.sample_rate);
    this.voices = { ...config.voices };
    this.defaultVoice = config.default_voice || Object.keys(this.voices)[0];
    const syn = config.synthesis || {};
    this.nTimesteps = Number(syn.n_timesteps ?? 4);
    this.temperature = Number(syn.temperature ?? 0.667);
    this.lengthScale = { ...(syn.length_scale || {}) };
    this.style = syn.style || "read";
    this.pauseS = Number(syn.sentence_pause_s ?? 0.15);
    this.melMean = f32(config.mel_stats[0]);
    this.melStd = f32(config.mel_stats[1]);
    const head = config.vocoder.head;
    this.nFft = Number(head.n_fft);
    this.hop = Number(head.hop_length);
    this.padding = head.padding || "same";
    this.frameMultiple = Number(onnxManifest.frame_multiple);
    this.maxTokens = Number(onnxManifest.max_tokens);
    if (!config.ids) throw new TTSError("config", "config.json has no ids table");
    this.ids = config.ids;
    this.sessions = sessions;
    this.owned = owned;
    this.encOut = graphNames(onnxManifest, "text_encoder", "outputs");  // [mu_x, durations, cond]
    this.decOut = graphNames(onnxManifest, "flow_decoder", "outputs")[0];
    this.vocOut = graphNames(onnxManifest, "vocoder", "outputs");  // [real, imag]
    this.vocIn = graphNames(onnxManifest, "vocoder", "inputs")[0];
    if (!sameNames(graphNames(onnxManifest, "text_encoder", "inputs"), ENCODER_INPUTS) ||
        !sameNames(graphNames(onnxManifest, "flow_decoder", "inputs"), DECODER_INPUTS) || this.encOut.length !== 3 ||
        this.vocOut.length !== 2) {
      throw new TTSError("config", "unexpected graph inputs or outputs");
    }
  }

  /* graphs: { text_encoder, flow_decoder, vocoder }, each the model bytes (Uint8Array) or a ready InferenceSession
     (pass the shared vocoder that way); release() frees only what create() opened. */
  static async create(ort, { config, onnxManifest, graphs, sessionOptions }) {
    const so = sessionOptions || { executionProviders: ["wasm"], graphOptimizationLevel: "all" };
    const sessions = {}, owned = [];
    try {
      for (const g of ["text_encoder", "flow_decoder", "vocoder"]) {
        const x = graphs[g];
        if (x instanceof Uint8Array) {
          sessions[g] = await ort.InferenceSession.create(x, so);
          owned.push(g);
        } else if (x && typeof x.run === "function") {
          sessions[g] = x;
        } else {
          throw new TTSError("config", `missing graph ${g}`);
        }
      }
      return new Synth(ort, config, onnxManifest, sessions, owned);
    } catch (e) {
      for (const g of owned) {
        try { await sessions[g].release(); } catch { /* keep the first error */ }
      }
      throw e;
    }
  }

  async release() {
    for (const g of this.owned) await this.sessions[g].release();
    this.owned = [];
  }

  tensor(type, data, dims) {
    return new this.ort.Tensor(type, data, dims);
  }

  speaker(voice) {
    const v = voice || this.defaultVoice;
    if (!Object.prototype.hasOwnProperty.call(this.voices, v)) {
      throw new TTSError("invalid", `unknown voice ${v}; choose from ${Object.keys(this.voices).sort().join(", ")}`);
    }
    return this.voices[v];
  }

  async encode(ids, spk) {
    if (ids.length > this.maxTokens) throw new TTSError("invalid", `${ids.length} symbols > ${this.maxTokens}`);
    const i64 = (a) => BigInt64Array.from(a, (x) => BigInt(x));
    const o = await this.sessions.text_encoder.run({
      tokens: this.tensor("int64", i64(ids), [1, ids.length]),
      token_lengths: this.tensor("int64", i64([ids.length]), [1]),
      language: this.tensor("int64", i64([this.ids.language]), [1]),
      speaker: this.tensor("int64", i64([this.ids.speakers[spk]]), [1]),
      style: this.tensor("int64", i64([this.ids.styles[this.style]]), [1]),
    });
    const [mu, d, cond] = this.encOut.map((n) => o[n]);
    return { muX: mu.data, channels: mu.dims[1], tx: mu.dims[2], dur: d.data, cond: cond.data, condDims: cond.dims };
  }

  /* Euler ODE from x0 = z (temperature-scaled noise [1, C, yPad]) -> normalised mel [1, C, yPad] */
  async decode(muY, yMask, cond, condDims, z, channels, yPad, signal) {
    const ts = torchLinspace(0, 1, this.nTimesteps + 1);
    const mask = this.tensor("float32", yMask, [1, 1, yPad]);
    const mu = this.tensor("float32", muY, [1, channels, yPad]);
    const c = this.tensor("float32", cond, condDims);
    let x = z, t = ts[0], dt = f32(ts[1] - ts[0]);
    for (let step = 1; step < ts.length; step++) {
      if (signal) signal.throwIfAborted();
      const o = await this.sessions.flow_decoder.run({
        x: this.tensor("float32", x, [1, channels, yPad]), mask, mu, t: this.tensor("float32", Float32Array.of(t), [1]),
        cond: c,
      });
      const v = o[this.decOut].data;
      const nx = new Float32Array(x.length);
      for (let i = 0; i < x.length; i++) nx[i] = f32(x[i] + f32(dt * v[i]));
      x = nx;
      t = f32(t + dt);
      if (step < ts.length - 1) dt = f32(ts[step + 1] - t);
    }
    return x;
  }

  async vocode(mel, channels, frames) {
    const o = await this.sessions.vocoder.run({ [this.vocIn]: this.tensor("float32", mel, [1, channels, frames]) });
    const [re, im] = this.vocOut.map((n) => o[n]);
    return istft(re.data, im.data, frames, this.nFft, this.hop, this.padding);
  }

  /* ids -> mel for one sentence; noise(shape) gives N(0, 1) float32 values */
  async acoustic(ids, spk, lengthScale, noise, signal) {
    const enc = await this.encode(ids, spk);
    const { w, yLen, yPad } = durations(enc.dur, lengthScale, this.frameMultiple);
    const { muY, yMask } = lengthRegulate(enc.muX, enc.channels, enc.tx, w, yLen, yPad);
    const z0 = noise([1, enc.channels, yPad]);
    if (!(z0 instanceof Float32Array) || z0.length !== enc.channels * yPad) throw new TTSError("config", "noise shape");
    const temp = f32(this.temperature);
    const z = new Float32Array(z0.length);
    for (let i = 0; i < z.length; i++) z[i] = f32(z0[i] * temp);
    const dec = await this.decode(muY, yMask, enc.cond, enc.condDims, z, enc.channels, yPad, signal);
    const mel = new Float32Array(enc.channels * yLen);
    for (let c = 0; c < enc.channels; c++) {
      for (let j = 0; j < yLen; j++) mel[c * yLen + j] = f32(f32(dec[c * yPad + j] * this.melStd) + this.melMean);
    }
    return { ...enc, w, yLen, yPad, mel };
  }

  /* sentences of symbol ids -> one float32 waveform in [-1, 1] at this.sampleRate.
     opts: voice, speed (> 1 talks faster), seed, noise(shape) (overrides seed), signal (AbortSignal),
     onChunk({ index, count, wav, frames }) after each sentence (wav is a copy the caller may transfer). */
  async synthesizeIds(chunks, opts = {}) {
    const spk = this.speaker(opts.voice);
    const lengthScale = Number(this.lengthScale[spk] ?? 1.0) / checkSpeed(opts.speed ?? 1);
    const noise = opts.noise || gaussianNoise(checkSeed(opts.seed ?? randomSeed()));
    const pause = new Float32Array(Math.trunc(this.pauseS * this.sampleRate));
    const pieces = [];
    for (let i = 0; i < chunks.length; i++) {
      if (opts.signal) opts.signal.throwIfAborted();
      const out = await this.acoustic(chunks[i], spk, lengthScale, noise, opts.signal);
      if (out.yLen < MIN_FRAMES) continue;
      const wav = await this.vocode(out.mel, out.channels, out.yLen);
      for (let k = 0; k < wav.length; k++) wav[k] = wav[k] > 1 ? 1 : wav[k] < -1 ? -1 : wav[k];
      if (pieces.length) pieces.push(pause);
      pieces.push(wav);
      if (opts.onChunk) opts.onChunk({ index: i, count: chunks.length, wav: wav.slice(), frames: out.yLen });
    }
    const n = pieces.reduce((s, p) => s + p.length, 0);
    const all = new Float32Array(n);
    let off = 0;
    for (const p of pieces) { all.set(p, off); off += p.length; }
    return all;
  }
}

const FRONTEND_PY = `
import json, sys, warnings
if "/fe" not in sys.path:
    sys.path.insert(0, "/fe")
from indic_tiny_tts.frontend.textproc import TextFrontendMixin
from indic_tiny_tts.frontend.tokenizer import Tokenizer


class _Frontend(TextFrontendMixin):
    def __init__(self, cfg):
        self.config = cfg
        self.lang = cfg["language"]
        self.tokenizer = Tokenizer.from_dict(cfg["vocab"])


_langs = {}


def _add(cfg_json):
    cfg = json.loads(cfg_json)
    _langs[cfg["language"]] = _Frontend(cfg)
    return cfg["language"]


def _prepare(lang, text):
    m = _langs[lang]
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        norm = m.normalize(text)
    chunks = m._chunks(norm)
    return json.dumps({"normalized": norm, "chunks": chunks, "ids": [m._ids(c) for c in chunks]})
`;

/* The released text frontend in Pyodide: text -> normalised text -> sentences -> symbol ids. */
export class Frontend {
  constructor(py) {
    this.py = py;
    this.langs = new Set();
  }

  /* bundle: the frontend zip (bytes); loads it into /fe of the Pyodide file system */
  static async create(py, bundle) {
    py.unpackArchive(bundle, "zip", { extractDir: "/fe" });
    const ns = py.toPy({});
    try {
      py.runPython(FRONTEND_PY, { globals: ns });
    } catch (e) {
      ns.destroy();
      throw e;
    }
    const fe = new Frontend(py);
    fe.ns = ns;
    fe.addFn = ns.get("_add");
    fe.prepareFn = ns.get("_prepare");
    return fe;
  }

  addLanguage(config) {
    const lang = this.addFn(JSON.stringify(config));
    this.langs.add(lang);
    return lang;
  }

  has(lang) {
    return this.langs.has(lang);
  }

  /* -> { normalized, chunks: [str], ids: [[int]] } */
  prepare(lang, text) {
    if (!this.langs.has(lang)) throw new TTSError("config", `language ${lang} is not loaded`);
    return JSON.parse(this.prepareFn(lang, String(text)));
  }

  destroy() {
    for (const f of [this.addFn, this.prepareFn, this.ns]) if (f && f.destroy) f.destroy();
    this.addFn = this.prepareFn = this.ns = null;
  }
}

/* text -> { wav, sampleRate, normalized }; opts as Synth.synthesizeIds */
export async function speak(frontend, synth, text, opts = {}) {
  const fe = frontend.prepare(synth.lang, text);
  const wav = await synth.synthesizeIds(fe.ids, opts);
  return { wav, sampleRate: synth.sampleRate, normalized: fe.normalized };
}
