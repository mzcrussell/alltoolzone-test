# V5.4 Precision Alpha & Edge Recovery (experimental beta)
Based on V5.3; all previous versions remain untouched.

## What actually changed
- Replaced the refinement worker algorithm, rather than just changing slider presets.
- Locally samples foreground/background colors around uncertain edges to refine alpha.
- Applies bounded edge-color unmixing and green-spill suppression only with local evidence.
- Distinct hair, green and product profiles now control **different worker algorithms**.
- Kept original mask recovery; Stable CPU remains the default.
- Cancel button remains available during edge processing, not only during AI inference.

## Limitations
- Fine background fully enclosed inside confidently opaque hair cannot be reconstructed reliably using the 512x512 model mask alone.
- More aggressive cleanup risks removing genuine thin strands or green subject pixels.
- Processing-time improvements are not guaranteed and may regress; it requires the same three-image quality comparison.
- Experimental GPU remains slower on the user's tested desktop.
- Commercial model license clearance is outstanding. Do not deploy publicly yet.

## Recommended short test
1. Curly hair portrait: Balanced -> Fine hair/fur -> Green spill removal. Compare edges at 100%.
2. Fluffy cat: Balanced -> Fine hair/fur.
3. Car: Balanced -> Clean product edges. Verify that the silhouette is complete.

Always keep V5.3 as the rollback.
