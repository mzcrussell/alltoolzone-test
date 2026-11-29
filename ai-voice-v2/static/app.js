/* indic-tiny-tts page */
(function () {
  "use strict";

  const $ = function (id) { return document.getElementById(id); };
  const cp = function () { return String.fromCodePoint.apply(null, arguments); };
  const api = window.TTSApi;
  const dev = window.TTSDevice || null;
  const conf = window.TTS_CONFIG || {};
  // how long the page waits for the server to take a job before the browser makes the audio: 1.5 s on
  // desktop, 2.5 s on phones and tablets (slower networks); the first visit loads the model meanwhile
  const PHONE = !!(dev && typeof dev.isMobile === "function" && dev.isMobile(navigator));
  const DEADLINE_MS = Number.isFinite(conf.deadlineMs) && conf.deadlineMs >= 500 && conf.deadlineMs <= 20000
    ? conf.deadlineMs : (PHONE ? 2500 : 1500);
  const AUDIO_MAX_MS = 150000;  // after the server took the job: wait at most this long for the audio
  const DIAG = new URLSearchParams(location.search).get("diag") === "1";

  const ELL = cp(0x2026);
  const DOT = " " + cp(0xB7) + " ";
  const TIMES = cp(0xD7);
  const SENT_END = new RegExp("[.!?" + cp(0x0964, 0x0965) + "]+(\\s|$)", "g");

  const NATIVE = {
    hi: { g: cp(0x0905), n: cp(0x0939, 0x093F, 0x0928, 0x094D, 0x0926, 0x0940) },
    en: { g: "A", n: "English" },
    bn: { g: cp(0x0985), n: cp(0x09AC, 0x09BE, 0x0982, 0x09B2, 0x09BE) },
    as: { g: cp(0x09F0), n: cp(0x0985, 0x09B8, 0x09AE, 0x09C0, 0x09AF, 0x09BC, 0x09BE) },
    mr: { g: cp(0x092E), n: cp(0x092E, 0x0930, 0x093E, 0x0920, 0x0940) },
    gu: { g: cp(0x0A85), n: cp(0x0A97, 0x0AC1, 0x0A9C, 0x0AB0, 0x0ABE, 0x0AA4, 0x0AC0) },
    pa: { g: cp(0x0A05), n: cp(0x0A2A, 0x0A70, 0x0A1C, 0x0A3E, 0x0A2C, 0x0A40) },
    or: { g: cp(0x0B05), n: cp(0x0B13, 0x0B21, 0x0B3C, 0x0B3F, 0x0B06) },
    ta: { g: cp(0x0B85), n: cp(0x0BA4, 0x0BAE, 0x0BBF, 0x0BB4, 0x0BCD) },
    te: { g: cp(0x0C05), n: cp(0x0C24, 0x0C46, 0x0C32, 0x0C41, 0x0C17, 0x0C41) },
    kn: { g: cp(0x0C85), n: cp(0x0C95, 0x0CA8, 0x0CCD, 0x0CA8, 0x0CA1) },
    ml: { g: cp(0x0D05), n: cp(0x0D2E, 0x0D32, 0x0D2F, 0x0D3E, 0x0D33, 0x0D02) },
  };
  const ORDER = ["hi", "en", "bn", "as", "mr", "gu", "pa", "or", "ta", "te", "kn", "ml"];
  const VOICE_LABEL = { female: "Female", male: "Male" };
  const RECENT_MAX = 5;

  const st = {
    cfg: null, langs: [], lang: "hi", voice: "female", working: false, ctrl: null, cur: null, recent: [],
    peaks: null, status: null, fbThumb: null, startedAt: 0, tick: null,
  };
  const audio = $("audio");

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function svgIcon(kind) {
    const ns = "http://www.w3.org/2000/svg";
    const s = document.createElementNS(ns, "svg");
    s.setAttribute("viewBox", "0 0 24 24");
    s.setAttribute("aria-hidden", "true");
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", kind === "play" ? "M8 5.5v13l10.5-6.5z" : "M12 4v11M7 10.5l5 5 5-5M5 19.5h14");
    s.appendChild(p);
    return s;
  }
  function fmtTime(s) {
    s = Math.max(0, Math.floor(s || 0));
    return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  }
  function langInfo(code) {
    const l = st.langs.find(function (x) { return x.code === code; }) || { code: code, name: code };
    return { code: code, name: l.name, repo: l.repo, g: (NATIVE[code] || {}).g || code, n: (NATIVE[code] || {}).n || l.name };
  }

  function showBanner(msg) {
    $("banner-text").textContent = msg;
    $("banner").hidden = false;
  }
  function hideBanner() { $("banner").hidden = true; }
  $("banner-close").addEventListener("click", hideBanner);

  function setPill(level, text) {
    $("status").setAttribute("data-level", level);
    $("status-text").textContent = text;
  }
  function renderPill() {
    const s = st.status;
    if (dev && dev.ready(st.lang)) setPill("idle", "Ready");  // the browser can make it now
    else if (!s || !s.ready) setPill("starting", "Starting" + ELL);
    else if (s.level === "idle") setPill("idle", "Ready");
    else if (s.level === "busy") setPill("busy", "Busy, ~" + Math.max(1, s.est_wait_s) + " s");
    else setPill("full", "Very busy");
  }
  async function refreshStatus() {
    try {
      st.status = await api.status();
    } catch (e) {
      st.status = null;
    }
    renderPill();
  }

  function renderLoad(d) {
    const bar = $("load-bar");
    const on = d.phase === "loading" && d.total > 0 && d.done < d.total;
    bar.hidden = !on;
    if (on) {
      const pct = Math.round(100 * d.done / d.total);
      $("load-fill").style.width = pct + "%";
      bar.setAttribute("aria-valuenow", String(pct));
      bar.title = "Loading the voice models " + pct + "%";
    }
  }
  if (dev) dev.onChange(function (d) { renderLoad(d); renderPill(); });
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible") refreshStatus();
  });

  function renderLangs() {
    const box = $("langs");
    box.textContent = "";
    st.langs.forEach(function (l) {
      const info = langInfo(l.code);
      const b = el("button", "tile");
      b.type = "button";
      b.setAttribute("aria-pressed", String(l.code === st.lang));
      b.setAttribute("aria-label", l.name);
      b.title = l.name;
      b.dataset.code = l.code;
      const g = el("span", "glyph", info.g);
      const n = el("span", "native", info.n);
      g.lang = n.lang = l.code;
      b.append(g, n);
      b.addEventListener("click", function () { selectLang(l.code, true); });
      box.appendChild(b);
    });
    $("lang-count").textContent = String(st.langs.length);
  }

  function renderVoices() {
    const box = $("voices");
    box.textContent = "";
    (st.cfg.voices || ["female", "male"]).forEach(function (v) {
      const wrap = el("div", "voice-wrap");
      const b = el("button", "voice");
      b.type = "button";
      b.setAttribute("aria-pressed", String(v === st.voice));
      b.dataset.voice = v;
      const av = el("span", "avatar", VOICE_LABEL[v].charAt(0));
      const name = el("span", "vname", VOICE_LABEL[v]);
      name.appendChild(el("span", "vsub", langInfo(st.lang).name));
      b.append(av, name);
      b.addEventListener("click", function () { selectVoice(v); });
      const p = el("button", "preview");
      p.type = "button";
      p.setAttribute("aria-label", "Preview " + VOICE_LABEL[v] + " voice");
      p.title = "Preview";
      p.appendChild(svgIcon("play"));
      p.addEventListener("click", function () { previewVoice(v); });
      wrap.append(b, p);
      box.appendChild(wrap);
    });
  }

  function examplesFor(code) { return (st.cfg.examples && st.cfg.examples[code]) || []; }

  function renderExamples() {
    const box = $("examples");
    box.textContent = "";
    examplesFor(st.lang).slice(0, 5).forEach(function (ex) {
      const words = ex.text.split(/\s+/);
      const label = words.slice(0, 4).join(" ") + (words.length > 4 ? ELL : "");
      const c = el("button", "chip", label);
      c.type = "button";
      c.lang = st.lang;
      if (ex.translation) c.title = ex.translation;
      c.addEventListener("click", function () {
        $("text").value = ex.text;
        updateCounter();
        $("text").focus();
      });
      box.appendChild(c);
    });
  }

  function updateSelLabel() {
    $("sel-label").textContent = langInfo(st.lang).n + DOT + VOICE_LABEL[st.voice];
    $("sel-label").lang = st.lang;
  }

  function selectLang(code, fillExample) {
    const prevExamples = examplesFor(st.lang).map(function (e) { return e.text; });
    st.lang = code;
    document.querySelectorAll(".tile").forEach(function (t) {
      t.setAttribute("aria-pressed", String(t.dataset.code === code));
    });
    $("text").lang = code;
    const cur = $("text").value.trim();
    if (fillExample && (!cur || prevExamples.indexOf(cur) >= 0)) {
      const ex = examplesFor(code)[0];
      $("text").value = ex ? ex.text : "";
    }
    renderVoices();
    renderExamples();
    updateSelLabel();
    updateCounter();
    if (dev) dev.select(code);
    renderPill();
  }

  function selectVoice(v) {
    st.voice = v;
    document.querySelectorAll(".voice").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.dataset.voice === v));
    });
    updateSelLabel();
  }

  function previewVoice(v) {
    selectVoice(v);
    const exs = examplesFor(st.lang);
    const ex = exs.find(function (e) { return e.voice === v; }) || exs[0];
    if (ex) speak({ text: ex.text });
  }

  function updateCounter() {
    const t = $("text").value;
    const n = Array.from(t).length;
    const max = (st.cfg && st.cfg.max_chars) || 1000;
    const trimmed = t.trim();
    const sents = trimmed ? Math.max(1, (trimmed.match(SENT_END) || []).length) : 0;
    const c = $("counter");
    c.textContent = n + " / " + max + " characters" + DOT + sents + (sents === 1 ? " sentence" : " sentences");
    c.classList.toggle("over", n > max);
  }
  $("text").addEventListener("input", updateCounter);
  $("clear").addEventListener("click", function () {
    $("text").value = "";
    updateCounter();
    $("text").focus();
  });

  function speedValue() { return Number($("speed").value); }
  function updateSpeed() { $("speed-out").textContent = speedValue().toFixed(2) + TIMES; }
  $("speed").addEventListener("input", updateSpeed);

  function setWorking(on, msg) {
    st.working = on;
    $("speak").disabled = on;
    $("stop").hidden = !on;
    const busy = $("busy");
    busy.textContent = "";
    clearInterval(st.tick);
    if (on) {
      st.startedAt = Date.now();
      st.busyMsg = msg;
      st.busyLabel = el("span", null, msg);
      busy.append(el("span", "spinner"), st.busyLabel);
      st.tick = setInterval(paintBusy, 1000);
    }
  }
  function paintBusy() {
    if (!st.busyLabel) return;
    const s = Math.round((Date.now() - st.startedAt) / 1000);
    st.busyLabel.textContent = st.busyMsg + (s ? " " + s + " s" : "");
  }
  function busyText(msg) {
    st.busyMsg = msg;
    paintBusy();
  }

  function stopped() {
    const e = new Error("stopped");
    e.name = "AbortError";
    return e;
  }

  function serverItem(req, r) {
    return { url: URL.createObjectURL(r.blob), blob: r.blob, text: req.text, lang: req.lang, voice: req.voice,
      speed: req.speed, seed: r.seed, requestId: r.requestId, latencyMs: r.latencyMs, audioSeconds: r.audioSeconds,
      device: false };
  }

  /* the browser should take over: the server is unreachable, slow, busy or refused the page */
  function useDevice(e) {
    if (!(e instanceof api.ApiError)) return false;
    return e.status === 0 || e.status === 403 || e.status === 408 || e.status === 429 || e.status >= 500;
  }

  /* the browser makes the audio; if it cannot, the server is asked once (and from then on only the server) */
  async function runOnDevice(req, requestId, signal) {
    busyText("Generating in your browser" + ELL);
    try {
      const out = await dev.speak(req, signal, function (i, n) {
        busyText("Generating in your browser" + ELL + " " + i + "/" + n);
      });
      if (!out.seconds) throw new api.ApiError(422, { error: "empty",
        message: "Nothing readable in this text for the selected language." }, null);
      return { url: URL.createObjectURL(out.blob), blob: out.blob, text: req.text, lang: req.lang, voice: req.voice,
        speed: req.speed, seed: out.seed, requestId: requestId, latencyMs: out.ms, audioSeconds: out.seconds,
        device: true, threads: dev.state.threads, isolated: dev.state.isolated };
    } catch (e) {
      if (signal.aborted || (e && e.code === "aborted")) throw stopped();
      if (e instanceof api.ApiError) throw e;
      if (e && e.code === "invalid") throw new api.ApiError(422, { error: "invalid", message: e.message }, null);
      if (!(e && e.code === "not_ready")) dev.fail();  // not_ready: the language changed meanwhile; stays on
      renderPill();
      busyText("Generating" + ELL);
      const retry = Object.assign({}, req);
      if (requestId) retry.retry_of = requestId;
      return serverItem(req, await api.tts(retry, signal));
    }
  }

  /* server first with a deadline; on offload, a slow or busy server, or no answer, the browser makes it */
  async function serverOrDevice(req, signal) {
    const ctl = new AbortController();
    const relay = function () { ctl.abort(); };
    signal.addEventListener("abort", relay, { once: true });
    let started = false, late = false, cap = null;
    const until = Date.now() + DEADLINE_MS;
    const timer = setTimeout(function () { if (!started) { late = true; ctl.abort(); } }, DEADLINE_MS);
    let r;
    try {
      // client_deadline_ms = what is left of T when the request leaves
      r = await api.tts(Object.assign({}, req, { offload_ok: true }), ctl.signal,
        function () {
          started = true;
          clearTimeout(timer);
          cap = setTimeout(function () { late = true; ctl.abort(); }, AUDIO_MAX_MS);
        }, until);
    } catch (e) {
      if (signal.aborted) throw stopped();
      if (!late && !useDevice(e)) throw e;
      return runOnDevice(req, null, signal);
    } finally {
      clearTimeout(timer);
      clearTimeout(cap);
      signal.removeEventListener("abort", relay);
    }
    if (r.offload) return runOnDevice(req, r.requestId, signal);
    return serverItem(req, r);
  }

  async function speak(opts) {
    opts = opts || {};
    if (st.working) return;
    const text = (opts.text != null ? opts.text : $("text").value).trim();
    const max = (st.cfg && st.cfg.max_chars) || 1000;
    if (!text) { showBanner("Type some text first, or pick an example."); return; }
    if (Array.from(text).length > max) { showBanner("The text is too long: at most " + max + " characters."); return; }
    hideBanner();
    const req = { text: text, lang: st.lang, voice: st.voice, speed: speedValue() };
    const seedField = $("seed").value.trim();
    if (opts.seed != null) req.seed = opts.seed;
    else if (seedField !== "" && /^\d+$/.test(seedField)) req.seed = Math.min(Number(seedField), st.cfg.seed_max);
    setWorking(true, "Generating" + ELL);
    showPending(req);
    st.ctrl = new AbortController();
    const signal = st.ctrl.signal;
    try {
      if (dev) {  // right after a Stop the browser may still be finishing the old run (a second Stop ends the wait)
        await Promise.race([dev.settled(8000), new Promise(function (r) { signal.addEventListener("abort", r, { once: true }); })]);
      }
      if (signal.aborted) throw stopped();
      const onDevice = !!(dev && dev.ready(req.lang));
      if (!onDevice && st.status && st.status.level !== "idle") busyText("Waiting for a free slot" + ELL);
      const item = onDevice ? await serverOrDevice(req, signal) : serverItem(req, await api.tts(req, signal));
      if (signal.aborted) throw stopped();
      addRecent(item);
      await showResult(item, true);
      refreshStatus();
    } catch (e) {
      restoreResult();
      if ((e && e.name === "AbortError") || signal.aborted) return;
      if (e instanceof window.TTSApi.ApiError) {
        let msg = e.message;
        if (e.code === "busy" && e.estWait) msg += " (about " + e.estWait + " s)";
        showBanner(msg);
      } else {
        showBanner("Cannot reach the server. It may be starting up; please try again in a minute.");
      }
      refreshStatus();
    } finally {
      setWorking(false);
      st.ctrl = null;
    }
  }

  $("speak").addEventListener("click", function () { speak(); });
  $("stop").addEventListener("click", function () { if (st.ctrl) st.ctrl.abort(); });
  document.addEventListener("keydown", function (ev) {
    if ((ev.ctrlKey || ev.metaKey) && ev.key === "Enter") { ev.preventDefault(); speak(); }
    else if (ev.key === "Escape" && st.ctrl) st.ctrl.abort();
  });
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  (function () {
    const h = $("kbd-hint");
    h.append(el("kbd", null, isMac ? cp(0x2318) : "Ctrl"), " + ", el("kbd", null, "Enter"), " to speak");
  })();

  function setHeader(item, stateText, stateKey) {
    const info = langInfo(item.lang);
    $("result-badge").textContent = info.g;
    $("result-badge").lang = item.lang;
    const h = $("result-h");
    h.textContent = VOICE_LABEL[item.voice] + DOT;
    const ns = el("span", null, info.n);
    ns.lang = item.lang;
    h.appendChild(ns);
    $("result-sub").textContent = info.name + (item.audioSeconds ? DOT + fmtTime(item.audioSeconds) : "");
    $("result-state").textContent = stateText || "";
    $("result-state").setAttribute("data-s", stateKey || "");
    $("result-text").textContent = item.text;
    $("result-text").lang = item.lang;
  }

  function showPending(req) {
    $("result").hidden = false;
    $("result").setAttribute("data-working", "1");
    setHeader({ lang: req.lang, voice: req.voice, text: req.text }, "Generating" + ELL, "working");
    st.peaks = null;
    st.skeleton = skeletonPeaks(req.text);
    ["play", "replay", "newtake"].forEach(function (id) { $(id).disabled = true; });
    $("download").setAttribute("aria-disabled", "true");
    $("time").textContent = "0:00 / 0:00";
    $("meta").textContent = "";
    $("feedback").hidden = true;
    drawWave();
  }

  function restoreResult() {
    $("result").removeAttribute("data-working");
    st.skeleton = null;
    if (st.cur) showResult(st.cur, false);
    else $("result").hidden = true;
  }

  function parseWavPeaks(buf, bars) {
    const dv = new DataView(buf);
    let off = 12;
    let dataOff = -1;
    let dataLen = 0;
    while (off + 8 <= dv.byteLength) {
      const id = String.fromCharCode(dv.getUint8(off), dv.getUint8(off + 1), dv.getUint8(off + 2), dv.getUint8(off + 3));
      const len = dv.getUint32(off + 4, true);
      if (id === "data") { dataOff = off + 8; dataLen = Math.min(len, dv.byteLength - dataOff); break; }
      off += 8 + len + (len & 1);
    }
    if (dataOff < 0) return null;
    const n = Math.floor(dataLen / 2);
    const out = new Float32Array(bars);
    const per = Math.max(1, Math.floor(n / bars));
    for (let b = 0; b < bars; b++) {
      let peak = 0;
      const s0 = b * per;
      for (let i = s0; i < Math.min(n, s0 + per); i += 4) {
        const v = Math.abs(dv.getInt16(dataOff + i * 2, true));
        if (v > peak) peak = v;
      }
      out[b] = peak / 32768;
    }
    let mx = 0;
    out.forEach(function (v) { if (v > mx) mx = v; });
    if (mx > 0) for (let i = 0; i < bars; i++) out[i] = Math.pow(out[i] / mx, 0.8);
    return out;
  }

  function skeletonPeaks(text) {
    const n = 180;
    const out = new Float32Array(n);
    let h = 7;
    for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) >>> 0;
    for (let i = 0; i < n; i++) { h = (h * 1103515245 + 12345) >>> 0; out[i] = 0.15 + (h % 1000) / 1000 * 0.5; }
    return out;
  }

  const BAR_W = 3;
  const BAR_GAP = 2;
  function barsForWidth() {
    return Math.max(40, Math.floor(($("wave").clientWidth || 600) / (BAR_W + BAR_GAP)));
  }

  function drawWave() {
    const cv = $("wave");
    if (!cv || $("result").hidden) return;
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth;
    const h = cv.clientHeight;
    if (!w || !h) return;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    const ctx = cv.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const cs = getComputedStyle(document.documentElement);
    const cPlayed = cs.getPropertyValue("--accent").trim();
    const cRest = cs.getPropertyValue("--wave-rest").trim();
    const peaks = st.peaks || st.skeleton;
    if (!peaks) return;
    const nb = Math.floor(w / (BAR_W + BAR_GAP));
    const dur = st.cur && !st.skeleton ? st.cur.audioSeconds : 0;
    const frac = dur ? Math.min(1, (audio.currentTime || 0) / dur) : 0;
    const mid = h / 2;
    for (let i = 0; i < nb; i++) {
      const v = peaks[Math.floor(i * peaks.length / nb)] || 0;
      const bh = Math.max(2, v * (h - 6));
      const x = i * (BAR_W + BAR_GAP);
      ctx.fillStyle = st.skeleton ? cRest : (i / nb < frac ? cPlayed : cRest);
      if (st.skeleton) ctx.globalAlpha = 0.55;
      roundRect(ctx, x, mid - bh / 2, BAR_W, bh, 1.5);
      ctx.globalAlpha = 1;
    }
    if (frac > 0 && !st.skeleton) {
      ctx.fillStyle = cPlayed;
      ctx.fillRect(Math.round(frac * w) - 1, 0, 2, h);
    }
  }
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h);
    ctx.fill();
  }

  async function showResult(item, autoplay) {
    if (st.cur && st.cur !== item && !st.recent.includes(st.cur)) URL.revokeObjectURL(st.cur.url);
    st.cur = item;
    st.skeleton = null;
    $("result").hidden = false;
    $("result").removeAttribute("data-working");
    setHeader(item, "", "");
    const buf = await item.blob.arrayBuffer();
    st.peaks = parseWavPeaks(buf, Math.max(200, barsForWidth()));
    audio.src = item.url;
    const dl = $("download");
    dl.href = item.url;
    dl.download = "indic-tiny-tts_" + item.lang + "_" + item.voice + "_" + item.seed + ".wav";
    dl.removeAttribute("aria-disabled");
    ["play", "replay", "newtake"].forEach(function (id) { $(id).disabled = false; });
    const meta = $("meta");
    meta.textContent = "";
    const parts = [[(item.latencyMs / 1000).toFixed(1) + " s", "to generate"],
      [item.audioSeconds.toFixed(1) + " s", "audio"]];
    if (!item.device) parts.push([String(item.seed), "seed", true]);  // a seed from the browser does not carry over
    parts.push([item.speed.toFixed(2) + TIMES, "speed"]);
    parts.forEach(function (m) {
      const span = el("span");
      if (m[2]) span.append(m[1] ? m[1] + " " : "", el("b", null, m[0]));
      else span.append(el("b", null, m[0]), " " + m[1]);
      meta.appendChild(span);
    });
    meta.appendChild(el("span", "where", item.device ? "ran in your browser" : "ran on server"));
    if (DIAG && item.device) {
      meta.appendChild(el("span", "diag", "threads " + item.threads + DOT + "isolated " + (item.isolated ? "yes" : "no")
        + DOT + "RTF " + (item.latencyMs / 1000 / Math.max(item.audioSeconds, 0.001)).toFixed(2)));
    }
    resetFeedback();
    $("feedback").hidden = !item.requestId;
    updateTime();
    drawWave();
    if (autoplay) audio.play().catch(function () {});
  }

  function updateTime() {
    const dur = st.cur ? st.cur.audioSeconds : 0;
    $("time").textContent = fmtTime(audio.currentTime) + " / " + fmtTime(dur);
  }

  let raf = 0;
  function loop() {
    updateTime();
    drawWave();
    if (!audio.paused) raf = requestAnimationFrame(loop);
  }
  audio.addEventListener("play", function () {
    $("play").setAttribute("data-playing", "1");
    $("play").setAttribute("aria-label", "Pause");
    $("result-state").textContent = "Playing";
    $("result-state").setAttribute("data-s", "playing");
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(loop);
  });
  function onStop() {
    $("play").removeAttribute("data-playing");
    $("play").setAttribute("aria-label", "Play");
    if (!st.working) { $("result-state").textContent = ""; $("result-state").setAttribute("data-s", ""); }
    updateTime();
    drawWave();
  }
  audio.addEventListener("pause", onStop);
  audio.addEventListener("ended", onStop);
  audio.addEventListener("seeked", function () { updateTime(); drawWave(); });

  $("play").addEventListener("click", function () {
    if (audio.paused) audio.play().catch(function () {}); else audio.pause();
  });
  $("replay").addEventListener("click", function () {
    audio.currentTime = 0;
    audio.play().catch(function () {});
  });
  $("newtake").addEventListener("click", function () {
    if (!st.cur) return;
    selectLang(st.cur.lang, false);
    selectVoice(st.cur.voice);
    speak({ text: st.cur.text, seed: Math.floor(Math.random() * ((st.cfg && st.cfg.seed_max) || 2147483647)) });
  });
  $("download").addEventListener("click", function (ev) {
    if ($("download").getAttribute("aria-disabled") === "true") ev.preventDefault();
  });
  $("wave").addEventListener("click", function (ev) {
    if (!st.cur || st.skeleton) return;
    const r = $("wave").getBoundingClientRect();
    audio.currentTime = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)) * st.cur.audioSeconds;
  });
  window.addEventListener("resize", drawWave);

  function resetFeedback() {
    st.fbThumb = null;
    $("feedback").hidden = false;
    $("fb-up").setAttribute("aria-pressed", "false");
    $("fb-down").setAttribute("aria-pressed", "false");
    $("fb-text").value = "";
    $("fb-send").disabled = true;
    document.querySelector(".fb-comment").hidden = false;
    $("fb-up").hidden = $("fb-down").hidden = false;
    $("fb-thanks").hidden = true;
  }
  function fbReady() { $("fb-send").disabled = !(st.fbThumb || $("fb-text").value.trim()); }
  function thumb(v) {
    st.fbThumb = st.fbThumb === v ? null : v;
    $("fb-up").setAttribute("aria-pressed", String(st.fbThumb === "up"));
    $("fb-down").setAttribute("aria-pressed", String(st.fbThumb === "down"));
    fbReady();
  }
  $("fb-up").addEventListener("click", function () { thumb("up"); });
  $("fb-down").addEventListener("click", function () { thumb("down"); });
  $("fb-text").addEventListener("input", fbReady);
  $("fb-text").addEventListener("keydown", function (ev) {
    if (ev.key === "Enter" && !$("fb-send").disabled) { ev.preventDefault(); sendFeedback(); }
  });
  async function sendFeedback() {
    if (!st.cur) return;
    $("fb-send").disabled = true;
    const body = { request_id: st.cur.requestId, thumb: st.fbThumb };
    const c = $("fb-text").value.trim();
    if (c) body.comment = c.slice(0, 500);
    try {
      const r = await api.feedback(body);
      $("fb-thanks").textContent = (r && r.message) || "Thanks for the feedback.";
      document.querySelector(".fb-comment").hidden = true;
      $("fb-up").hidden = $("fb-down").hidden = true;
      $("fb-thanks").hidden = false;
    } catch (e) {
      showBanner((e && e.message) || "Could not send the feedback. Please try again.");
      fbReady();
    }
  }
  $("fb-send").addEventListener("click", sendFeedback);

  function addRecent(item) {
    st.recent.unshift(item);
    while (st.recent.length > RECENT_MAX) {
      const old = st.recent.pop();
      if (old !== st.cur) URL.revokeObjectURL(old.url);
    }
    renderRecent();
  }
  function renderRecent() {
    const ul = $("recent-list");
    ul.textContent = "";
    st.recent.forEach(function (it) {
      const info = langInfo(it.lang);
      const li = el("li");
      const badge = el("span", "badge", info.g);
      badge.lang = it.lang;
      const body = el("div", "r-body");
      const t = el("div", "r-text", it.text);
      t.lang = it.lang;
      body.append(t, el("div", "r-sub", VOICE_LABEL[it.voice] + DOT + info.name + DOT + fmtTime(it.audioSeconds)));
      const play = el("button", "preview");
      play.type = "button";
      play.setAttribute("aria-label", "Play this take");
      play.appendChild(svgIcon("play"));
      play.addEventListener("click", function () { showResult(it, true); });
      const dl = el("a", "dl");
      dl.href = it.url;
      dl.download = "indic-tiny-tts_" + it.lang + "_" + it.voice + "_" + it.seed + ".wav";
      dl.setAttribute("aria-label", "Download WAV");
      dl.appendChild(svgIcon("download"));
      li.append(badge, body, play, dl);
      ul.appendChild(li);
    });
    $("recent").hidden = st.recent.length === 0;
  }

  function renderFooter() {
    if (st.cfg.notice) $("notice").textContent = st.cfg.notice;
    const box = $("model-links");
    box.textContent = "";
    st.langs.forEach(function (l) {
      if (!l.repo) return;
      const a = el("a", null, l.name);
      a.href = "https://huggingface.co/" + l.repo;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      box.appendChild(a);
    });
  }

  async function init() {
    updateSpeed();
    refreshStatus();
    try {
      st.cfg = await api.config();
    } catch (e) {
      showBanner("Cannot load the page settings. The Space may be starting up; please reload in a minute.");
      return;
    }
    const byCode = {};
    st.cfg.languages.forEach(function (l) { byCode[l.code] = l; });
    st.langs = ORDER.filter(function (c) { return byCode[c]; }).map(function (c) { return byCode[c]; })
      .concat(st.cfg.languages.filter(function (l) { return ORDER.indexOf(l.code) < 0; }));
    $("speed").min = st.cfg.speed[0];
    $("speed").max = st.cfg.speed[1];
    $("seed").max = st.cfg.seed_max;
    if (!byCode[st.lang]) st.lang = st.langs[0].code;
    renderLangs();
    renderFooter();
    selectLang(st.lang, true);
    if (dev) requestAnimationFrame(function () { setTimeout(function () { dev.start(st.lang); }, 0); });
  }
  init();
})();
