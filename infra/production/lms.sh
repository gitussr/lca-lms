#!/usr/bin/env bash
# Runs the LCA LMS production stack on one server. Runbook: README.md here.
set -euo pipefail
umask 077

cd "$(dirname "${BASH_SOURCE[0]}")"
STATE=state
BACKUPS=$STATE/backups
TEMP_DB=lca_lms_restore

usage() {
  cat <<'TEXT'
Usage: ./lms.sh <command>

  init                       create .env and generate the database passwords
  deploy                     build this Git commit, back up, migrate, start it
  rollback [version]         start an earlier version (default: the one before)
  create-admin               create the first administrator (asks for details)
  backup                     back up the database, encrypted
  check-backup <file> <key>  prove a backup restores, without touching live data
  restore <file> <key>       replace the live database with a backup
  status                     show the running version, containers and readiness
  logs [service]             follow the logs (api, web, postgres, redis)

<key> is the age private key file. Delete it from the server afterwards.
TEXT
}

say() { printf '==> %s\n' "$*"; }
die() {
  printf 'Error: %s\n' "$*" >&2
  exit 1
}

load_env() {
  [[ -f .env ]] || die 'no .env here. Run ./lms.sh init first.'
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
  [[ ${SITE_DOMAIN:-} ]] || die 'set SITE_DOMAIN in .env'
  [[ $SITE_DOMAIN != *[/:]* ]] || die 'SITE_DOMAIN must be only the name, like lms.example.com'
  set_calls_csp
  mkdir -p "$BACKUPS"
  LCA_VERSION=$(current_version)
  export LCA_VERSION
}

