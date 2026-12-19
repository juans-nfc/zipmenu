#!/usr/bin/env bash
# Pull the latest ZipMenu from GitHub and rebuild. Run on the server from this folder.
set -euo pipefail
cd "$(dirname "$0")"
git pull --ff-only
docker compose up -d --build
docker image prune -f >/dev/null
sleep 3
curl -fsS "http://127.0.0.1:${APP_PORT:-3010}/healthz" && echo " — ZipMenu is up ($(git log -1 --format='%h %s'))"
