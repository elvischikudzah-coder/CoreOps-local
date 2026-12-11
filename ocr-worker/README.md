# Vantora OCR worker

Makes difficult receipt photos readable before Vantora reads them with Tesseract:

- **OpenCV**: analyses each photo (skew, blur, contrast, shadows, faint print). It writes only the enhanced copies that photo needs (deskew, shadow removal, CLAHE, sharpening, faint-print darkening, adaptive threshold). Vantora reads every copy with Tesseract and shows the one that read best as "Enhanced". The original upload is never changed.

Each field (shop, receipt number, date, time, currency, total) stores:
- its value;
- the engine that read it;
- a calibrated confidence;
- its position on the image;
- the image copy it was read from;
- a status: read, check, conflict, verified or corrected.

Every correction and verification is recorded with who made it and when (`ocr_field_history`).

## Run

The worker is optional. Without it, Vantora reads receipts exactly as before.

- **Windows**: run `ocr-worker\setup.bat` once. After that, `start.bat` starts the worker with Vantora.
- **Ubuntu VPS**: create a venv, then `pip install -r requirements.txt`. Run `python worker.py` under systemd.

| Setting | Default | |
|---|---|---|
| `OCR_WORKER_BIND` | `127.0.0.1:8300` | Keep it on localhost. |
| `OCR_WORKER_TOKEN` | none | Set the same value for Vantora and the worker. |
| `OCR_WORKER_ROOTS` | none | Vantora' data folder. When set, files outside it are refused. |

On the Vantora side, `OCR_WORKER_URL` defaults to `http://127.0.0.1:8300`. Set it to `off` to disable the worker.

## Limits

Amounts always need a person's confirmation.
