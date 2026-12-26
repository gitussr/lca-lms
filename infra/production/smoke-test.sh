#!/usr/bin/env bash
# Exercises the whole production setup the way a server would use it: deploy,
# HTTPS, sign-in, backup, restore, a failing dependency, second deploy, rollback.
#
# For CI, on a throwaway machine only: it creates .env and a commit, and
# replaces the database.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
[[ ${CI:-} == true ]] || {
  echo 'This is for CI only: it writes .env and replaces the database.' >&2
  exit 1
}

SITE=https://localhost
API=$SITE/api/v1
EMAIL=pilot-admin@example.test
PASSWORD=$(openssl rand -hex 16)
work=$(mktemp -d)

step() { printf '\n### %s\n' "$*"; }
# expect <what> <actual> <wanted>
expect() {
  [[ $2 == "$3" ]] || {
    printf 'FAILED %s: got "%s", wanted "%s"\n' "$1" "$2" "$3" >&2
    exit 1
  }
  printf 'ok %s\n' "$1"
}
# -k: for "localhost" Caddy signs the certificate itself.
status() { curl -ksS -o /dev/null -w '%{http_code}' "$@"; }
login() {
  status -X POST "$API/auth/login" -H "Origin: ${1:-$SITE}" -H 'Content-Type: application/json' \
    -c "$work/cookies" -d "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}"
}
me() { status -b "$work/cookies" "$API/auth/me"; }
db() { LCA_VERSION=none docker compose exec -T postgres psql -U lca_lms -d lca_lms -qAt -c "$1"; }

step 'Set up and deploy'
age-keygen -o "$work/key" 2>/dev/null
./lms.sh init
expect '.env is private' "$(stat -c %a .env)" 600
sed -i "s|^SITE_DOMAIN=.*|SITE_DOMAIN=localhost|; s|^BACKUP_AGE_RECIPIENT=.*|BACKUP_AGE_RECIPIENT=$(age-keygen -y "$work/key")|" .env
# No LiveKit server answers there: passes are signed without one.
sed -i "s|^LIVEKIT_URL=.*|LIVEKIT_URL=wss://calls.example.test|; s|^LIVEKIT_API_KEY=.*|LIVEKIT_API_KEY=smoke|; s|^LIVEKIT_API_SECRET=.*|LIVEKIT_API_SECRET=$(openssl rand -hex 24)|" .env
./lms.sh deploy
./lms.sh status
printf '%s\n' "$EMAIL" 'Priya Menon' "$PASSWORD" | ./lms.sh create-admin

step 'Web and API over HTTPS'
expect 'ready' "$(status "$API/health/ready")" 200
expect 'http redirects' "$(status http://localhost/)" 308
expect 'home page' "$(status "$SITE/")" 200
expect 'deep link serves the app' "$(status "$SITE/admin/courses")" 200
expect 'missing asset' "$(status "$SITE/assets/nope.js")" 404
expect 'unknown API path' "$(status "$API/nope")" 404
curl -ksS -D "$work/headers" -o "$work/index.html" "$SITE/"
grep -qi '^content-security-policy: ' "$work/headers"
grep -qi '^strict-transport-security: ' "$work/headers"
grep -qi "^content-security-policy: .*connect-src 'self' wss://calls.example.test https://calls.example.test;" "$work/headers"
grep -qi '^permissions-policy: camera=(self), microphone=(self)' "$work/headers"
asset=$(grep -oE '/assets/[^"]+\.js' "$work/index.html" | head -n 1)
curl -ksS -D "$work/headers" -o /dev/null "$SITE$asset"
grep -qi '^cache-control: .*immutable' "$work/headers"
expect 'only web publishes ports' "$(docker ps --format '{{.Names}} {{.Ports}}' | grep -- '->' | grep -vc -- '-web-' || true)" 0

