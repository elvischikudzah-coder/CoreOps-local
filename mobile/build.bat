@echo off
rem Builds the CoreOps app and puts it where the CoreOps server serves it for phone enrollment:
rem   dist\coreops.apk  +  dist\coreops.sig (SHA-256 of the signing certificate, for the QR code)
setlocal
cd /d "%~dp0"
call flutter build apk --release || exit /b 1
if not exist dist mkdir dist
copy /y build\app\outputs\flutter-apk\app-release.apk dist\coreops.apk >nul
for /f "tokens=2 delims=:" %%a in ('"%ANDROID_HOME%\build-tools\36.0.0\apksigner.bat" verify --print-certs dist\coreops.apk ^| findstr /c:"certificate SHA-256 digest"') do set SIG=%%a
echo %SIG: =%> dist\coreops.sig
echo Built dist\coreops.apk
