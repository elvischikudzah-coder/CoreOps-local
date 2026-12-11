@echo off
setlocal
cd /d "%~dp0"
title Vantora (Docker)

where docker >nul 2>nul
if errorlevel 1 (
  echo Docker is not installed. Install Docker Desktop from https://www.docker.com and run this file again.
  pause
  exit /b 1
)

if not exist ".env" (
  copy ".env.example" ".env" >nul
  echo Created .env from .env.example. Set POSTGRES_PASSWORD in it, then run this file again.
  notepad .env
  exit /b 1
)

echo.
echo  Company app:       http://localhost:8080
echo  Operator console:  http://localhost:8090   (Super Admin)
echo  Local email inbox: http://localhost:8090/mailbox
echo.
echo  The first start builds Vantora and can take several minutes.
echo.
docker compose up -d --build
if errorlevel 1 (
  pause
  exit /b 1
)
start http://localhost:8090/mailbox
start http://localhost:8080
echo Vantora is running in Docker. Stop it with: docker compose stop
echo Showing the server log (Ctrl + C closes the log; Vantora keeps running).
docker compose logs -f app
