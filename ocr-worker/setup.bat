@echo off
rem Sets up the CoreOps OCR worker (OpenCV + TrOCR) in ocr-worker\.venv. Needs Python 3.10-3.12.
cd /d "%~dp0"
py -3.10 -m venv .venv || py -3 -m venv .venv
.venv\Scripts\python -m pip install --upgrade pip
.venv\Scripts\python -m pip install torch --index-url https://download.pytorch.org/whl/cpu
.venv\Scripts\python -m pip install -r requirements.txt
rem Download the handwriting model once (about 1.3 GB).
.venv\Scripts\python -c "from transformers import TrOCRProcessor, VisionEncoderDecoderModel as M; TrOCRProcessor.from_pretrained('microsoft/trocr-base-handwritten'); M.from_pretrained('microsoft/trocr-base-handwritten')"
echo Done. start.bat now starts the worker with CoreOps.
pause
