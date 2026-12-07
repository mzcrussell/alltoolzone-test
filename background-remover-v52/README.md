# V5.2 Professional Edge & GPU Optimization (beta)

Based on the user's tested V5.1 release candidate. V5.1 was not overwritten.

## Changes
- Optional WebGPU trial for the existing BiRefNet Lite / MODNet models (not a new model).
- WebGPU initialization or inference failures fall back to the original WASM runtime.
- Stable WASM remains the default to preserve the previously tested image quality.
- Visible execution backend (WASM, WebGPU, WASM fallback) in the status area.
- Prior hair/fur edge worker and user-controlled refinement remain unchanged for quality protection.
- All images stay in the browser; model files and JS runtime are downloaded as before.

## Important
WebGPU compatibility, performance, and image quality have **not** been verified on real devices. GPU acceleration is experimental, not guaranteed. The GPU runtime dynamically loads `onnxruntime-web@1.20.1/webgpu`; it falls back to WASM if it cannot run. No automatic semantic image classifier is included. Model commercial rights require separate review before production deployment.

## Testing
Compare **Stable CPU** vs **Experimental GPU** on the same portrait, cat, dog, car, and product photos. Verify Cancel AI and PNG transparency. Observe backend in the status text, processing time, and edge quality. If GPU output differs visibly, use Stable CPU.
