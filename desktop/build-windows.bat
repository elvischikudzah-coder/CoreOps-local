@echo off
rem Builds the CoreOps desktop app for Windows: build\windows\x64\runner\Release\CoreOps folder.
rem Needs: Flutter, Visual Studio with "Desktop development with C++", Windows Developer Mode on.
rem Optional: Inno Setup 6 (https://jrsoftware.org/isinfo.php) to make CoreOps-Setup.exe.
setlocal
cd /d "%~dp0"
call flutter pub get || exit /b 1
call flutter build windows --release || exit /b 1
echo.
echo Built: %~dp0build\windows\x64\runner\Release\coreops_desktop.exe
where iscc >nul 2>nul && (iscc windows\installer.iss && echo Installer: %~dp0build\CoreOps-Setup.exe)
