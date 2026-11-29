---
title: Indic Tiny TTS
emoji: 🗣️
colorFrom: indigo
colorTo: blue
sdk: static
app_file: index.html
pinned: false
license: cc-by-4.0
short_description: Tiny CPU text-to-speech for 11 Indian languages + English
models:
  - sulabhkatiyar/indic-tiny-tts-hindi
  - sulabhkatiyar/indic-tiny-tts-bengali
  - sulabhkatiyar/indic-tiny-tts-tamil
  - sulabhkatiyar/indic-tiny-tts-telugu
  - sulabhkatiyar/indic-tiny-tts-marathi
  - sulabhkatiyar/indic-tiny-tts-gujarati
  - sulabhkatiyar/indic-tiny-tts-kannada
  - sulabhkatiyar/indic-tiny-tts-malayalam
  - sulabhkatiyar/indic-tiny-tts-punjabi
  - sulabhkatiyar/indic-tiny-tts-odia
  - sulabhkatiyar/indic-tiny-tts-assamese
  - sulabhkatiyar/indic-tiny-tts-english
custom_headers:
  cross-origin-embedder-policy: require-corp
  cross-origin-opener-policy: same-origin
  cross-origin-resource-policy: cross-origin
---

# Indic Tiny TTS

Try small text-to-speech models in your browser: Hindi, Bengali, Tamil, Telugu, Marathi, Gujarati, Kannada,
Malayalam, Punjabi, Odia, Assamese and English. Each language has its own model (about 22 M parameters, 24 kHz,
a female and a male voice):

- [Hindi](https://huggingface.co/sulabhkatiyar/indic-tiny-tts-hindi)
- [Bengali](https://huggingface.co/sulabhkatiyar/indic-tiny-tts-bengali)
- [Tamil](https://huggingface.co/sulabhkatiyar/indic-tiny-tts-tamil)
- [Telugu](https://huggingface.co/sulabhkatiyar/indic-tiny-tts-telugu)
- [Marathi](https://huggingface.co/sulabhkatiyar/indic-tiny-tts-marathi)
- [Gujarati](https://huggingface.co/sulabhkatiyar/indic-tiny-tts-gujarati)
- [Kannada](https://huggingface.co/sulabhkatiyar/indic-tiny-tts-kannada)
- [Malayalam](https://huggingface.co/sulabhkatiyar/indic-tiny-tts-malayalam)
- [Punjabi](https://huggingface.co/sulabhkatiyar/indic-tiny-tts-punjabi)
- [Odia](https://huggingface.co/sulabhkatiyar/indic-tiny-tts-odia)
- [Assamese](https://huggingface.co/sulabhkatiyar/indic-tiny-tts-assamese)
- [English](https://huggingface.co/sulabhkatiyar/indic-tiny-tts-english)

Up to 1000 characters per request; speed 0.5-2.0. The first request may be slow while the model loads.

Feedback would be used to improve the models.

License: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

## Third-party software

The page runs the models in the browser with these programs, used unchanged:

- **ONNX Runtime Web 1.31.1** (`static/ort/`), MIT License:

  > Copyright (c) Microsoft Corporation
  >
  > Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
  > documentation files (the "Software"), to deal in the Software without restriction, including without limitation
  > the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and
  > to permit persons to whom the Software is furnished to do so, subject to the following conditions:
  >
  > The above copyright notice and this permission notice shall be included in all copies or substantial portions
  > of the Software.
  >
  > THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO
  > THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
  > AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF
  > CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS
  > IN THE SOFTWARE.

- **Pyodide 0.25.1** (`static/pyodide/`), Mozilla Public License 2.0
  ([licence text](https://www.mozilla.org/en-US/MPL/2.0/), source code at
  [github.com/pyodide/pyodide](https://github.com/pyodide/pyodide/tree/0.25.1)). It includes CPython 3.11 and its
  standard library under the [Python Software Foundation License](https://docs.python.org/3.11/license.html), and
  other open-source libraries under their own licences, as listed in the Pyodide source.
- **The text frontend** (`static/fe_bundle.zip`): the released `indic_tiny_tts` 0.3.0 text frontend from the model
  repositories (MIT), with the notices of the parts it includes inside the archive.
