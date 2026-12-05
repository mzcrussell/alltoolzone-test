
let tts = null;
let busy = false;
let backend = "wasm";
let gpuFailed = false;

function status(message) {
  self.postMessage({
    type: "status",
    message
  });
}

self.onunhandledrejection = (event) => {
  event.preventDefault();
  console.error("Kokoro runtime:", event.reason);
};

async function loadEngine(forceCPU = false) {
  const { KokoroTTS } = await import(
    "https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/dist/kokoro.web.js"
  );

  const model =
    "onnx-community/Kokoro-82M-v1.0-ONNX";

  if (!forceCPU && !gpuFailed && self.navigator.gpu) {
    try {
      status("Checking WebGPU compatibility...");

      const adapter =
        await self.navigator.gpu.requestAdapter();

      if (!adapter) {
        throw new Error("GPU adapter unavailable");
      }

      status("Loading Kokoro WebGPU Engine...");

      tts = await KokoroTTS.from_pretrained(model, {
        dtype: "q8",
        device: "webgpu"
      });

      backend = "webgpu";
      return;

    } catch (error) {
      gpuFailed = true;
      tts = null;
      console.warn("GPU loading failed:", error);
      status("GPU unavailable. Switching to WASM...");
    }
  }

  status("Loading Kokoro WASM Engine...");

  tts = await KokoroTTS.from_pretrained(model, {
    dtype: "q8",
    device: "wasm"
  });

  backend = "wasm";
}

async function generateVoice(text, data) {
  status(
    "Generating AI voice (" +
    backend.toUpperCase() + ")..."
  );

  const start = performance.now();

  const speech = await tts.generate(text, {
    voice: data.voice,
    speed: Math.max(
      0.5,
      Math.min(2, Number(data.speed) || 1)
    )
  });

  const blob = speech.toBlob();

  if (!blob || blob.size <= 44) {
    throw new Error("Invalid audio generated.");
  }

  return {
    blob,
    processing: (performance.now() - start) / 1000
  };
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

    if (!tts) {
      await loadEngine();
    }

    let result;

    try {
      result = await generateVoice(text, data);

    } catch (error) {
      if (backend !== "webgpu") throw error;

      gpuFailed = true;

      console.warn("GPU generation failed:", error);

      status("GPU failed. Retrying with WASM...");

      try {
        await tts?.model?.dispose?.();
      } catch (cleanupError) {
        console.warn(cleanupError);
      }

      tts = null;

      await loadEngine(true);

      result = await generateVoice(text, data);
    }

    console.info("Kokoro backend:", backend);

    self.postMessage({
      type: "success",
      blob: result.blob,
      processing: result.processing,
      backend,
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
