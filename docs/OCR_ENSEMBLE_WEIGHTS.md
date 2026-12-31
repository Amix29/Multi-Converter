# OCR ensemble model sources and redistribution

This inventory covers the 28 files in [the worker lock](../tools/ocr-runtime/native-ensemble/weights.json).
The [reviewed manifest](../tools/ocr-runtime/native-ensemble/legal/weights/manifest.json) pairs every filename with its length, SHA-256, source, transformation and applicable notices. The inventory covers 15 ONNX graphs, eight vocabulary files and five Tesseract data files. Native libraries, installers and application release approval have separate checks.

## Scope of the review

| Runtime files | Source and transformation | Terms to carry with the files |
| --- | --- | --- |
| `detector.onnx`, `small.onnx` | [PaddleOCR medium detector](https://huggingface.co/PaddlePaddle/PP-OCRv6_medium_det_onnx) and [small reader](https://huggingface.co/PaddlePaddle/PP-OCRv6_small_rec_onnx). Selected weights converted to FP16 storage. | Apache-2.0. Preserve the modification statement in each model. |
| `arabic.onnx`, `devanagari.onnx`, `korean.onnx`, `latin.onnx`, `th.onnx` | PaddlePaddle mobile readers for [Arabic](https://huggingface.co/PaddlePaddle/arabic_PP-OCRv5_mobile_rec_onnx), [Devanagari](https://huggingface.co/PaddlePaddle/devanagari_PP-OCRv5_mobile_rec_onnx), [Korean](https://huggingface.co/PaddlePaddle/korean_PP-OCRv5_mobile_rec_onnx), [Latin](https://huggingface.co/PaddlePaddle/latin_PP-OCRv5_mobile_rec_onnx) and [Thai](https://huggingface.co/PaddlePaddle/th_PP-OCRv5_mobile_rec_onnx). Same FP16 transformation. | Apache-2.0. Preserve each in-model notice. |
| `small.yml`, `arabic.yml`, `devanagari.yml`, `korean.yml`, `latin.yml`, `th.yml` | Unchanged `inference.yml` files from the same six Paddle reader revisions, including their character dictionaries. | Apache-2.0 |
| `base.onnx`, `world.onnx`, `rtl.onnx`, `route-enc.onnx`, `route-page.onnx`, `families.json` | [Pleias OCR](https://huggingface.co/PleIAs/Pleias-OCR/tree/62cdc1b3e666d80e03c27183315808670ab22a9c). Three converted readers, two unchanged routing models and the original `onnx/vocabs.json`. | Keep the [Pleias copyright and MIT permission notice](../tools/ocr-runtime/native-ensemble/legal/weights/PLEIAS-MIT.txt). |
| `pg.onnx`, `pg.json` | [PG-OCR](https://huggingface.co/loay/pg-ocr-multilingual-v1/tree/10ff90679fd8f1930a1ecc9373f881f8ca668e98). The publisher supplied the INT8 export and the accompanying vocabulary. Integer matrix products in the model are converted to floating-point products. | The card declares Apache-2.0. The supplied text differs from the standard wording. `LicenseRef-PG-OCR` identifies the [exact terms](../tools/ocr-runtime/native-ensemble/legal/weights/PG-OCR-LICENSE.txt), retained in full with the author's notice. |
| `waraqa.onnx` | [Waraqa](https://huggingface.co/ieasybooks-org/waraqa/tree/e4832897906b6de6fdbe4245653031ddc70ede33). Publisher's INT8 export with embedded alphabet. Integer matrix products converted to floating-point products. | Apache-2.0 and the [original NOTICE](../tools/ocr-runtime/native-ensemble/legal/weights/WARAQA-NOTICE.txt) covering Ketab, training and auxiliary model credits. |
| `best-Gujarati.traineddata`, `pan.traineddata` | The Gujarati script and Punjabi language models from [tessdata_best](https://github.com/tesseract-ocr/tessdata_best/tree/e12c65a915945e4c28e237a9b52bc4a8f39a0cec), unchanged. | Apache-2.0 |
| `fast-Gujarati.traineddata`, `fast-guj.traineddata`, `fast-pan.traineddata` | The Gujarati script and Gujarati and Punjabi language models from [tessdata_fast](https://github.com/tesseract-ocr/tessdata_fast/tree/87416418657359cb625c412a48b6e1d6d41c29bd), unchanged. | Apache-2.0 |
| `marks.onnx` | Multi-Converter's FP32 punctuation classifier. Trained locally on isolated glyphs and punctuation drawn exclusively with verified OFL fonts. | Project license AGPL-3.0-or-later. Supply the corresponding source, training recipe, input lock and project license. |

Local transformations affect seven Paddle models, three Pleias readers, PG-OCR and Waraqa. For the Paddle and Pleias models, matrices and kernels of at least 256 elements within the FP16 range use FP16 storage with explicit casts back to FP32. PG-OCR and Waraqa keep their published INT8 weights, but their matrix products use floating-point activations. Rounding those activations to 8 bits gave different letters on different processor families. Every transformed Paddle, PG-OCR and Waraqa graph carries a change statement in its ONNX `doc_string`. Removing it invalidates the digest. The [Apache redistribution conditions](https://www.apache.org/licenses/LICENSE-2.0#redistribution) apply to these copies.

The publisher's model grant applies to the listed files. It does not grant blanket permission to republish the publisher's training sets. The Pleias card names [SYNTH-OCR](https://huggingface.co/datasets/PleIAs/SYNTH-OCR). Waraqa records datasets, font credits and the Ketab warm start in its notice. These datasets, other upstream models and Pleias' optional music recognition software are outside this distribution. Models without complete training-set histories are tracked by the publisher's licensed artifact, without claiming an audit of every training sample.

## Punctuation training

[The font lock](../tools/ocr-runtime/native-ensemble/legal/weights/fonts.lock.json) records the exact Google Fonts revision, each font, its metadata and its individual OFL license digest. The recipe uses 94 faces across 25 families. It rasterizes 26 symbol classes at different sizes and applies small geometric perturbations and blur. No page from the OCR quality suites is used as training input. A small fixed prior favors a typographic ellipsis in ambiguous three-dot patches. The 10% split is a fitting diagnostic and shares font families with the training split.

Only numeric model parameters are distributed. The original fonts and the rendered patches are excluded. [The SIL OFL FAQ](https://openfontlicense.org/ofl-faq/) describes the distinction between using a font to render graphics and distributing font software. Keep the OFL files with any separately redistributed font copies.

The previous classifier used an unversioned collection of system fonts. The provenance of every training input could not be established. Its digest and those of the seven Paddle conversions without embedded change statements are explicitly excluded from the release inventory.

## Offline checks and release staging

Run the metadata check from the repository root. It compares all 28 entries, their source evidence, the reviewed texts and 17 negative checks without downloading any files.

```sh
node scripts/test-ensemble-weights-legal.mjs
```

For a staged worker, place the 28 model files alone in its `models/` directory. Copy `manifest.json`, `fonts.lock.json` and every `.txt` file from [legal/weights](../tools/ocr-runtime/native-ensemble/legal/weights) into the sibling `legal/weights/` directory. The two Python recipes belong in the corresponding source package. The app does not import or execute them.

```sh
node scripts/test-ensemble-weights-legal.mjs --weights-dir "$WORKER/models"
node scripts/test-ensemble-weights-legal.mjs --release --weights-dir "$WORKER/models"
```

The second command also verifies the packaged notices. Supply `--notices-dir` only if a package uses a different location. These checks cover files on disk. Distributors must also provide recipients access to the matching source under the [project license](../LICENSE). Retain notices for standalone repair archives as well as installers.

## Reproduce the weights

Use a fresh workspace outside the repository. The optional preparation tools were tested on Windows x64 with CPython 3.14.5, NumPy 2.3.5, ONNX 1.24.0, PyTorch 2.9.1 CPU, Pillow 12.2.0 and OpenCV 5.1.0. Only the first command invoking Python needs network access to fill an empty cache. It verifies every input before saving it. The raw upstream directory uses the destination filenames for disambiguation.

```sh
RECIPES=tools/ocr-runtime/native-ensemble/legal/weights
python "$RECIPES/rebuild.py" "$CACHE" --download
python "$RECIPES/train_marks.py" "$CACHE/fonts" "$CACHE/marks.onnx"
python "$RECIPES/rebuild.py" "$CACHE" --marks "$CACHE/marks.onnx" --output "$CACHE/models"
node scripts/test-ensemble-weights-legal.mjs --weights-dir "$CACHE/models"
```

Training seeds, face order, CPU thread count and export options are fixed. Different CPU instruction sets, math libraries or font rasterizers can still change numerical results. The recipes stop on unexpected hashes. Treat different output as a new candidate requiring a provenance review and full quality testing on Windows, Linux and macOS. Never update the expected hashes just to accept an unexpected result.
