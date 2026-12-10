# AllToolZone V9.0 RC1 — production preparation

2026-12-11

## Validation
28 tool HTML sources retrieved; classic inline scripts parsed without syntax errors. External scripts, module scripts, runtime behavior and mobile testing are not certified. All 28 test pages contain noindex.

## Proposed production paths (not deployed)
- https://alltoolzone.com/tools/qr-code-studio/
- https://alltoolzone.com/tools/qr-scanner/
- https://alltoolzone.com/tools/image-resizer/
- https://alltoolzone.com/tools/password-generator/
- https://alltoolzone.com/tools/word-counter/
- https://alltoolzone.com/tools/base64-converter/
- https://alltoolzone.com/tools/url-slug-generator/
- https://alltoolzone.com/tools/random-number-picker/
- https://alltoolzone.com/tools/text-case-converter/
- https://alltoolzone.com/tools/json-formatter/
- https://alltoolzone.com/tools/percentage-calculator/
- https://alltoolzone.com/tools/url-encoder-decoder/
- https://alltoolzone.com/tools/image-format-converter/
- https://alltoolzone.com/tools/age-calculator/
- https://alltoolzone.com/tools/gpa-calculator/
- https://alltoolzone.com/tools/vat-calculator/
- https://alltoolzone.com/tools/loan-emi-calculator/
- https://alltoolzone.com/tools/typing-speed-test/
- https://alltoolzone.com/tools/pdf-toolkit/
- https://alltoolzone.com/tools/resume-builder/
- https://alltoolzone.com/tools/social-media-resizer/
- https://alltoolzone.com/tools/invoice-generator/
- https://alltoolzone.com/tools/heic-to-jpg/
- https://alltoolzone.com/tools/barcode-generator/
- https://alltoolzone.com/tools/json-csv-converter/
- https://alltoolzone.com/tools/password-strength-checker/
- /tools/background-remover/ (license gate)
- /tools/text-to-speech/ (license gate)
- /about/, /contact/, /privacy/, /terms/, /licenses/

## Deployment gates
- Unify tool return links to production homepage; preserve existing hash routes and legacy paths after inventory.
- Obtain original approved logo file and generate favicon.
- Confirm exact third-party licenses and notices before enabling AI or monetization; review all other dependencies too.
- Review privacy retention and terms with owner.
- Verify canonical URLs, sitemap and robots only against approved production paths. Keep test noindex.
- Backup production commit and verify rollback; owner approval before any production write.
- Run combined desktop/mobile functional test including downloads, camera, and AI where permitted.

Support: support@alltoolzone.com (forwarding tested; outgoing From remains Gmail).
