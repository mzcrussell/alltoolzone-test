/* indic-tiny-tts: runs the models in this browser through a worker (static/worker.js) */
(function () {
  "use strict";

  /* phones and tablets get fewer threads; mobile detection only sets the thread count */
  function isMobile(nav) {
    nav = nav || {};
    if (nav.userAgentData && typeof nav.userAgentData.mobile === "boolean") return nav.userAgentData.mobile;
    const ua = String(nav.userAgent || "");
    return /Android|iPhone|iPod|Mobile/i.test(ua) || ((nav.maxTouchPoints || 0) > 1 && /Mac/.test(String(nav.platform || "")));
  }

  function threadCount(nav, isolated) {
    nav = nav || {};
    if (!isolated) return 1;
    const cores = nav.hardwareConcurrency || 4;
    if (isMobile(nav)) return Math.max(1, Math.min(2, cores));
    return Math.max(2, Math.min(8, Math.floor(cores / 2) + 1));
  }

  /* no browser path on very small devices, without workers or WebAssembly, or when the visitor asks to save data */
  function usable(g) {
    const nav = g.navigator || {};
    if (typeof g.Worker !== "function" || typeof g.WebAssembly !== "object") return false;
    if (typeof nav.deviceMemory === "number" && nav.deviceMemory < 2) return false;
    if (nav.connection && nav.connection.saveData === true) return false;
    return true;
  }

  class DeviceError extends Error {
    constructor(code, message) {
      super(message || "The browser could not make the audio.");
      this.code = code;
    }
  }

  const STOP_GRACE_MS = 3000;
  const state = { phase: "off", lang: null, langReady: null, failed: false, threads: 1, isolated: false,
    done: 0, total: 0 };
  let worker = null;
  let manifest = null;
  let nextId = 1;
  const pending = new Map();
  const stopping = new Map();  // id -> timer: the worker was asked to stop this run
  const listeners = [];
  const settleWaiters = [];
  let restarting = false;  // a worker that did not stop in time is being replaced

  function settling() { return stopping.size > 0 || restarting; }
  function emit() {
    if (restarting && state.phase !== "loading") restarting = false;
    if (!settling()) settleWaiters.splice(0).forEach(function (f) { f(); });
    listeners.forEach(function (f) { try { f(state); } catch (e) { /* a listener must not break the others */ } });
  }

  function onMessage(ev) {
    const m = ev.data || {};
    if (m.type === "progress") {
      state.done = m.done; state.total = m.total;
      emit();
    } else if (m.type === "runtime") {
      if (m.ok) {
        state.threads = m.threads; state.isolated = m.isolated;
        state.phase = "loading";
        if (state.lang) worker.postMessage({ type: "lang", lang: state.lang });
      } else {
        fail();
      }
      emit();
    } else if (m.type === "lang") {
      if (m.ok && m.lang === state.lang) {
        state.langReady = m.lang;
        state.phase = "ready";
      } else if (!m.ok && m.code !== "aborted" && m.lang === state.lang) {
        // no room to keep the files: the server only (R15). Any other failure turns off only this language: the
        // server makes it; it is tried again when picked again after another one; the others stay in the browser.
        if (m.code === "quota") fail();
        else if (state.phase !== "off") state.phase = "ready";
      }
      emit();
    } else if (m.type === "chunk" || m.type === "done" || m.type === "failed") {
      if (m.type !== "chunk" && stopping.has(m.id)) {
        clearTimeout(stopping.get(m.id));
        stopping.delete(m.id);
        emit();
        return;
      }
      const p = pending.get(m.id);
      if (!p) return;
      if (m.type === "chunk") { if (p.onProgress) p.onProgress(m.index + 1, m.count); return; }
      pending.delete(m.id);
      if (m.type === "done") p.resolve(m);
      else p.reject(new DeviceError(m.code, m.code === "invalid" ? m.message : null));
    }
  }

  function spawn() {
    worker = new Worker("../ai-voice-v2/static/worker.js", { type: "module" });
    worker.onmessage = onMessage;
    worker.onerror = function () { fail(); };
    worker.postMessage({ type: "init", manifest: manifest,
      threads: threadCount(navigator, self.crossOriginIsolated === true) });
  }

  /* the browser path is off for the rest of this visit (the page then uses the server only) */
  function fail() {
    state.failed = true;
    state.phase = "off";
    state.langReady = null;
    if (worker) { worker.terminate(); worker = null; }
    pending.forEach(function (p) { p.reject(new DeviceError("device")); });
    pending.clear();
    stopping.forEach(function (t) { clearTimeout(t); });
    stopping.clear();
    emit();
  }

  /* best effort: ask the browser to keep the model files (~120 MB) instead of evicting them under pressure.
     Chrome and Safari decide silently; Firefox would show a prompt, so it is not asked there. */
  function keepFiles() {
    try {
      if (/Firefox\//.test(String(navigator.userAgent || ""))) return;
      if (navigator.storage && typeof navigator.storage.persist === "function") {
        Promise.resolve(navigator.storage.persist()).catch(function () {});
      }
    } catch (e) { /* not available here */ }
  }

  const TTSDevice = {
    isMobile: isMobile,
    threadCount: threadCount,
    DeviceError: DeviceError,
    state: state,
    onChange: function (f) { listeners.push(f); },

    /* silent start after the first paint: the runtime, the shared vocoder and `lang` */
    start: async function (lang) {
      state.lang = lang;
      if (worker || state.failed || !usable(self)) return;
      state.phase = "loading";
      emit();
      keepFiles();
      try {
        const res = await fetch("../ai-voice-v2/static/manifest.json", { credentials: "omit", cache: "no-cache" });
        if (!res.ok) throw new Error("manifest " + res.status);
        manifest = await res.json();
        spawn();
      } catch (e) {
        fail();
      }
    },

    /* the visitor picked another language: load it (the worker frees the previous one) */
    select: function (lang) {
      if (state.lang === lang) return;
      state.lang = lang;
      if (state.langReady !== lang) {
        state.langReady = null;
        if (state.phase === "ready") state.phase = "loading";
      }
      if (worker && state.phase !== "off") worker.postMessage({ type: "lang", lang: lang });
      emit();
    },

    ready: function (lang) {
      return !state.failed && state.phase === "ready" && state.langReady === lang && worker !== null
        && stopping.size === 0;
    },

    fail: fail,
    unload: function () {
      if (worker) {
        worker.terminate();
        worker = null;
      }

      pending.forEach(function (p) {
        p.reject(new DeviceError("aborted"));
      });
      pending.clear();

      stopping.forEach(function (t) {
        clearTimeout(t);
      });
      stopping.clear();

      restarting = false;
      state.phase = "off";
      state.lang = null;
      state.langReady = null;
      state.failed = false;
      state.done = 0;
      state.total = 0;

      emit();
    },

    /* after a Stop: resolves once the worker has stopped (or was replaced and is ready again), or after `ms` */
    settled: function (ms) {
      if (!settling()) return Promise.resolve();
      return new Promise(function (resolve) {
        const t = setTimeout(resolve, ms);
        settleWaiters.push(function () { clearTimeout(t); resolve(); });
      });
    },

    /* -> { blob, seconds, seed, ms }; rejects with DeviceError (code invalid|aborted|quota|device, or not_ready:
       the language changed or the worker is being replaced; then the server is asked and nothing is turned off) */
    speak: function (req, signal, onProgress) {
      if (!this.ready(req.lang)) return Promise.reject(new DeviceError("not_ready"));
      if (signal && signal.aborted) return Promise.reject(new DeviceError("aborted"));
      const id = nextId++;
      return new Promise(function (resolve, reject) {
        pending.set(id, { resolve: resolve, reject: reject, onProgress: onProgress });
        if (signal) {
          const stop = function () {
            if (!pending.has(id)) return;
            worker.postMessage({ type: "stop", id: id });
            pending.delete(id);
            reject(new DeviceError("aborted"));
            // a worker that does not stop soon is replaced (the files then come from the cache again)
            stopping.set(id, setTimeout(function () {
              stopping.delete(id);
              if (!worker) return;
              stopping.forEach(function (t) { clearTimeout(t); });
              stopping.clear();
              pending.forEach(function (q) { q.reject(new DeviceError("not_ready")); });
              pending.clear();
              worker.terminate();
              state.langReady = null;
              state.phase = "loading";
              restarting = true;
              spawn();
              emit();
            }, STOP_GRACE_MS));
          };
          signal.addEventListener("abort", stop, { once: true });
        }
        worker.postMessage({ type: "speak", id: id, lang: req.lang, text: req.text, voice: req.voice,
          speed: req.speed });
      }).then(function (m) {
        return { blob: new Blob([m.wav], { type: "audio/wav" }), seconds: m.seconds, seed: m.seed, ms: m.ms };
      });
    },
  };

  self.TTSDevice = TTSDevice;
})();
