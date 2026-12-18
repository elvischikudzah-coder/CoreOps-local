#!/bin/sh
# Connects a runner to Forgejo (once) and starts it. $1: checks | deploy
set -eu
[ -f /data/.runner ] || forgejo-runner create-runner-file --instance http://forgejo:3000 --name "$1" --secret "$RUNNER_SECRET"
unset RUNNER_SECRET
exec forgejo-runner daemon --config "/runner/$1.yml"
