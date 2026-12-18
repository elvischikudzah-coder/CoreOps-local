#!/bin/sh
# Puts the checked-out version live on this computer (run by the "Go live" job).
# Builds first and rehearses on a copy of the database, so the running server stops only for the
# swap. Never touches the database
# container or the public link. If the new version isn't healthy, the previous one comes back.
set -eu

ENV_FILE=${ENV_FILE:-/project/.env}
BACKUPS=${BACKUPS:-/backups}
KEEP=10
[ -f "$ENV_FILE" ] || { echo "No settings file at $ENV_FILE; nothing was changed."; exit 1; }
# A full disk would stop the live database too. /project is on the computer's own drive.
free=$(df -Pk "$(dirname "$ENV_FILE")" | awk 'NR==2 {print int($4 / 1048576)}')
[ "$free" -ge 4 ] || { echo "Only $free GB is free on the computer's drive; a release needs at least 4. Nothing was changed."; exit 1; }
dc() { docker compose -p vantora --env-file "$ENV_FILE" -f docker-compose.yml "$@"; }

wait_healthy() {
  i=0
  while [ $i -lt 90 ]; do
    [ "$(docker inspect -f '{{.State.Health.Status}}' vantora-app-1 2>/dev/null)" = healthy ] \
      && [ "$(docker inspect -f '{{.State.Running}}' vantora-ocr-worker-1 2>/dev/null)" = true ] && return 0
    i=$((i + 1)); sleep 2
  done
  return 1
}

# Remember what runs now, by image, before "latest" moves on. A container can outlive its image
# (an unused image was cleaned up); then the last built one is the best there is to go back to.
for s in app ocr-worker; do
  docker tag "$(docker inspect -f '{{.Image}}' "vantora-$s-1")" "vantora-$s:previous" 2>/dev/null \
    || docker tag "vantora-$s:latest" "vantora-$s:previous"
done

echo "== Building"
dc build app ocr-worker

echo "== Backing up the database"
file="$BACKUPS/vantora-$(date -u +%Y%m%d-%H%M%S).dump"
docker exec vantora-db-1 sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$file.part"
docker exec -i vantora-db-1 pg_restore --list < "$file.part" > /dev/null # readable?
mv "$file.part" "$file"
chmod 600 "$file"
ls -1t "$BACKUPS"/*.dump | tail -n +$((KEEP + 1)) | while read -r old; do rm -f "$old"; done
echo "Saved $(basename "$file") ($(du -h "$file" | cut -f1))"

echo "== Rehearsing on a copy of the live database"
if ! sh ci/rehearse.sh vantora-app:latest "$file"; then
  for s in app ocr-worker; do docker tag "vantora-$s:previous" "vantora-$s:latest"; done
  echo "Stopped before going live. Vantora was not touched."
  exit 1
fi

echo "== Going live"
if dc up -d --no-deps app ocr-worker && wait_healthy; then
  docker image prune -f --filter label=com.docker.compose.project=vantora > /dev/null || true
  echo "Live: $(git log -1 --format='%h %s')"
  exit 0
fi

echo "== The new version isn't healthy; its last messages:"
docker logs --tail 40 vantora-app-1 2>&1 || true
echo "== Bringing the previous version back"
for s in app ocr-worker; do docker tag "vantora-$s:previous" "vantora-$s:latest"; done
if dc up -d --no-deps --no-build --force-recreate app ocr-worker && wait_healthy; then
  echo "The previous version is running again. Nothing was lost."
else
  echo "THE SERVER IS DOWN: the previous version didn't start either (it can't if the new one already"
  echo "changed the database). The backup from before this release is $(basename "$file"); see docs/CI.md."
fi
exit 1
