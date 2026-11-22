#!/usr/bin/env bash
# CoreOps — local start (macOS / Linux)
set -e
cd "$(dirname "$0")"
command -v cargo >/dev/null || { echo "Install Rust from https://rustup.rs"; exit 1; }
if [ ! -f web/dist/app/index.html ]; then (cd web && npm install && npm run build); fi
[ -f backend/.env ] || cp backend/.env.example backend/.env
echo "Company app: http://localhost:8080 | Operator console: http://localhost:8090 | Inbox: http://localhost:8090/mailbox"
cd backend && cargo run --release
