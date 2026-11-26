# CoreOps OCR worker

Adds two things to CoreOps receipt reading, which keeps using Tesseract for printed text:

- **OpenCV**: analyses each photo (skew, blur, contrast, shadows, faint print). It writes only the enhanced copies that photo needs (deskew, shadow removal, CLAHE, sharpening, faint-print darkening, adaptive threshold). CoreOps reads every copy with Tesseract and shows the one that read best as "Enhanced". The original upload is never changed.
- **TrOCR** (`microsoft/trocr-base-handwritten`): reads the lines Tesseract did not read confidently, which are likely handwriting, one line at a time. It also gives a second opinion on printed totals and dates that Tesseract was unsure of. If the two engines disagree, the field is flagged for review.

Each field (shop, receipt number, date, time, currency, total) stores:
- its value;
- the engine that read it;
- a calibrated confidence;
- its position on the image;
- the image copy it was read from;
- a status: read, check, conflict, verified or corrected.

Every correction and verification is recorded with who made it and when (`ocr_field_history`).

## Run

The worker is optional. Without it, CoreOps reads receipts exactly as before.

- **Windows**: run `ocr-worker\setup.bat` once. After that, `start.bat` starts the worker with CoreOps.
- **Ubuntu VPS**: create a venv, then `pip install torch --index-url https://download.pytorch.org/whl/cpu`, then `pip install -r requirements.txt`. Run `python worker.py` under systemd.

| Setting | Default | |
|---|---|---|
| `OCR_WORKER_BIND` | `127.0.0.1:8300` | Keep it on localhost. |
| `OCR_WORKER_TOKEN` | none | Set the same value for CoreOps and the worker. |
| `OCR_WORKER_ROOTS` | none | CoreOps' data folder. When set, files outside it are refused. |
| `OCR_WORKER_JOBS` | `1` | Handwriting jobs at a time. The model is loaded once and uses about 1.5 GB of RAM. |
| `OCR_WORKER_MAX_LINES` | `14` | Lines per page sent to TrOCR. |

On the CoreOps side, `OCR_WORKER_URL` defaults to `http://127.0.0.1:8300`. Set it to `off` to disable the worker.

## Limits

TrOCR reads one handwritten line at a time and can misread untidy writing. Its scores are the model's own belief, not an accuracy, so a handwritten value on its own is never shown as high confidence. Amounts always need a person's confirmation.
