@echo off
rem Builds CoreOps Device and puts it where the CoreOps server serves it for QR enrollment:
rem   dist\coreops-device.apk  +  dist\coreops-device.sig (SHA-256 of the signing certificate)
setlocal
cd /d "%~dp0"
call gradlew.bat --no-daemon assembleRelease || exit /b 1
if not exist dist mkdir dist
copy /y app\build\outputs\apk\release\app-release.apk dist\coreops-device.apk >nul
for /f "tokens=2 delims=:" %%a in ('"%ANDROID_HOME%\build-tools\36.0.0\apksigner.bat" verify --print-certs dist\coreops-device.apk ^| findstr /c:"certificate SHA-256 digest"') do set SIG=%%a
echo %SIG: =%> dist\coreops-device.sig
echo Built dist\coreops-device.apk (signing certificate SHA-256: %SIG: =%)
