#!/usr/bin/env bash
# Daily PostgreSQL backup for the personal self-hosted stack (backlog R-6.2).
#
#   scripts/backup.sh                 # one dump into ./backups
#   BACKUP_DIR=/mnt/disk/rationo scripts/backup.sh
#
# What it does, and nothing else:
#   1. runs `pg_dump` *inside* the running postgres container, so the dump is
#      taken over the local unix socket; no database password ever leaves the
#      container and no host-side psql is needed;
#   2. writes a custom-format dump (`-Fc`) to BACKUP_DIR as
#      rationo-<UTC timestamp>.dump — custom format is compressed, checksummed
#      by pg_restore, and can be restored selectively;
#   3. writes a small .sha256 next to it, so a truncated copy is detected;
#   4. keeps the newest KEEP (default 14) dumps and deletes older ones.
#
# A dump file is only a backup if it can be restored. `docker/verify-backup-restore.mjs`
# takes the newest dump, restores it into a throwaway empty database and compares
# row counts — run it after the first setup and whenever you change anything here.
#
# Environment:
#   BACKUP_DIR   where dumps are written (default: <repo>/backups)
#   KEEP         how many dumps to keep (default: 14)
#   COMPOSE_FILE compose file (default: docker/docker-compose.selfhost.yml)
#   PG_SERVICE   postgres service name in compose (default: postgres)
#
# systemd usage: docker/rationo-backup.service + docker/rationo-backup.timer.
# exit codes: 0 dump written, 1 anything failed (nothing is deleted then).

set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
compose_file="${COMPOSE_FILE:-$repo_root/docker/docker-compose.selfhost.yml}"
env_file="${SELFHOST_ENV_FILE:-$repo_root/docker/.env.selfhost}"
backup_dir="${BACKUP_DIR:-$repo_root/backups}"
keep="${KEEP:-14}"
pg_service="${PG_SERVICE:-postgres}"

fail() {
  echo "FAIL $*" >&2
  exit 1
}

[[ "$keep" =~ ^[1-9][0-9]*$ ]] || fail "KEEP must be a positive integer, got '$keep'"
[[ -f "$compose_file" ]] || fail "compose file not found: $compose_file"

compose=(docker compose -f "$compose_file")
if [[ -f "$env_file" ]]; then
  compose+=("--env-file" "$env_file")
fi

# The container must be running: a dump of a stopped container is an empty file.
container_id="$("${compose[@]}" ps -q "$pg_service" 2>/dev/null || true)"
[[ -n "$container_id" ]] || fail "postgres container is not running (docker compose ... up -d first)"
running="$(docker inspect -f '{{.State.Running}}' "$container_id" 2>/dev/null || echo false)"
[[ "$running" == "true" ]] || fail "postgres container exists but is not running"

mkdir -p "$backup_dir"
chmod 700 "$backup_dir" 2>/dev/null || true

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
target="$backup_dir/rationo-$stamp.dump"
partial="$target.partial"

cleanup() { rm -f "$partial"; }
trap cleanup EXIT

# -Fc custom format, compress level 6; --no-owner/--no-privileges so the dump
# restores into a database owned by any superuser (restore.sh creates its own
# role), not only by the 'rationo' role of this installation.
echo "dump  postgres -> $target"
docker exec -i "$container_id" \
  pg_dump -U rationo -d rationo \
  --format=custom --compress=6 --no-owner --no-privileges > "$partial"

# pg_dump exiting 0 still leaves a 22-byte header-only file if the database
# vanished mid-run; a real schema backup of this app is far larger.
size="$(wc -c < "$partial" | tr -d ' ')"
[[ "$size" -gt 1024 ]] || fail "dump is only ${size} bytes — refusing to keep it"

mv "$partial" "$target"
chmod 600 "$target"
if command -v sha256sum >/dev/null 2>&1; then
  # Relative name: the operator restores from the same directory, so the file
  # stays verifiable if the backup disk is mounted elsewhere.
  (cd "$backup_dir" && sha256sum "$(basename "$target")" > "$target.sha256" && chmod 600 "$target.sha256")
fi
echo "ok    $(basename "$target") ($((size / 1024)) KiB)"

# Retention: only complete dumps that have matched the .dump* glob count; a
# failed run above never reaches this point, so old dumps survive a bad day.
mapfile -t dumps < <(find "$backup_dir" -maxdepth 1 -name 'rationo-*.dump' -type f -printf '%T@ %p\n' | sort -rn | awk '{print $2}')
if (( ${#dumps[@]} > keep )); then
  for old in "${dumps[@]:keep}"; do
    rm -f "$old" "$old.sha256"
    echo "drop  $(basename "$old") (older than the newest $keep)"
  done
fi
