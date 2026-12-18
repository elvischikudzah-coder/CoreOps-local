# What the checks run in: the same Rust and Node versions as the server image, plus the receipt
# tools and the Rust vulnerability checker.
FROM rust:1-bookworm AS audit
RUN cargo install cargo-audit --locked --root /out

FROM node:22-bookworm-slim AS node

FROM rust:1-bookworm
RUN apt-get update \
 && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-eng poppler-utils postgresql-client \
 && rm -rf /var/lib/apt/lists/*
COPY --from=audit /out/bin/cargo-audit /usr/local/bin/
COPY --from=node /usr/local/bin/node /usr/local/bin/
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
 && node --version && npm --version && cargo audit --version
