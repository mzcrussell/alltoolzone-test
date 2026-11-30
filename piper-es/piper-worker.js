let tts = null;

function status(message) {
    self.postMessage({ type: "status", message });
}

function error(message) {
    self.postMessage({
        type: "error",
        message: String(message),
        ready: !!tts
    });
}

var Module = {
    locateFile(path) {
        return new URL(path, self.location.href).href;
    },

    setStatus(message) {
        if (message) status(message);
    },

    onAbort(reason) {
        tts = null;
        error(reason);
    },

    onRuntimeInitialized() {
        try {
            status("Initializing Spanish AI voice...");

            const config = {
                offlineTtsModelConfig: {
                    offlineTtsVitsModelConfig: {
                        model: "./es_ES-carlfm-x_low.onnx",
                        tokens: "./tokens.txt",
                        dataDir: "./espeak-ng-data",
                        lexicon: "",
                        noiseScale: 0.667,
                        noiseScaleW: 0.8,
                        lengthScale: 1.0
                    },
                    numThreads: 1,
                    debug: 0,
                    provider: "cpu"
                },
                ruleFsts: "",
                ruleFars: "",
                maxNumSentences: 1
            };

            tts = createOfflineTts(Module, config);

            if (!tts.handle || !tts.sampleRate) {
                tts = null;
                throw new Error("Model initialization failed");
            }

            self.postMessage({ type: "ready" });

        } catch (e) {
            error(e.message);
        }
    }
};

self.onmessage = function (event) {
    if (event.data.type !== "generate") return;

    try {
        if (!tts) {
            throw new Error("AI Engine is not ready");
        }

        const start = performance.now();

        const output = tts.generate({
            text: event.data.text,
            sid: 0,
            speed: event.data.speed
        });

        if (!output.samples.length) {
            throw new Error("No audio generated");
        }

        const samples = new Float32Array(output.samples);

        self.postMessage({
            type: "success",
            samples: samples,
            sampleRate: output.sampleRate,
            elapsed: (performance.now() - start) / 1000
        }, [samples.buffer]);

    } catch (e) {
        error(e.message);
    }
};

try {
    status("Loading Piper AI Engine...");

    importScripts("./sherpa-onnx-tts.js");
    importScripts("./sherpa-onnx-wasm-main-tts.js");

} catch (e) {
    error(e.message);
}
