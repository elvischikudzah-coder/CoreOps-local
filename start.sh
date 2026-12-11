#!/usr/bin/env bash
# Vantora — start everything in Docker (macOS / Linux)
set -e
cd "$(dirname "$0")"
command -v docker >/dev/null || { echo "Install Docker from https://www.docker.com"; exit 1; }
if [ ! -f .env ]; then
  cp .env.example .env
  echo "Created .env from .env.example. Set POSTGRES_PASSWORD in it, then run this again."
  exit 1
fi
docker compose up -d --build
echo "Company app: http://localhost:8080 | Operator console: http://localhost:8090 | Inbox: http://localhost:8090/mailbox"
echo "Stop with: docker compose stop"
docker compose logs -f app
