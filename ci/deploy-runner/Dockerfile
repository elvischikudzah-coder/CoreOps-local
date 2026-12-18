# The runner that puts Vantora live: Docker's own tools plus the Forgejo runner.
FROM code.forgejo.org/forgejo/runner:13.3.0 AS runner
FROM docker:29-cli
RUN apk add --no-cache bash git curl
COPY --from=runner /bin/forgejo-runner /usr/local/bin/forgejo-runner
ENTRYPOINT []
