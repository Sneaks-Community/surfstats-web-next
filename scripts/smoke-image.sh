#!/usr/bin/env bash
# Smoke-tests a built production image the way docker-compose.yml.example runs it: runtime-only
# configuration, a seeded MariaDB, a password-protected Valkey, then dependency outages, a restart,
# graceful shutdown and (with ROLLBACK_IMAGE) a rollback onto the same database and cache.
#
#   IMAGE=surfstats-web-next:test [ROLLBACK_IMAGE=ghcr.io/sneaks-community/surfstats-web-next:latest] scripts/smoke-image.sh
#   (SMOKE_LIMITS= skips the memory/CPU limits on Docker hosts that can't apply them)
#
# Needs docker, curl and `npm ci` (the seed runs tests/integration/fixtures.ts on the host).
set -euo pipefail

IMAGE=${IMAGE:?set IMAGE to the image to test}
ROLLBACK_IMAGE=${ROLLBACK_IMAGE:-}
RUN=surfstats-smoke-$$
NET=$RUN
DB=$RUN-db
VALKEY=$RUN-valkey
APP=$RUN-app
VALKEY_PASSWORD=smoke-valkey-pass
# The compose example's limits; SMOKE_LIMITS= drops them where Docker can't set cgroups (nested hosts).
LIMITS=${SMOKE_LIMITS---memory 512m --cpus 1}
FAILED=0

log() { printf '%s %s\n' "$(date -u +%H:%M:%S)" "$*"; }
pass() { log "PASS $*"; }
fail() { log "FAIL $*"; FAILED=1; }

# shellcheck disable=SC2329 # invoked by the EXIT trap
cleanup() {
  docker rm -f "$APP" "$APP-rollback" "$VALKEY" "$DB" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
}
trap cleanup EXIT

# Prints "<status> <seconds>"; status 000 when the request fails or times out.
probe() {
  curl -s -o /dev/null --max-time "${2:-15}" -H 'Sec-Fetch-Site: same-origin' -w '%{http_code} %{time_total}' "$BASE$1" || true
}

# Waits up to $3 seconds for $1 to answer $2; prints the seconds it took.
wait_for() {
  local start=$SECONDS
  while (( SECONDS - start < $3 )); do
    [[ $(probe "$1" 5) == "$2 "* ]] && { echo $((SECONDS - start)); return 0; }
    sleep 1
  done
  return 1
}

check() { # <label> <path> <status>
  local got; got=$(probe "$2")
  if [[ $got == "$3 "* ]]; then pass "$1: $2 -> ${got%% *} in ${got##* }s"; else fail "$1: $2 -> ${got%% *}, wanted $3"; fi
}

run_app() { # <container name> <image>
  # shellcheck disable=SC2086 # LIMITS is a list of flags
  docker run -d --name "$1" --network "$NET" -p 127.0.0.1::3000 \
    --security-opt no-new-privileges=true --cap-drop ALL $LIMITS \
    -e MYSQL_HOST="$DB" -e MYSQL_PORT=3306 -e MYSQL_USER=surfstats_ro -e MYSQL_PASSWORD=smoke-db-pass -e MYSQL_DATABASE=cksurf \
    -e VALKEY_URL="redis://$VALKEY:6379" -e VALKEY_PASSWORD="$VALKEY_PASSWORD" \
    -e NEXT_PUBLIC_SITE_URL=http://localhost:3000 -e ORG_NAME='Smoke Test Org' -e ORG_URL=https://example.org/ \
    "$2" >/dev/null
  BASE="http://$(docker port "$1" 3000 | head -1)"
}

log "Image: $IMAGE"
docker image inspect --format 'id {{.Id}} | revision {{with index .Config "Labels"}}{{index . "org.opencontainers.image.revision"}}{{else}}none{{end}} | digests {{.RepoDigests}}' "$IMAGE"

docker network create "$NET" >/dev/null
docker run -d --name "$DB" --network "$NET" -p 127.0.0.1::3306 -e MARIADB_ROOT_PASSWORD=smoke-root mariadb:11.4 >/dev/null
docker run -d --name "$VALKEY" --network "$NET" valkey/valkey:9-alpine \
  valkey-server --appendonly yes --requirepass "$VALKEY_PASSWORD" --maxmemory 256mb --maxmemory-policy allkeys-lru >/dev/null

log "Seeding the database"
DB_PORT=$(docker port "$DB" 3306 | head -1 | cut -d: -f2)
for _ in $(seq 60); do docker exec "$DB" healthcheck.sh --connect --innodb_initialized >/dev/null 2>&1 && break; sleep 1; done
MYSQL_HOST=127.0.0.1 MYSQL_PORT=$DB_PORT MYSQL_USER=root MYSQL_PASSWORD=smoke-root MYSQL_DATABASE=cksurf \
  node tests/integration/fixtures.ts
