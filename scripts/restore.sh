#!/usr/bin/env bash
# Restore a Rationo database from a backup made by scripts/backup.sh (R-6.2).
#
# Two ways to use it:
#
#   1. Into the running self-hosted stack (replacing the current database):
#        scripts/restore.sh backups/rationo-20261212T030000Z.dump
#
#   2. On a clean machine, before the stack has ever started:
#        node scripts/selfhost-up.mjs        # brings up postgres, api fails to
#                                            # see schemas and keeps restarting
#        scripts/restore.sh <dump>           # load data + restart api
#
#   3. Into a throwaway container, without touching the live data (this is what
#      docker/verify-backup-restore.mjs does automatically):
#        scripts/restore.sh <dump> --target container
#
# It never trusts the dump blindly: the custom-format archive is read with
# `pg_restore --list` first, and the restore runs with `--exit-on-error` inside
# a single transaction, so a broken dump leaves the target database untouched
# instead of half-written.
#
# What "restore to a clean machine" means concretely:
#   * dump is restored with --no-owner --no-privileges (backup.sh writes it so),
#     into the existing 'rationo' database, as the 'rationo' role;
#   * the schema itself (all 9 tables) comes from the backup, not from the
#     migrations: the goal is the exact state at backup time, including users,
#     recipes, plans, audit rows;
#   * after a container-target restore, the api is restarted only with --restart-api.
#
# Environment: same COMPOSE_FILE / SELFHOST_ENV_FILE / PG_SERVICE as backup.sh.
# exit codes: 0 restored, 1 failed.

set -euo pipefail

usage() {
  sed -n '2,10p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
  exit 2
}

[[ $# -ge 1 && "$1" != "--help" && "$1" != "-h" ]] || usage
dump="$1"
shift

target_kind="container"
restart_api="no"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --target) target_kind="${2:-}"; shift 2 ;;
    --target=*) target_kind="${1#*=}"; shift ;;
    --restart-api) restart_api="yes"; shift ;;
    *) echo "unknown argument: $1" >&2; usage ;;
  esac
done
case "$target_kind" in
  container|scratch) ;;
  *) echo "FAIL --target must be 'container' or 'scratch', got '$target_kind'" >&2; exit 1 ;;
esac

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
compose_file="${COMPOSE_FILE:-$repo_root/docker/docker-compose.selfhost.yml}"
env_file="${SELFHOST_ENV_FILE:-$repo_root/docker/.env.selfhost}"
pg_service="${PG_SERVICE:-postgres}"

fail() {
  echo "FAIL $*" >&2
  exit 1
}

[[ -f "$dump" ]] || fail "dump not found: $dump"
if [[ -f "$dump.sha256" ]] && command -v sha256sum >/dev/null 2>&1; then
  (cd "$(dirname "$dump")" && sha256sum -c --quiet "$(basename "$dump").sha256") \
    || fail "checksum mismatch: the dump file is damaged, do not restore it"
fi

compose=(docker compose -f "$compose_file")
if [[ -f "$env_file" ]]; then
  compose+=("--env-file" "$env_file")
fi

if [[ "$target_kind" == "container" ]]; then
  container_id="$("${compose[@]}" ps -q "$pg_service" 2>/dev/null || true)"
  [[ -n "$container_id" ]] || fail "postgres container is not running"
  [[ "$(docker inspect -f '{{.State.Running}}' "$container_id")" == "true" ]] \
    || fail "postgres container exists but is not running"
  # Read the archive listing inside the container: that proves the container
  # has pg_restore and that the file is readable before anything is dropped.
  docker cp "$dump" "$container_id:/tmp/rationo-restore.dump" >/dev/null
  docker exec -i "$container_id" pg_restore --list /tmp/rationo-restore.dump >/dev/null \
    || fail "pg_restore cannot read $dump — not a pg_dump custom archive?"

  echo "restore $dump -> container database 'rationo' (current data is replaced)"
  # --clean --if-exists drops old objects first so a restore onto a used
  # database converges to the backup state; --single-transaction + --exit-on-error
  # means either everything from the dump is there or nothing changed.
  docker exec -i "$container_id" \
    pg_restore -U rationo -d rationo \
    --clean --if-exists --no-owner --no-privileges \
    --single-transaction --exit-on-error /tmp/rationo-restore.dump
  docker exec -i "$container_id" rm -f /tmp/rationo-restore.dump

  tables="$(docker exec -i "$container_id" psql -U rationo -d rationo -tAc \
    "select count(*) from information_schema.tables where table_schema='public'")"
  echo "ok    restored, $tables tables in public schema"

  if [[ "$restart_api" == "yes" ]]; then
    "${compose[@]}" restart api >/dev/null
    echo "ok    api restarted"
  fi
else
  # 'scratch': a throwaway postgres on a network of its own; nothing of the
  # running stack is touched. Used by docker/verify-backup-restore.mjs.
  name="rationo-restore-scratch-$$"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  docker run -d --name "$name" -e POSTGRES_PASSWORD=scratch -e POSTGRES_USER=rationo -e POSTGRES_DB=scratch \
    postgres:16-alpine >/dev/null
  # Wait for the socket with check-then-pause. Not "if ...; then break; fi"
  # followed by a check again: under `set -e` a failed command at the head of
  # an if-condition still counts, and pg_isready exiting 1 during startup would
  # abort the script before the loop finishes.
  ready=no
  for _ in $(seq 1 60); do
    if docker exec "$name" pg_isready -U rationo -d scratch >/dev/null 2>&1; then
      ready=yes
      break
    fi
    sleep 1
  done
  [[ "$ready" == "yes" ]] || fail "scratch postgres did not start"
  docker cp "$dump" "$name:/tmp/rationo-restore.dump" >/dev/null
  # Read the archive listing first, in the scratch container: a damaged dump
  # must be reported as "damaged dump", not as "postgres did not start".
  if ! listing="$(docker exec -i "$name" pg_restore --list /tmp/rationo-restore.dump 2>&1)"; then
    echo "$listing" >&2
    fail "pg_restore cannot read $dump — not a complete pg_dump custom archive?"
  fi
  docker exec -i "$name" \
    pg_restore -U rationo -d scratch --no-owner --no-privileges \
    --single-transaction --exit-on-error /tmp/rationo-restore.dump
  tables="$(docker exec -i "$name" psql -U rationo -d scratch -tAc \
    "select count(*) from information_schema.tables where table_schema='public'")"
  echo "ok    moved into empty database 'scratch': $tables tables in public schema"
fi
