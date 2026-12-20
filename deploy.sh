#!/usr/bin/env bash
# Pull the latest ZipMenu from GitHub and rebuild. Run on the server from this folder.
set -euo pipefail
cd "$(dirname "$0")"
# Read APP_PORT (and nothing else) from .env so the health check hits the right port
APP_PORT="$(grep -E '^APP_PORT=' .env 2>/dev/null | tail -1 | cut -d= -f2- | tr -d '[:space:]"' || true)"
APP_PORT="${APP_PORT:-3010}"
if ! grep -qE '^SESSION_SECRET=.+' .env 2>/dev/null; then
  echo "SESSION_SECRET is empty in .env. Add one first:  echo \"SESSION_SECRET=$(openssl rand -hex 32)\" >> .env" >&2
  exit 1
fi
git pull --ff-only
docker compose up -d --build
docker image prune -f >/dev/null
for i in 1 2 3 4 5 6 7 8 9 10; do
  if curl -fsS "http://127.0.0.1:${APP_PORT}/healthz" >/dev/null 2>&1; then
    echo "ZipMenu is up on port ${APP_PORT} ($(git log -1 --format='%h %s'))"; exit 0
  fi
  sleep 2
done
echo "ZipMenu did not answer on port ${APP_PORT}. Check: docker compose logs --tail 50 app" >&2
exit 1
