@echo off
setlocal
cd /d "%~dp0"
title CoreOps (local)

where cargo >nul 2>nul
if errorlevel 1 (
  echo Rust is not installed. Install it from https://rustup.rs and run this file again.
  pause
  exit /b 1
)

if not exist "web\dist\app\index.html" (
  where npm >nul 2>nul
  if errorlevel 1 (
    echo The web app is not built and Node.js is not installed. Install Node.js LTS from https://nodejs.org
    pause
    exit /b 1
  )
  pushd web
  call npm install
  call npm run build
  popd
)

if not exist "backend\.env" copy "backend\.env.example" "backend\.env" >nul

echo.
echo  Company app:       http://localhost:8080
echo  Operator console:  http://localhost:8090   (Super Admin)
echo  Local email inbox: http://localhost:8090/mailbox
echo.
echo  The first start compiles CoreOps and can take a few minutes.
echo.
rem Hybrid OCR (OpenCV + TrOCR handwriting), if set up with ocr-worker\setup.bat.
if exist "ocr-worker\.venv\Scripts\python.exe" start "CoreOps OCR worker" /min ocr-worker\.venv\Scripts\python.exe ocr-worker\worker.py
start "" cmd /c "timeout /t 8 >nul & start http://localhost:8090/mailbox & start http://localhost:8080"
pushd backend
cargo run --release
popd
pause
