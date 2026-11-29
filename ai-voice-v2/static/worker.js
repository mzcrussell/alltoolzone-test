/* indic-tiny-tts in the browser: a module worker that loads ONNX Runtime Web, Pyodide, the text frontend and the
   models, and turns text into speech with tts.js.

   Every runtime and model file is listed in manifest.json with its size and sha256. Each one is fetched (redirects
   are followed, e.g. to a CDN), checked against its sha256 and only then kept in the Cache API; a cached copy is
   checked again when it is read, and a bad copy is fetched once more. Without the Cache API the files stay in
   memory only. The vocoder is shared by all languages, and only one language is kept in memory at a time.

   Messages in:  {type: "init", manifest, threads}  {type: "lang", lang}  {type: "speak", id, lang, text, voice,
                 speed}  {type: "stop", id}
   Messages out: {type: "progress", done, total}  {type: "runtime", ok, threads, isolated, code?}
                 {type: "lang", lang, ok, code?}  {type: "chunk", id, index, count}
                 {type: "done", id, wav, seconds, seed, ms}  {type: "failed", id, code, message}
   Error codes: "invalid" (the text or a setting; the page shows the message), "aborted", "quota" (no room to keep
   the files) and "device" (anything else). */
import * as ort from "./ort/ort.wasm.min.mjs";
import { loadPyodide } from "./pyodide/pyodide.mjs";
import { Frontend, Synth, randomSeed, wavBytes } from "./tts.js";

const FORMAT = "indic-tiny-tts-browser/1";
const CACHE_PREFIX = "indic-tiny-tts-";
const CACHE_NAME = CACHE_PREFIX + "1";
const HERE = new URL("./", import.meta.url);
const realFetch = self.fetch.bind(self);

let manifest = null;
let cache = null;
let fe = null;
let vocoder = null;
let runtime = null;  // the promise of the runtime start
let cur = null;      // { lang, synth, active, waiters } in memory
let loading = null;  // { lang, ctrl, promise }
const runs = new Map();

class DeviceError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function codeOf(e) {
  if (e && (e.name === "AbortError" || e.code === "aborted")) return "aborted";
  if (e && e.name === "QuotaExceededError") return "quota";
  if (e && (e.code === "invalid" || e.code === "quota")) return e.code;
  return "device";
}

function post(msg, transfer) {
  self.postMessage(msg, transfer || []);
}

/* ------------------------------------------------------------------ files */
const progress = { done: 0, total: 0, at: 0 };
function tick(n) {
  progress.done += n;
  const now = performance.now();
  if (now - progress.at > 150 || progress.done >= progress.total) {
    progress.at = now;
    post({ type: "progress", done: progress.done, total: progress.total });
  }
}

async function sha256hex(buf) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
  let s = "";
  for (const b of d) s += b.toString(16).padStart(2, "0");
  return s;
}

async function openCache() {
  try {
    if (!self.caches) return null;
    const c = await caches.open(CACHE_NAME);
    for (const name of await caches.keys()) {
      if (name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME) await caches.delete(name);
    }
    return c;
  } catch (e) {
    return null;  // no Cache API here (some browsers turn it off): memory only
  }
}

function wantedShas() {
  const out = new Set();
  const add = (files) => { for (const f of Object.values(files)) out.add(f.sha256); };
  for (const part of Object.values(manifest.runtime)) add(part.files);
  out.add(manifest.vocoder.sha256);
  for (const l of Object.values(manifest.languages)) add(l.files);
  return out;
}

async function dropOldEntries() {
  if (!cache) return;
  try {
    const want = wantedShas();
    for (const req of await cache.keys()) {
      const sha = new URL(req.url).searchParams.get("sha256");
      if (!want.has(sha)) await cache.delete(req);
    }
  } catch (e) { /* best effort */ }
}

async function fetchBytes(url, size, signal) {
  const res = await realFetch(url, { credentials: "omit", cache: "no-store", signal });
  if (!res.ok) throw new DeviceError("device", `HTTP ${res.status} for ${url}`);
  const out = new Uint8Array(size);
  let off = 0;
  if (res.body && res.body.getReader) {
    const rd = res.body.getReader();
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      if (off + value.length > size) {
        rd.cancel();
        throw new DeviceError("device", `too many bytes for ${url}`);
      }
      out.set(value, off);
      off += value.length;
      tick(value.length);
    }
  } else {
    const b = new Uint8Array(await res.arrayBuffer());
    if (b.length > size) throw new DeviceError("device", `too many bytes for ${url}`);
    out.set(b);
    off = b.length;
    tick(b.length);
  }
  return off === size ? out : out.subarray(0, off);
}

/* url -> the checked bytes (Uint8Array); `want` = {bytes, sha256} from the manifest. A bad or unreadable cached copy
   is fetched again; a fetch that fails (network, HTTP error) or brings wrong bytes is tried once more. */
