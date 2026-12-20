#!/usr/bin/env bash
# Back up the ZipMenu database and uploaded photos. Run on the server from this folder, e.g. nightly from cron:
#   15 3 * * * /var/www/zipmenu/backup.sh >> /var/log/zipmenu-backup.log 2>&1
# Files land in BACKUP_DIR (default ./backups) and the newest KEEP (default 14) of each kind are kept.
# This only protects you if BACKUP_DIR is, or is copied to, ANOTHER machine or cloud bucket.
set -euo pipefail
cd "$(dirname "$0")"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
KEEP="${KEEP:-14}"
STAMP="$(date +%Y%m%d-%H%M%S)"
mkdir -p "$BACKUP_DIR"

docker compose exec -T db pg_dump -U zipmenu -d zipmenu --format=custom > "$BACKUP_DIR/zipmenu-db-$STAMP.dump.tmp"
mv "$BACKUP_DIR/zipmenu-db-$STAMP.dump.tmp" "$BACKUP_DIR/zipmenu-db-$STAMP.dump"
docker compose exec -T app tar -czf - -C /data uploads > "$BACKUP_DIR/zipmenu-uploads-$STAMP.tgz.tmp"
mv "$BACKUP_DIR/zipmenu-uploads-$STAMP.tgz.tmp" "$BACKUP_DIR/zipmenu-uploads-$STAMP.tgz"

for kind in db uploads; do
  ls -1t "$BACKUP_DIR"/zipmenu-$kind-* 2>/dev/null | tail -n +$((KEEP + 1)) | xargs -r rm -f
done
echo "$(date '+%F %T') backup ok: $(du -h "$BACKUP_DIR/zipmenu-db-$STAMP.dump" | cut -f1) database, $(du -h "$BACKUP_DIR/zipmenu-uploads-$STAMP.tgz" | cut -f1) photos"

# Restore (test this once, on a copy):
#   docker compose exec -T db pg_restore -U zipmenu -d zipmenu --clean --if-exists < backups/zipmenu-db-XXXX.dump
#   docker compose exec -T app tar -xzf - -C /data < backups/zipmenu-uploads-XXXX.tgz
