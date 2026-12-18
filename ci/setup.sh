#!/bin/sh
# Sets up Vantora's CI/CD on this computer. Safe to run again: it keeps what is already there.
#   sh ci/setup.sh      (in Git Bash, with Docker running)
set -eu
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")"
USER_NAME=vantora
secret() { openssl rand -hex 20; }

if [ ! -f .env ]; then
  umask 077
  printf 'FORGEJO_PASSWORD=%s\nCHECKS_RUNNER_SECRET=%s\nDEPLOY_RUNNER_SECRET=%s\n' "$(secret)" "$(secret)" "$(secret)" > .env
fi
get() { sed -n "s/^$1=//p" .env | tr -d '\r'; }
PASSWORD=$(get FORGEJO_PASSWORD)

echo "Building the check image (the first time takes several minutes)"
docker build -q -t vantora-ci:1 image > /dev/null

echo "Starting Forgejo"
docker compose up -d --wait forgejo
fj() { docker compose exec -T forgejo forgejo "$@"; }
if ! fj admin user list | grep -qw "$USER_NAME"; then
  fj admin user create --admin --username "$USER_NAME" --password "$PASSWORD" --email ci@vantora.local --must-change-password=false > /dev/null
fi
# The secret goes in on stdin, so it isn't on a command line.
get CHECKS_RUNNER_SECRET | tr -d '\n' | fj forgejo-cli actions register --name checks --secret-stdin > /dev/null
get DEPLOY_RUNNER_SECRET | tr -d '\n' | fj forgejo-cli actions register --name deploy --secret-stdin > /dev/null

api() { printf 'user = "%s:%s"\n' "$USER_NAME" "$PASSWORD" | curl -sS -K - -H 'Content-Type: application/json' "$@"; }
BASE=http://localhost:3300
if ! api -f "$BASE/api/v1/repos/$USER_NAME/vantora" > /dev/null 2>&1; then
  api -f -d '{"name":"vantora","private":true,"default_branch":"main"}' "$BASE/api/v1/user/repos" > /dev/null
fi

echo "Starting the runners"
docker compose up -d --build

# A second Git remote called "ci"; GitHub ("origin") stays as it is.
git remote get-url ci > /dev/null 2>&1 || git remote add ci "http://$USER_NAME@localhost:3300/$USER_NAME/vantora.git"
printf 'protocol=http\nhost=localhost:3300\nusername=%s\npassword=%s\n\n' "$USER_NAME" "$PASSWORD" | git credential approve
echo "Ready: $BASE/$USER_NAME/vantora/actions (user $USER_NAME; the password is in ci/.env)"