async function getFile(url, want, signal) {
  const key = url + (url.includes("?") ? "&" : "?") + "sha256=" + want.sha256;
  if (cache) {
    let hit = null, b = null;
    try {
      hit = await cache.match(key);
      if (hit) b = new Uint8Array(await hit.arrayBuffer());
    } catch (e) { b = null; }  // an unreadable entry counts as a bad copy
    if (b && b.length === want.bytes && (await sha256hex(b)) === want.sha256) {
      tick(want.bytes);
      return b;
    }
    if (hit) {
      try { await cache.delete(key); } catch (e) { /* fetched again below */ }
    }
  }
  let err = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (signal) signal.throwIfAborted();
    const before = progress.done;
    let b;
    try {
      b = await fetchBytes(url, want.bytes, signal);
    } catch (e) {
      if ((e && e.name === "AbortError") || (signal && signal.aborted)) throw e;
      progress.done = before;
      err = e;
      if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 500));
      continue;
    }
    if (b.length === want.bytes && (await sha256hex(b)) === want.sha256) {
      if (cache) {
        try {
          await cache.put(key, new Response(b, { headers: { "Content-Type": "application/octet-stream" } }));
        } catch (e) {
          if (e && e.name === "QuotaExceededError") throw new DeviceError("quota", "no room to keep the files");
        }
      }
      return b;
    }
    progress.done = before;  // the bytes are fetched again
    err = new DeviceError("device", `checksum mismatch for ${url}`);
  }
  throw err;
}

/* A model run finishes inside microtasks, so without this a Stop message would wait for the whole text: each run
   first lets queued messages in. */
function nextTask() {
  return new Promise((resolve) => {
    const c = new MessageChannel();
    c.port1.onmessage = () => { c.port1.close(); resolve(); };
    c.port2.postMessage(0);
  });
}
function yielding(sess) {
  const run = sess.run.bind(sess);
  sess.run = async (...args) => {
    await nextTask();
    return run(...args);
  };
  return sess;
}

const pageFile = (rel) => new URL(rel, HERE).href;
const hubFile = (repo, revision, file) => `${manifest.hub}/${repo}/resolve/${revision}/${file}`;
const json = (bytes) => JSON.parse(new TextDecoder().decode(bytes));

/* ------------------------------------------------------------------ runtime */
async function startRuntime(threads) {
  const isolated = self.crossOriginIsolated === true;
  const n = isolated ? Math.max(1, Math.min(16, threads | 0)) : 1;
  cache = await openCache();
  await dropOldEntries();
  const rt = manifest.runtime;
  progress.total += Object.values(rt.ort.files).reduce((s, f) => s + f.bytes, 0)
    + Object.values(rt.pyodide.files).reduce((s, f) => s + f.bytes, 0)
    + Object.values(rt.frontend.files).reduce((s, f) => s + f.bytes, 0) + manifest.vocoder.bytes;

  // ORT: the threads and the wasm bytes are set before the first model is opened (they cannot change later)
  const ortWasm = Object.keys(rt.ort.files).find((p) => p.endsWith(".wasm"));
  for (const [p, f] of Object.entries(rt.ort.files)) {
    if (p !== ortWasm) tick(f.bytes);  // the .mjs files load as modules from this page
  }
  ort.env.wasm.numThreads = n;
  ort.env.wasm.proxy = false;
  ort.env.wasm.wasmBinary = await getFile(pageFile(ortWasm), rt.ort.files[ortWasm]);

  // Pyodide reads its wasm, lock file and stdlib through fetch(): it gets the checked bytes
  const served = new Map();
  const types = { ".wasm": "application/wasm", ".json": "application/json", ".zip": "application/zip" };
  for (const [p, f] of Object.entries(rt.pyodide.files)) {
    const ext = p.slice(p.lastIndexOf("."));
    if (!types[ext]) {
      tick(f.bytes);
      continue;  // .mjs/.js load as modules from this page
    }
    served.set(pageFile(p), { bytes: await getFile(pageFile(p), f), type: types[ext] });
  }
  const bundlePath = Object.keys(rt.frontend.files)[0];
  const bundle = await getFile(pageFile(bundlePath), rt.frontend.files[bundlePath]);
  self.fetch = (input, init) => {
    const u = new URL(input instanceof Request ? input.url : String(input), self.location.href).href;
    const hit = served.get(u);
    if (hit) return Promise.resolve(new Response(hit.bytes, { status: 200, headers: { "Content-Type": hit.type } }));
    return realFetch(input, init);
  };
  let py;
  try {
    py = await loadPyodide({ indexURL: pageFile("pyodide/"), stdout: () => {}, stderr: () => {}, packages: [] });
  } finally {
    self.fetch = realFetch;
    served.clear();
  }
  fe = await Frontend.create(py, bundle);

  const v = manifest.vocoder;
  const vb = await getFile(hubFile(v.repo, v.revision, v.file), v);
  vocoder = yielding(await ort.InferenceSession.create(vb, { executionProviders: ["wasm"], graphOptimizationLevel: "all" }));
  return { threads: n, isolated };
}

