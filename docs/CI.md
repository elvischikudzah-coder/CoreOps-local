# CI/CD

Vantora tests and deploys itself with [Forgejo](https://forgejo.org), a free and open source
alternative to GitHub Actions. It runs in Docker on the computer that runs Vantora, so there is no
account, no minute limit, and nothing is open to the internet.

| Push to | What happens |
|---|---|
| `development` | Frontend and backend checks |
| `main` | The same checks, then the new version goes live |

```sh
git push ci development         # check my work
git push ci development:main    # check it, then put it live
```

Results: <http://localhost:3300/vantora/vantora/actions>. User `vantora`; the password is in `ci/.env`.
`ci` is a second Git remote. GitHub (`origin`) is unchanged and needs its own push.

Changes only in `mobile/`, `desktop/`, `docs/` or `.md` files don't start the pipeline. The phone and
Windows apps are still built by hand.

## What is checked

- **Frontend:** type check, build of both sites, known vulnerabilities (`npm audit`).
- **Backend:** every test, against a throwaway Postgres (never the live database), known
  vulnerabilities (`cargo audit`), and that the OCR worker compiles.

## Going live

`ci/deploy.sh` builds the new version while the old one keeps running, backs up the database, swaps
the containers, and waits for the health check. If the new version isn't healthy, the previous one is
put back and the run is marked failed.

If the new version already changed the database, the previous one can't start. Then either push a fix,
or restore the backup named in the log. Restoring loses everything saved after that backup:

```sh
docker compose stop app
docker compose -f ci/docker-compose.yml exec -T deploy cat /backups/<file>.dump > restore.dump
docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists' < restore.dump
docker tag vantora-app:previous vantora-app:latest && docker compose up -d --no-deps --no-build app
```

The last 10 backups are kept in the `vantora-ci_db-backups` volume. They are on this computer too, so
they don't replace a backup kept somewhere else. They hold the database only, not receipt files.

## Setting it up

`sh ci/setup.sh` in Git Bash, with Docker running. It can be run again safely. `ci/.env` holds the
generated secrets and is never committed.

- `ci/docker-compose.yml`: Forgejo and the two runners (`checks` and `deploy`).
- `.forgejo/workflows/vantora.yml`: the pipeline. The format is nearly the same as GitHub Actions.
- `ci/image/`: what the checks run in. After changing it, run the setup again.

Only the `deploy` runner can read Vantora's `.env`. Anyone who can push to this Forgejo can change what
that runner does, so keep its password private.

To stop CI/CD: `docker compose -f ci/docker-compose.yml --env-file ci/.env stop`. Vantora keeps running.
