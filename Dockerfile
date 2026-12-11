# Vantora server image: the web app (company app + operator console) and the Rust API, with
# Tesseract and Poppler for reading receipts. Built by `docker compose up --build`.

# ---------------------------------------------------------------- web app
FROM node:22-bookworm-slim AS web
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund --fetch-retries=10 --fetch-timeout=300000
COPY web/ ./
RUN npm run build

# ---------------------------------------------------------------- API server
FROM rust:1-bookworm AS api
WORKDIR /src/backend
# Retry and wait longer on slow connections.
ENV CARGO_NET_RETRY=10 CARGO_HTTP_TIMEOUT=300
# Dependencies first, so code changes don't rebuild them.
COPY backend/Cargo.toml backend/Cargo.lock ./
RUN mkdir src && echo 'fn main() {}' > src/main.rs && cargo build --release && rm -rf src
COPY backend/ ./
RUN touch src/main.rs && cargo build --release

# ---------------------------------------------------------------- runtime
FROM debian:bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates tesseract-ocr tesseract-ocr-eng poppler-utils curl \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --uid 10001 --home /app vantora \
 && mkdir -p /data/ocr-work && chown -R vantora /data
WORKDIR /app/backend
COPY --from=api /src/backend/target/release/vantora-api /app/backend/vantora-api
COPY --from=web /src/web/dist /app/web/dist
ENV WEB_DIR=/app/web/dist \
    DATA_DIR=/data \
    APP_BIND=0.0.0.0:8080 \
    CONSOLE_BIND=0.0.0.0:8090 \
    ALLOW_LAN=true
USER vantora
EXPOSE 8080 8090
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=5 CMD curl -fsS http://127.0.0.1:8080/api/health || exit 1
CMD ["/app/backend/vantora-api"]
