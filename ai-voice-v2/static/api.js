/* indic-tiny-tts API client */
(function () {
  "use strict";

  class ApiError extends Error {
    constructor(status, body, headers) {
      body = body || {};
      super(body.message || "Something went wrong. Please try again.");
      this.status = status;
      this.code = body.error || "failed";
      this.estWait = body.est_wait_s;
      const ra = body.retry_after_s != null ? body.retry_after_s : headers && Number(headers.get("Retry-After"));
      this.retryAfter = Number.isFinite(ra) && ra > 0 ? ra : null;
    }
  }

  const cfg = window.TTS_CONFIG || {};
  const BASE = typeof cfg.apiBase === "string" ? cfg.apiBase.replace(/\/+$/, "") : "";

  let token = null;
  let tokenExp = 0;
  let configCache = null;
  let statusCache = null;
  let statusAt = 0;

  async function asError(res) {
    let body = null;
    try { body = await res.json(); } catch (e) { body = null; }
    if (!body || typeof body !== "object" || !body.error) {
      body = UNAVAILABLE;
    }
    return new ApiError(res.status, body, res.headers);
  }

  const UNAVAILABLE = { error: "unavailable", message: "The Space is starting up or unreachable. Please try again in a minute." };
  const FAILED = { error: "failed", message: "Synthesis failed. Please try again." };
  const EMPTY = { error: "empty", message: "Nothing readable in this text for the selected language." };

  /* seconds of audio in a 16-bit PCM WAV; null if it is not one */
  async function wavSeconds(blob) {
    if (!blob || blob.size < 44) return null;
    const dv = new DataView(await blob.slice(0, Math.min(blob.size, 4096)).arrayBuffer());
    const tag = function (o) { return String.fromCharCode(dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2), dv.getUint8(o + 3)); };
    if (tag(0) !== "RIFF" || tag(8) !== "WAVE") return null;
    let off = 12, rate = 0, align = 0;
    while (off + 8 <= dv.byteLength) {
      const id = tag(off), len = dv.getUint32(off + 4, true);
      if (id === "fmt " && off + 22 <= dv.byteLength) { rate = dv.getUint32(off + 12, true); align = dv.getUint16(off + 20, true); }
      if (id === "data") return rate && align ? Math.min(len, blob.size - off - 8) / align / rate : null;
      off += 8 + len + (len & 1);
    }
    return null;
  }

  async function send(url, opts) {
    try {
      return await fetch(url, opts);
    } catch (e) {
      if (e && e.name === "AbortError") throw e;
      throw new ApiError(0, UNAVAILABLE, null);
    }
  }

  async function getJSON(url, headers, signal) {
    const res = await send(url, { headers: headers || {}, credentials: "omit", cache: "no-store", signal: signal });
    if (!res.ok) throw await asError(res);
    return res.json();
  }

  async function session(force, signal) {
    const now = Date.now();
    if (!force && token && tokenExp - now > 5 * 60 * 1000) return token;
    const headers = token && tokenExp > now ? { "X-UI-Session": token } : {};
    const body = await getJSON(BASE + "/ui/session", headers, signal);
    token = body.token;
    tokenExp = now + body.expires_in * 1000;
    return token;
  }

  // the server counts client_deadline_ms from when the request arrives: leave room for the trip there
  const DEADLINE_MARGIN_MS = 250;

  async function post(url, payload, signal, retried, until) {
    const tok = await session(false, signal);
    const body = until ? Object.assign({}, payload, { client_deadline_ms: Math.max(100, Math.round(until - Date.now()) - DEADLINE_MARGIN_MS) })
      : payload;
    const res = await send(url, {
      method: "POST", credentials: "omit", cache: "no-store", signal: signal,
      headers: { "Content-Type": "application/json", "X-UI-Session": tok },
      body: JSON.stringify(body),
    });
    if (res.status === 401 && !retried) {
      token = null;
      await session(true, signal);
      return post(url, payload, signal, true, until);
    }
    if (!res.ok) throw await asError(res);
    return res;
  }

  const TTSApi = {
    ApiError: ApiError,
    wavSeconds: wavSeconds,
    async config() {
      if (!configCache) configCache = await getJSON(BASE + "/ui/config");
      return configCache;
    },
    async status() {
      if (statusCache && Date.now() - statusAt < 10000) return statusCache;
      statusCache = await getJSON(BASE + "/ui/status");
      statusAt = Date.now();
      return statusCache;
    },
    /* -> { offload: true, requestId } when the browser should make the audio, else the audio.
       onHeaders() runs as soon as the reply starts: with offload_ok the server answers the moment it takes the
       job, and the audio follows when it is ready. `until` (ms epoch): send client_deadline_ms = the time left. */
    async tts(req, signal, onHeaders, until) {
      const t0 = Date.now();
      const res = await post(BASE + "/ui/tts", req, signal, false, until);
      if (onHeaders) onHeaders();
      const h = res.headers;
      if ((h.get("Content-Type") || "").indexOf("application/json") === 0) {
        const j = await res.json();
        if (j && j.offload === true && typeof j.request_id === "string") return { offload: true, requestId: j.request_id };
        throw new ApiError(500, null, null);
      }
      let blob;
      try { blob = await res.blob(); } catch (e) {
        if (e && e.name === "AbortError") throw e;
        throw new ApiError(0, UNAVAILABLE, null);
      }
      const seconds = await wavSeconds(blob);
      if (seconds === null) throw new ApiError(500, FAILED, null);
      if (seconds === 0) throw new ApiError(422, EMPTY, null);
      const lat = Number(h.get("X-Latency-Ms"));
      return {
        blob: blob,
        requestId: h.get("X-Request-Id"),
        latencyMs: Number.isFinite(lat) && h.get("X-Latency-Ms") !== null ? lat : Date.now() - t0,
        seed: Number(h.get("X-Seed")),
        audioSeconds: seconds,
      };
    },
    async feedback(fb) {
      const res = await post(BASE + "/ui/feedback", fb, undefined, false);
      return res.json();
    },
  };

  window.TTSApi = TTSApi;
})();
