
let tts = null;
let busy = false;

self.onmessage = async ({ data }) => {
  if (busy) return;
  busy = true;

  const totalStart = performance.now();

  try {
    if (!tts) {
      self.postMessage({
        type: "status",
        message: "Loading Kokoro AI Engine..."
      });

      const { KokoroTTS } = await import(
        "https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/dist/kokoro.web.js"
      );

      tts = await KokoroTTS.from_pretrained(
        "onnx-community/Kokoro-82M-v1.0-ONNX",
        {
          dtype: "q8",
          device: "wasm"
        }
      );
    }

    self.postMessage({
      type: "status",
      message: "Generating AI voice..."
    });

    const start = performance.now();

    const speech = await tts.generate(data.text, {
      voice: data.voice,
      speed: 1
    });

    const blob = speech.toBlob();

    self.postMessage({
      type: "success",
      blob,
      processing: ((performance.now() - start) / 1000).toFixed(1),
      total: ((performance.now() - totalStart) / 1000).toFixed(1)
    });

  } catch (error) {
    self.postMessage({
      type: "error",
      message: error.message || String(error)
    });
  } finally {
    busy = false;
  }
};
