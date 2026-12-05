
let tts = null;
let busy = false;

self.onunhandledrejection = (event) => {
  event.preventDefault();

  self.postMessage({
    type: "error",
    message: event.reason?.message ||
      String(event.reason || "AI engine failed")
  });
};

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

    self.postMessage({
      type: "success",
      blob,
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