# The read-only account the README documents for production.
docker exec "$DB" mariadb -uroot -psmoke-root -e \
  "CREATE USER 'surfstats_ro'@'%' IDENTIFIED BY 'smoke-db-pass'; GRANT SELECT ON cksurf.* TO 'surfstats_ro'@'%';"

log "Starting the app"
run_app "$APP" "$IMAGE"
if t=$(wait_for /api/health 200 60); then pass "health answered after ${t}s"; else fail "health never answered"; docker logs "$APP" | tail -20; exit 1; fi
# Health checks no dependencies; ready means a page that needs the database and the cache.
if t=$(wait_for /maps/surf_fixture 200 60); then pass "ready (database-backed page) after ${t}s"; else fail "map page never answered 200"; fi

check "home" / 200
check "maps list" /maps 200
check "players list" /players 200
check "player profile" /players/STEAM_1:0:10000 200
check "records API" '/api/maps/surf_fixture/records?page=1' 200
check "unknown map" /maps/surf_nope 404
# Captured first: with pipefail, `grep -q` quitting early fails the pipe it reads from.
home=$(curl -s "$BASE/")
if [[ $home == *'Smoke Test Org'* ]]; then pass "runtime-only config: ORG_NAME reached the page"; else fail "runtime-only config: ORG_NAME missing from the home page"; fi
docker stats --no-stream --format 'memory after warm-up: {{.MemUsage}}' "$APP"

log "Valkey stopped"
docker stop "$VALKEY" >/dev/null
sleep 2
check "cache down serves 503" /maps 503
docker start "$VALKEY" >/dev/null
if t=$(wait_for /maps 200 60); then pass "recovered ${t}s after Valkey returned"; else fail "no recovery after Valkey returned"; fi

log "Valkey paused (connection open, no replies)"
docker pause "$VALKEY" >/dev/null
got=$(probe /players 20)
if [[ ${got%% *} != 200 && ${got%% *} != 000 ]] && awk -v t="${got##* }" 'BEGIN { exit !(t < 12) }'; then
  pass "silent cache answered ${got%% *} in ${got##* }s instead of hanging"
else
  fail "silent cache: /players -> ${got%% *} in ${got##* }s"
fi
docker unpause "$VALKEY" >/dev/null
if t=$(wait_for /players 200 60); then pass "recovered ${t}s after Valkey resumed"; else fail "no recovery after Valkey resumed"; fi

log "Database stopped"
docker stop "$DB" >/dev/null
# A sort nobody has requested yet, so the page is a cache miss that needs the database.
check "database down serves 503" '/api/maps/surf_fixture/records?page=1&sort=date&dir=asc' 503
docker start "$DB" >/dev/null
if t=$(wait_for '/api/maps/surf_fixture/records?page=1&sort=date&dir=asc' 200 90); then pass "recovered ${t}s after the database returned"; else fail "no recovery after the database returned"; fi

log "Restart"
docker restart "$APP" >/dev/null
BASE="http://$(docker port "$APP" 3000 | head -1)"
if t=$(wait_for /maps/surf_fixture 200 60); then pass "serving ${t}s after restart"; else fail "not serving after restart"; fi

log "Graceful shutdown"
start=$SECONDS
docker stop -t 30 "$APP" >/dev/null
code=$(docker inspect --format '{{.State.ExitCode}}' "$APP")
logs=$(docker logs "$APP" 2>&1)
if [[ $code == 0 && $logs == *'Cleanup complete'* ]]; then
  pass "stopped in $((SECONDS - start))s, exit 0, cleanup complete"
else
  fail "shutdown: exit $code after $((SECONDS - start))s"; docker logs "$APP" 2>&1 | tail -15
fi

if [[ -n $ROLLBACK_IMAGE ]]; then
  log "Rollback to $ROLLBACK_IMAGE on the same database and cache"
  if docker pull -q "$ROLLBACK_IMAGE" >/dev/null 2>&1 || docker image inspect "$ROLLBACK_IMAGE" >/dev/null 2>&1; then
    run_app "$APP-rollback" "$ROLLBACK_IMAGE"
    if t=$(wait_for /maps/surf_fixture 200 90); then pass "rollback image serving after ${t}s"; else fail "rollback image never served"; docker logs "$APP-rollback" 2>&1 | tail -15; fi
    check "rollback players list" /players 200
  else
    log "SKIP rollback: $ROLLBACK_IMAGE is not available"
  fi
fi

if (( FAILED == 0 )); then log "All smoke checks passed"; else log "Some smoke checks failed"; fi
exit "$FAILED"
