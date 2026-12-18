#!/bin/sh
# Starts a Vantora image against a private copy of the live database and waits until it answers.
# Catches database changes that only fail on real data, without touching the live server.
#   rehearse.sh <image> <backup file>
# No internet, no published ports and no real settings, so nothing can be sent from the copy.
set -eu
image=$1 dump=$2
net=vantora-rehearsal db=vantora-rehearsal-db app=vantora-rehearsal-app

clean() {
  docker rm -fv "$app" "$db" > /dev/null 2>&1 || true
  docker network rm "$net" > /dev/null 2>&1 || true
}
trap clean EXIT
trap 'exit 1' INT TERM
clean

docker network create --internal "$net" > /dev/null
docker run -d --name "$db" --network "$net" --memory 1g -e POSTGRES_PASSWORD=rehearsal \
  "$(docker inspect -f '{{.Config.Image}}' vantora-db-1)" > /dev/null
# Over TCP: while it sets itself up, Postgres only answers on its local socket.
i=0
until docker exec "$db" pg_isready -q -h 127.0.0.1; do
  i=$((i + 1)); [ $i -lt 90 ] || { echo "The test database didn't start."; exit 1; }
  sleep 1
done
docker exec "$db" createdb -U postgres -T template0 vantora
docker exec -i "$db" pg_restore -U postgres -d vantora --no-owner --no-privileges --exit-on-error < "$dump"

docker run -d --name "$app" --network "container:$db" --memory 1g -e DATA_DIR=/tmp/rehearsal \
  -e DATABASE_URL=postgres://postgres:rehearsal@127.0.0.1:5432/vantora "$image" > /dev/null
i=0
until docker exec "$app" curl -fsS -m 5 http://127.0.0.1:8080/api/health > /dev/null 2>&1; do
  i=$((i + 1))
  if [ $i -ge 90 ] || [ "$(docker inspect -f '{{.State.Running}}' "$app")" != true ]; then
    echo "The new version doesn't start on a copy of the live database:"
    docker logs --tail 20 "$app" 2>&1
    exit 1
  fi
  sleep 1
done
echo "Starts fine on a copy of the live database."
