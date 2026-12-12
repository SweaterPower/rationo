# Backup and restore

Written for the personal self-hosted stack (`docker/docker-compose.selfhost.yml`,
"Running it on your own machine" in the README). Backlog task R-6.2.

The whole thing rests on two scripts:

| What | Command |
|------|---------|
| Make a backup now | `scripts/backup.sh` |
| Restore a backup into the running stack | `scripts/restore.sh backups/<file>.dump --restart-api` |
| Check that a backup really restores | `node docker/verify-backup-restore.mjs` |

A backup you have never restored is a hope, not a backup. Run the third command
once after setup and after any change to these scripts; it restores the newest
dump into a throwaway empty database and compares the data.

## What a backup is

`scripts/backup.sh` runs `pg_dump` **inside** the postgres container (over the
local socket — the database password never leaves the container) and writes:

```
backups/rationo-20261212T031500Z.dump          # custom format, compressed
backups/rationo-20261212T031500Z.dump.sha256   # checksum of the file above
```

Custom format (`-Fc`) is one file that holds schema, data, indexes and
constraints; it is what `pg_restore` reads. Its main properties:

- it is written to a `.partial` file first and only renamed when `pg_dump`
  exits cleanly and the file is larger than a header — a half-written dump never
  looks like a good one;
- it refuses to run while postgres is down (a dump of a stopped container would
  be an empty file);
- after a successful dump it deletes all but the newest `KEEP` files (default 14,
  about two weeks of daily backups).

Where the files go, and for how long:

```bash
BACKUP_DIR=/mnt/external/rationo-backup scripts/backup.sh
KEEP=30 BACKUP_DIR=/mnt/external/rationo-backup scripts/backup.sh
```

The default is `backups/` inside the repo (git-ignored). **A backup on the same
disk as the database is not protection against that disk dying** — point
`BACKUP_DIR` at another disk, a USB drive or a directory your own sync tool
picks up. `restore.sh` checks the `.sha256` next to the dump when it is there, so
copy both files together.

## Running it on a schedule (systemd timer)

Files: `docker/systemd/rationo-backup.service` and `rationo-backup.timer`.
The timer runs daily at 03:15 UTC; `Persistent=true` means a machine that was
asleep at 03:15 catches up on the next boot instead of skipping the day.

```bash
sudo cp docker/systemd/rationo-backup.* /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now rationo-backup.timer

systemctl list-timers rationo-backup.timer     # when it runs next
sudo systemctl start rationo-backup.service    # run it right now
journalctl -u rationo-backup.service -n 50     # what happened
```

The unit has `WorkingDirectory` and `BACKUP_DIR` set to this repo; if your repo
lives elsewhere, edit those two lines before copying. The service wraps the
script in `flock`, so a manual run and the timer's run cannot overlap.

No systemd (e.g. a Mac with Docker Desktop, or a machine you only turn on
sometimes)? A one-line cron entry does the same — the script is a plain
executable:

```
15 3 * * * BACKUP_DIR=/Volumes/Backup/rationo KEEP=14 /path/to/rationo/scripts/backup.sh >> /tmp/rationo-backup.log 2>&1
```

## Restoring

### Into the running stack (something was deleted or corrupted)

```bash
scripts/restore.sh backups/rationo-20261212T031500Z.dump --restart-api
```

This replaces the current database with the one from the dump: agents and
people who are working right now lose everything done after the backup. The api
container is restarted so it reconnects cleanly. Nothing else changes — the
`AUTH_SECRET` stays the same, so existing agent tokens keep working.

If you only need a few rows back, restore into the throwaway target first
(below) and copy them out by hand — that is why custom format was chosen.

### On a clean machine (the old one is gone)

Assumption: the new machine has Docker, the repo checkout, and the dump +
`.sha256` copied over (e.g. to `/root/rationo-backup/`).

```bash
git clone <repo> rationo && cd rationo

# 1. start the stack once so postgres exists and is initialised.
#    The api will keep restarting: the database is empty, it has no tables yet.
node scripts/selfhost-up.mjs

# 2. load the data. This replaces the (empty) database with the backup.
scripts/restore.sh /root/rationo-backup/rationo-20261212T031500Z.dump --restart-api

# 3. check it
curl -s http://127.0.0.1:3001/api/health
```

What carries over and what does not:

- **carries over:** every user, profile, recipe, meal plan, plan item, shopping
  list, nutrition/recipe cache and audit row, plus all indexes and constraints —
  the schema comes from the backup, not from migrations, so you get the exact
  state at backup time;
- **does not carry over:** `docker/.env.selfhost`. It is generated fresh on the
  new machine, which means a new `POSTGRES_PASSWORD` and a new `AUTH_SECRET` —
  old agent bearer tokens stop working and must be re-issued (see the skill's
  install notes). If you want sessions and browser cookies to survive as well,
  copy the old `docker/.env.selfhost` **before** step 1: the new stack then keeps
  the same signing secret, and the dump's `rationo` role password matches it;
- **Redis** (rate-limit windows, queued validation jobs) is not backed up. That
  is deliberate: all of it is regenerated or lost harmlessly on restart.

If `restore.sh` refuses with *checksum mismatch*, the file is damaged — copy it
again; that is exactly the failure it is protecting you from. If it refuses with
*not a complete pg_dump custom archive*, the copy was cut short (full disk,
interrupted transfer).

## Checking a restore without touching your data

```bash
node docker/verify-backup-restore.mjs
```

It writes a probe row into the dev database (`docker/docker-compose.yml`),
dumps it, restores the dump into a throwaway empty `postgres:16-alpine`
container, checks the probe row, row counts and the cell index
`uq_meal_plan_items_cell` (the partial unique index that makes two live meals
in one slot a 409 — checked by name, and by its `deleted_at IS NULL` condition,
because the primary key is unique too and would prove nothing). It also proves
a truncated dump and a wrong checksum are both refused, proves retention, and
removes everything it created. It never restores into the self-hosted stack's
own database. The throwaway target can be used by hand as well:

```bash
scripts/restore.sh <dump> --target oneoff   # throwaway database, live data untouched
```

Exit code 0 means "the backup I make today can be restored tomorrow". Run it
after changing `backup.sh`/`restore.sh`; ideally also after an upgrade, so a
migration that breaks restore is found before you need the backup.
