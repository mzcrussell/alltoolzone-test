let tts = null;
let busy = false;
let backend = "wasm";

function status(message) {
  self.postMessage({ type: "status", message });
}

self.onunhandledrejection = event => {
  event.preventDefault();
  self.postMessage({
    type: "error",
    message: event.reason?.message ||
      String(event.reason || "AI engine failed")
  });
};

async function loadEngine(forceCPU = false) {
  const { KokoroTTS } = await import(
    "https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/dist/kokoro.web.js"
  );

  if (!forceCPU && self.navigator.gpu) {
    try {
      const adapter = await self.navigator.gpu.requestAdapter();

      if (adapter) {
        status("Loading Kokoro WebGPU Engine...");

        tts = await KokoroTTS.from_pretrained(
          "onnx-community/Kokoro-82M-v1.0-ONNX",
          {
            dtype: "q8",
            device: "webgpu"
          }
        );

        backend = "webgpu";
        return;
      }
    } catch (error) {
      console.warn("WebGPU unavailable:", error);
      tts = null;
    }
  }

  status("Loading Kokoro WASM Engine...");

  tts = await KokoroTTS.from_pretrained(
    "onnx-community/Kokoro-82M-v1.0-ONNX",
    {
      dtype: "q8",
      device: "wasm"
    }
  );

  backend = "wasm";
}

self.onmessage = async ({ data }) => {
  if (data.type !== "generate" || busy) return;

  busy = true;
  const totalStart = performance.now();

  try {
    const text = String(data.text || "").trim();

    if (!text) {
      throw new Error("Please enter some text.");
    }

    if (!tts) await loadEngine();

    const options = {
      voice: data.voice,
      speed: Math.max(
        0.5,
        Math.min(2, Number(data.speed) || 1)
      )
    };

    const start = performance.now();
    let speech;

    try {
      status("Generating AI voice — " +
        backend.toUpperCase());

      speech = await tts.generate(text, options);

    } catch (error) {
      if (backend !== "webgpu") throw error;

      status("GPU failed. Switching to WASM...");
      tts = null;

      await loadEngine(true);

      status("Generating AI voice — WASM");
      speech = await tts.generate(text, options);
    }

    const blob = speech.toBlob();

    if (!blob || blob.size <= 44) {
      throw new Error("Invalid audio generated.");
    }

    self.postMessage({
      type: "success",
      blob,
      backend,
      processing:
        (performance.now() - start) / 1000,
      total:
        (performance.now() - totalStart) / 1000
    });

  } catch (error) {
    tts = null;

    self.postMessage({
      type: "error",
      message: error?.message || String(error)
    });

  } finally {
    busy = false;
  }
};