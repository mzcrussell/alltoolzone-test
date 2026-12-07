# AllToolZone Background Remover V5.3 — Smart Performance & Final Edge Optimization (Beta)

This folder is an **isolated copy of V5.2**. V5.1 and V5.2 were not modified.

## Changes
- Stable WASM CPU remains the recommended default, consistent with user timings.
- Experimental WebGPU option and automatic CPU fallback are retained, without implying GPU is faster.
- Added a **Green edge cleanup** preset (edge trim 42%, correction 88%, softness 12%). This is a user-controlled setting, not a trained matting model.
- Retained Fine hair/fur, Clean product edges, Original mask, and manual adjustment controls.
- Model caching, cancellation, worker timeout, and PNG export remain intact.
- No server or paid API required; model and runtime dependencies are downloaded in the browser.

## QA / limitations
- Green edge cleanup may help green spill, but can also harm genuine green hair/clothing. Always compare with Original mask.
- Version has not been verified in a real browser yet.
- CPU/GPU performance remains device specific and measured by displayed elapsed time.
- Commercial model and redistribution licensing remain under review before public production deployment.
- **No automatic image classification** is claimed or included. General BiRefNet Lite remains default.

## Quick test
1. Use same curly hair portrait in CPU mode. Compare Auto enhance vs Fine hair/fur vs Green edge cleanup.
2. Run one car image in CPU mode and test Clean product edges.
3. Verify Cancel AI and original transparent PNG download.