step 'Sign-in'
expect 'other origin refused' "$(login https://evil.example)" 403
expect 'login' "$(login)" 200
grep -q '__Host-lca_sid' "$work/cookies"
expect 'session works' "$(me)" 200
expect 'app role is not a superuser' "$(db "SELECT rolsuper FROM pg_roles WHERE rolname = 'lca_lms'")" f

step 'Lesson video'
# post <path> <json>: creates something and prints its id.
post() {
  curl -ksS --fail-with-body -b "$work/cookies" -X POST "$API$1" -H "Origin: $SITE" \
    -H 'Content-Type: application/json' -d "$2" | grep -oE '"id":"[0-9a-f-]{36}"' | head -n 1 | cut -d'"' -f4
}
course=$(post /admin/courses '{"title":"Smoke","slug":"smoke"}')
subject=$(post "/courses/$course/subjects" '{"title":"S"}')
chapter=$(post "/subjects/$subject/chapters" '{"title":"C"}')
lesson=$(post "/chapters/$chapter/lessons" '{"title":"L"}')
video=$API/chapters/$chapter/lessons/$lesson/video
{ printf '\0\0\0\030ftypisom'; head -c 5000000 /dev/urandom; } >"$work/video.mp4"
expect 'upload' "$(status -b "$work/cookies" -X PUT "$video?filename=smoke.mp4" -H "Origin: $SITE" \
  -H 'Content-Type: application/octet-stream' --data-binary "@$work/video.mp4")" 200
same_video() { curl -ksS -b "$work/cookies" "$video" | cmp - "$work/video.mp4" && echo same; }
expect 'plays back the same bytes' "$(same_video)" same
expect 'seeking' "$(status -b "$work/cookies" -H 'Range: bytes=100-199' "$video")" 206
expect 'not without signing in' "$(status "$video")" 401

step 'Live class in the app'
live=$(post "/courses/$course/live-classes" \
  "{\"title\":\"Live\",\"startsAt\":\"$(date -u -d '+1 hour' +%Y-%m-%dT%H:%M:%S.000Z)\",\"durationMinutes\":30}")
expect 'a pass for the video room' "$(status -b "$work/cookies" -X POST \
  "$API/courses/$course/live-classes/$live/join" -H "Origin: $SITE")" 200

step 'Back up, damage the data, restore'
./lms.sh backup
backup=$(find state/backups -name '*.dump.age' | sort | tail -n 1)
expect 'backup is encrypted' "$(head -c 21 "$backup")" 'age-encryption.org/v1'
./lms.sh check-backup "$backup" "$work/key"
db "UPDATE users SET full_name = 'Damaged'"
echo no | ./lms.sh restore "$backup" "$work/key" && exit 1
expect 'cancelled restore changes nothing' "$(db 'SELECT full_name FROM users')" Damaged
echo restore | ./lms.sh restore "$backup" "$work/key"
expect 'data is back' "$(db 'SELECT full_name FROM users')" 'Priya Menon'
expect 'restore signs everyone out' "$(me)" 401
expect 'login after restore' "$(login)" 200

step 'Readiness notices a dead dependency'
LCA_VERSION=none docker compose stop redis
sleep 3
expect 'not ready' "$(status "$API/health/ready")" 503
expect 'still alive' "$(status "$API/health")" 200
LCA_VERSION=none docker compose start --wait redis
sleep 3
expect 'ready again' "$(status "$API/health/ready")" 200
expect 'session survived the Redis restart' "$(me)" 200

step 'Second deploy, then roll back'
first=$(tail -n 1 state/versions)
git -c user.name=ci -c user.email=ci@example.test commit -q --allow-empty -m 'smoke test'
./lms.sh deploy
expect 'new version' "$(tail -n 1 state/versions)" "$(git rev-parse --short=12 HEAD)"
expect 'session survived the deploy' "$(me)" 200
expect 'video survived the deploy' "$(same_video)" same
./lms.sh rollback
expect 'rolled back' "$(tail -n 1 state/versions)" "$first"
expect 'ready after rollback' "$(status "$API/health/ready")" 200

printf '\nAll production checks passed.\n'
