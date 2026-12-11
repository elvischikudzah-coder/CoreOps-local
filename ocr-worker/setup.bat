@echo off
rem Sets up the Vantora OCR worker (OpenCV image enhancement) in ocr-worker\.venv. Needs Python 3.10-3.12.
cd /d "%~dp0"
py -3.10 -m venv .venv || py -3 -m venv .venv
.venv\Scripts\python -m pip install --upgrade pip
.venv\Scripts\python -m pip install -r requirements.txt
echo Done. start.bat now starts the worker with Vantora.
pause