# What the browser may connect to for live classes. LiveKit Cloud moves calls
# between hosts of its own; a server of ours is one host.
set_calls_csp() {
  local host=${LIVEKIT_URL:-}
  CALLS_CSP=
  if [[ $host ]]; then
    [[ $host =~ ^wss://[A-Za-z0-9.-]+(:[0-9]+)?$ ]] || die 'LIVEKIT_URL must look like wss://calls.example.com'
    host=${host#wss://}
    [[ $host != *.livekit.cloud ]] || host='*.livekit.cloud'
    CALLS_CSP="wss://$host https://$host"
  fi
  export CALLS_CSP
}

# One command that changes things at a time (cron backup vs. deploy).
lock() {
  exec 9>"$STATE/lock"
  flock -w 900 9 || die 'another lms.sh command is still running'
}

current_version() { tail -n 1 "$STATE/versions" 2>/dev/null || echo none; }
compose() { docker compose "$@"; }
pg() { compose exec -T postgres "$@"; }
# </dev/null: otherwise docker exec swallows what is typed for a later question.
sql() { pg psql -v ON_ERROR_STOP=1 -qAt -U postgres -d postgres -c "$1" </dev/null; }

cmd_init() {
  [[ ! -e .env ]] || die '.env already exists; not touching it'
  local line
  while IFS= read -r line; do
    case $line in
      POSTGRES_PASSWORD= | APP_DB_PASSWORD=) line+=$(openssl rand -hex 24) ;;
    esac
    printf '%s\n' "$line"
  done <.env.example >.env
  say 'Created .env. Now fill in SITE_DOMAIN and the backup settings.'
}

start() {
  LCA_VERSION=$1 compose up -d --no-build --wait --wait-timeout 180 api web
}

cmd_deploy() {
  [[ -z $(git status --porcelain) ]] || die 'there are uncommitted changes; deploy a clean checkout'
  local old new
  old=$(current_version)
  new=$(git rev-parse --short=12 HEAD)

  say "Building $new"
  LCA_VERSION=$new compose build --pull api web

  compose up -d --wait --wait-timeout 180 postgres redis
  if [[ $old != none ]]; then
    do_backup
  fi

  say 'Migrating the database'
  LCA_VERSION=$new compose run --rm -T task node dist/db/migrate.js up

  say "Starting $new"
  if ! start "$new"; then
    [[ $old == none ]] || printf 'To go back: ./lms.sh rollback %s\n' "$old" >&2
    die "$new did not become healthy. See: ./lms.sh logs"
  fi
  [[ $new == "$old" ]] || echo "$new" >>"$STATE/versions"
  say "Running $new at https://$SITE_DOMAIN"
}

cmd_rollback() {
  local target=${1:-}
  if [[ -z $target ]]; then
    target=$(tail -n 2 "$STATE/versions" 2>/dev/null | head -n 1)
    [[ $target && $target != "$(current_version)" ]] || die 'there is no earlier version'
  fi
  docker image inspect "lca-lms-api:$target" "lca-lms-web:$target" >/dev/null 2>&1 ||
    die "version $target is not on this server"
  say "Starting $target (the database is left as it is)"
  start "$target" || die "$target did not become healthy. See: ./lms.sh logs"
  [[ $target == "$(current_version)" ]] || echo "$target" >>"$STATE/versions"
  say "Running $target"
}

cmd_create_admin() {
  [[ $LCA_VERSION != none ]] || die 'deploy first'
  read -rp 'Admin email: ' SEED_ADMIN_EMAIL
  read -rp 'Admin name: ' SEED_ADMIN_NAME
  read -rsp 'Admin password (12-128 characters): ' SEED_ADMIN_PASSWORD
  echo
  export SEED_ADMIN_EMAIL SEED_ADMIN_NAME SEED_ADMIN_PASSWORD
  compose run --rm -T -e SEED_ADMIN_EMAIL -e SEED_ADMIN_NAME -e SEED_ADMIN_PASSWORD \
    task node dist/db/seed-admin.js
}

do_backup() {
  [[ ${BACKUP_AGE_RECIPIENT:-} ]] || die 'set BACKUP_AGE_RECIPIENT in .env'
  local keep=${BACKUP_KEEP_DAYS:-14} file
  [[ $keep =~ ^[1-9][0-9]*$ ]] || die 'BACKUP_KEEP_DAYS must be a whole number, 1 or more'
  file=$BACKUPS/lca-lms-$(date -u +%Y%m%dT%H%M%SZ).dump.age

  say "Backing up to $file"
  # Written under another name first, so a failed dump never looks like a backup.
  if ! pg pg_dump -U lca_lms -Fc lca_lms </dev/null | age -r "$BACKUP_AGE_RECIPIENT" -o "$file.partial"; then
    rm -f "$file.partial"
    die 'the backup failed'
  fi
  mv "$file.partial" "$file"

  if [[ ${BACKUP_REMOTE:-} ]]; then
    rclone copy "$file" "$BACKUP_REMOTE" || die 'the backup was made but NOT copied off this server'
    rclone delete "$BACKUP_REMOTE" --min-age "${keep}d" --include 'lca-lms-*.dump.age'
  else
    say 'Warning: BACKUP_REMOTE is empty, so this backup exists only on this server'
  fi
  # Only after today's backup is safe are old ones removed.
  find "$BACKUPS" -maxdepth 1 -name 'lca-lms-*.dump.age' -mtime "+$keep" -delete
}

# Loads a backup into a separate database; the live one is not involved.
load_temp_db() {
  local file=${1:-} key=${2:-}
  [[ -f $file && -f $key ]] || die 'give a backup file and the age private key file'
  sql "DROP DATABASE IF EXISTS $TEMP_DB"
  sql "CREATE DATABASE $TEMP_DB OWNER lca_lms"
  sql "REVOKE CONNECT ON DATABASE $TEMP_DB FROM PUBLIC"
  if ! age -d -i "$key" "$file" |
    pg pg_restore -U lca_lms -d "$TEMP_DB" --no-owner --exit-on-error --single-transaction; then
    sql "DROP DATABASE IF EXISTS $TEMP_DB"
    die 'the backup could not be restored; the live database was not changed'
  fi
  say 'The backup contains:'
  pg psql -U lca_lms -d "$TEMP_DB" -v ON_ERROR_STOP=1 -At -F ' ' -c "
    SELECT 'users', count(*) FROM users
    UNION ALL SELECT 'courses', count(*) FROM courses
    UNION ALL SELECT 'enrollments', count(*) FROM enrollments
    UNION ALL SELECT 'lessons', count(*) FROM lessons" </dev/null
}

cmd_check_backup() {
  load_temp_db "$@"
  sql "DROP DATABASE $TEMP_DB"
  say 'This backup restores correctly.'
}

cmd_restore() {
  load_temp_db "$@"
  local answer old
  read -rp "Replace the live database with this backup? Type 'restore' to go on: " answer
  if [[ $answer != restore ]]; then
    sql "DROP DATABASE $TEMP_DB"
    die 'cancelled; nothing was changed'
  fi

  old=lca_lms_before_$(date -u +%Y%m%d%H%M%S)
  compose stop api
  sql "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'lca_lms'" >/dev/null
  pg psql -v ON_ERROR_STOP=1 -q -U postgres -d postgres --single-transaction \
    -c "ALTER DATABASE lca_lms RENAME TO $old" \
    -c "ALTER DATABASE $TEMP_DB RENAME TO lca_lms"
  # A session could belong to an account the backup has as deactivated: sign everyone out.
  compose exec -T redis redis-cli FLUSHALL >/dev/null
  # The backup may be older than the running version.
  compose run --rm -T task node dist/db/migrate.js up
  start "$LCA_VERSION"
  say "Restored. Everyone must sign in again. The replaced database is kept as $old."
}

cmd_status() {
  say "Version: $LCA_VERSION"
  compose ps
  if pg true && compose exec -T api node -e \
    "fetch('http://127.0.0.1:3000/api/v1/health/ready').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"; then
    say 'Ready'
  else
    die 'NOT ready'
  fi
}

command=${1:-help}
shift || true
case $command in
  init) cmd_init ;;
  deploy | rollback | backup | check-backup | restore | create-admin)
    load_env
    lock
    case $command in
      backup) do_backup ;;
      *) "cmd_${command//-/_}" "$@" ;;
    esac
    ;;
  status)
    load_env
    cmd_status
    ;;
  logs)
    load_env
    compose logs -f --tail 100 "$@"
    ;;
  help | -h | --help) usage ;;
  *)
    usage >&2
    exit 1
    ;;
esac