/* ------------------------------------------------------------------ languages */
async function loadLang(lang, signal) {
  await runtime;
  if (cur && cur.lang === lang) return;
  const l = manifest.languages[lang];
  if (!l) throw new DeviceError("device", `no models for ${lang}`);
  const add = Object.values(l.files).reduce((s, f) => s + f.bytes, 0);
  const start = progress.done;
  progress.total += add;
  const files = {};
  try {
    for (const [p, f] of Object.entries(l.files)) files[p] = await getFile(hubFile(l.repo, l.revision, p), f, signal);
    signal.throwIfAborted();
  } catch (e) {  // the load bar forgets this language's share
    progress.total -= add;
    progress.done = start;
    throw e;
  }
  const config = json(files["config.json"]);
  const onnxManifest = json(files["onnx/onnx_manifest.json"]);
  if (cur) {  // one language in memory at a time; the shared vocoder stays. Runs in progress finish first.
    const old = cur;
    cur = null;
    if (old.active) await new Promise((resolve) => old.waiters.push(resolve));
    await old.synth.release();
  }
  const synth = await Synth.create(ort, { config, onnxManifest, graphs: {
    text_encoder: files["onnx/text_encoder.onnx"], flow_decoder: files["onnx/flow_decoder.onnx"], vocoder } });
  yielding(synth.sessions.text_encoder);
  yielding(synth.sessions.flow_decoder);
  if (!fe.has(lang)) fe.addLanguage(config);
  if (signal.aborted) {
    await synth.release();
    signal.throwIfAborted();
  }
  cur = { lang, synth, active: 0, waiters: [] };
}

function wantLang(lang) {
  if (loading && loading.lang === lang) return loading.promise;
  if (cur && cur.lang === lang && !loading) return Promise.resolve();
  if (loading) loading.ctrl.abort();
  const prev = loading ? loading.promise.catch(() => {}) : Promise.resolve();
  const ctrl = new AbortController();
  const me = { lang, ctrl, promise: null };
  me.promise = prev.then(() => loadLang(lang, ctrl.signal)).finally(() => {
    if (loading === me) loading = null;
  });
  loading = me;
  me.promise.then(() => post({ type: "lang", lang, ok: true }),
    (e) => post({ type: "lang", lang, ok: false, code: codeOf(e), message: String(e && e.message || e) }));
  return me.promise;
}

/* ------------------------------------------------------------------ speech */
async function speak(m) {
  if (loading ? loading.lang !== m.lang : !(cur && cur.lang === m.lang)) {  // the page has moved on: never switch here
    post({ type: "failed", id: m.id, code: "not_ready", message: "language not ready" });
    return;
  }
  const ctrl = new AbortController();
  runs.set(m.id, ctrl);
  let run = null;
  try {
    await wantLang(m.lang);
    if (!cur || cur.lang !== m.lang) throw new DeviceError("device", `language ${m.lang} is not ready`);
    run = cur;  // a language switch waits for this run before it frees these models
    run.active++;
    const t0 = performance.now();
    const prep = fe.prepare(m.lang, m.text);
    const seed = randomSeed();
    const wav = await run.synth.synthesizeIds(prep.ids, {
      voice: m.voice, speed: m.speed, seed, signal: ctrl.signal,
      onChunk: (c) => post({ type: "chunk", id: m.id, index: c.index, count: c.count }),
    });
    const bytes = wavBytes(wav, run.synth.sampleRate);
    post({ type: "done", id: m.id, wav: bytes.buffer, seconds: wav.length / run.synth.sampleRate, seed,
      ms: Math.round(performance.now() - t0) }, [bytes.buffer]);
  } catch (e) {
    post({ type: "failed", id: m.id, code: codeOf(e), message: String(e && e.message || e) });
  } finally {
    runs.delete(m.id);
    if (run && --run.active === 0) run.waiters.splice(0).forEach((f) => f());
  }
}

self.onmessage = (ev) => {
  const m = ev.data || {};
  if (m.type === "init" && !runtime) {
    manifest = m.manifest;
    if (!manifest || manifest.format !== FORMAT) {
      post({ type: "runtime", ok: false, code: "device", message: "unexpected manifest" });
      return;
    }
    runtime = startRuntime(m.threads);
    runtime.then((r) => post({ type: "runtime", ok: true, threads: r.threads, isolated: r.isolated }),
      (e) => post({ type: "runtime", ok: false, code: codeOf(e), message: String(e && e.message || e) }));
  } else if (m.type === "lang" && runtime) {
    // already in memory (e.g. the page picked it again after another language failed to load): say so
    if (cur && cur.lang === m.lang && !loading) post({ type: "lang", lang: m.lang, ok: true });
    else wantLang(m.lang).catch(() => {});
  } else if (m.type === "speak" && runtime) {
    speak(m);
  } else if (m.type === "stop") {
    const c = runs.get(m.id);
    if (c) c.abort();
  }
};
