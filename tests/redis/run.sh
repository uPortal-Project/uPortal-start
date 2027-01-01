#!/usr/bin/env bash
# Tests a portal that keeps its sessions in Redis or Valkey. See docs/redis-sessions.md.
#
#   tests/redis/run.sh <valkey|redis> [part...]
#
#   core     sign-in, sign-out, changes that the session keeps, the timeout (sessions.spec.ts)
#   nightly  the slower tests of the same (sessions-nightly.spec.ts)
#   specs    the specs of the suite that depend on the session
#   restart  the portal restarts, and people are still signed in
#   outage   the server goes away and comes back
#   tls      core again, with a server that takes only TLS, a client certificate and a user
#   nodes    a second portal on port 8180 shares the sessions
#   cas      sign-in with CAS, and the attributes that it sends. Starts CAS
#
# Without a part, all of them run. With AUTH_MODE=cas and CAS running, core signs in with CAS too.
# Needs Docker, an initialized portal (portalInit) with its HSQLDB, and npm's packages. Tomcat must
# be down. It is down again at the end, and the portal keeps its sessions in memory again. The logs
# are in build/redis.
set -euo pipefail
cd "$(dirname "$0")/../.."

server="${1:-}"
image=$(sed -n "s/^$server\.image=//p" tests/redis/servers.properties)
[ -n "$server" ] && [ -n "$image" ] || { sed -n '2,19p' "$0"; exit 2; }
shift
[ $# -gt 0 ] || set -- core nightly specs restart outage tls nodes cas

container=uportal-sessions
tls_container=uportal-sessions-tls
tomcat=.gradle/tomcat
node_b=.gradle/tomcat-b
export REDIS_PORT="${REDIS_PORT:-6399}"
export SESSION_STORE=redis
export REDIS_CONTROL_URL=http://127.0.0.1:6400/
out=build/redis
mkdir -p "$out"

# The suite's specs that depend on what the session keeps. Those of Snooper, Bookmarks, SQL Query and
# the Attribute Swapper check that these work with Redis.
specs=(
    tests/api
    tests/ux/auth
    tests/ux/smoke
    tests/ux/portlets/bookmarks.spec.ts
    tests/ux/portlets/calendar.spec.ts
    tests/ux/portlets/snooper.spec.ts
    tests/ux/admin/attribute-swapper.spec.ts
    tests/ux/admin/portlet-administration.spec.ts
    tests/ux/admin/sql-query.spec.ts
)

log() { echo "[$(date -u +%H:%M:%S)] $*"; }

wait_for_portal() {  # wait_for_portal <tomcat directory> <port> <size of portal.log before the start>
    for _ in $(seq 1 90); do
        case "$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:$2/uPortal/" || true)" in
            200 | 302)
                .github/scripts/wait-for-portlets.sh "$1" "$3"
                return
                ;;
        esac
        sleep 1
    done
    echo "The portal on port $2 didn't answer" >&2
    return 1
}

log_size() { wc -c < "$1/logs/portal/portal.log" 2> /dev/null || echo 0; }

start_portal() {
    local size
    size=$(log_size "$tomcat")
    ./gradlew -q tomcatStart
    wait_for_portal "$tomcat" 8080 "$size"
}

catalina() {  # catalina <start|stop>: the second portal
    CATALINA_HOME="$PWD/$node_b" CATALINA_BASE="$PWD/$node_b" PORTAL_HOME="$PWD/$node_b/portal" \
        "$node_b/bin/catalina.sh" "$1" > "$out/node-b-$1.log" 2>&1
}

failed=()
playwright() {  # playwright <name> <arguments...>: a failure ends the run only after the other parts
    local name="$1"
    shift
    log "Playwright: $name"
    # One worker: specs here stop Redis, or count what the portal keeps
    PLAYWRIGHT_HTML_OUTPUT_DIR="$PWD/playwright-report/redis-$name" \
        npx playwright test --config=tests/uportal-pw.config.ts --workers="${workers:-1}" \
        --output="$PWD/test-results/redis-$name" "$@" || failed+=("$name")
}

cas() {  # cas <compose arguments...>
    docker compose --file docker/cas/compose.yaml --project-name uportal-cas-redis "$@"
}

control=
start_control() {  # start_control <container>: control.mjs for this server, in place of the last one
    if [ -n "$control" ]; then
        kill "$control"
        wait "$control" || true
    fi
    node tests/redis/control.mjs "$1" >> "$out/control.log" 2>&1 &
    control=$!
    curl -sf --retry 30 --retry-delay 1 --retry-all-errors -o /dev/null -X POST "${REDIS_CONTROL_URL}start"
}

cas_started=
cleanup() {
    status=$?
    [ ! -d "$node_b" ] || catalina stop || true
    ./gradlew -q tomcatStop || true
    if [ -n "$cas_started" ]; then
        cas logs --no-color > "$out/cas.log" 2>&1 || true
        cas down || true
        ./gradlew -q tomcatConfig || true
    fi
    tests/redis/configure.sh "$tomcat" off || true
    [ -z "$control" ] || kill "$control" 2> /dev/null || true
    for name in "$container" "$tls_container"; do
        docker logs "$name" > "$out/$name.log" 2>&1 || true
        docker rm -f -v "$name" > /dev/null 2>&1 || true
    done
    exit "$status"
}

if [ -n "$(docker ps -aq --filter "name=^$container")" ]; then
    echo "A container $container* of another run exists. Remove it first" >&2
    exit 1
fi
trap cleanup EXIT
log "Starting $image"
docker run -d --name "$container" -p "127.0.0.1:$REDIS_PORT:6379" "$image" > /dev/null
start_control "$container"
tests/redis/configure.sh "$tomcat"
start_portal

for part in "$@"; do
    log "== $part"
    case "$part" in
        core) playwright core tests/redis/sessions.spec.ts ;;
        nightly) playwright nightly tests/redis/sessions-nightly.spec.ts ;;
        specs) workers=2 playwright specs "${specs[@]}" ;;
        restart)
            REDIS_RESTART=before playwright restart-before tests/redis/restart.spec.ts tests/redis/skin-restart.spec.ts
            ./gradlew -q tomcatStop
            start_portal
            REDIS_RESTART=after playwright restart-after tests/redis/restart.spec.ts tests/redis/skin-restart.spec.ts
            ;;
        outage) playwright outage tests/redis/outage.spec.ts ;;
        tls)
            rm -rf "$out/tls"
            tests/redis/certificates.sh "$out/tls"
            # --port 0 closes the port without TLS
            docker run -d --name "$tls_container" -p 127.0.0.1:6398:6379 -v "$PWD/$out/tls:/tls:ro" \
                "$image" "$server-server" --port 0 --tls-port 6379 --tls-auth-clients yes \
                --tls-cert-file /tls/server.crt --tls-key-file /tls/server.key \
                --tls-ca-cert-file /tls/ca.crt \
                --user default off --user portal on '>test-only' '~*' '&*' +@all > /dev/null
            REDIS_CLI_ARGS="--tls --cacert /tls/ca.crt --cert /tls/portal.crt --key /tls/portal.key --user portal --pass test-only --no-auth-warning" \
                start_control "$tls_container"
            ./gradlew -q tomcatStop
            REDIS_PORT=6398 REDIS_TLS="$PWD/$out/tls" tests/redis/configure.sh "$tomcat"
            start_portal
            playwright tls tests/redis/sessions.spec.ts
            ./gradlew -q tomcatStop
            start_control "$container"
            tests/redis/configure.sh "$tomcat"
            start_portal
            ;;
        nodes)
            # A copy of the first portal, with the same database and other ports
            rm -rf "$node_b"
            mkdir -p "$node_b/logs" "$node_b/temp" "$node_b/work"
            tar -C "$tomcat" --exclude=./logs --exclude=./temp --exclude=./work -cf - . | tar -C "$node_b" -xf -
            sed -i -e 's/port="8080"/port="8180"/' -e 's/<Server port="8005"/<Server port="8105"/' \
                "$node_b/conf/server.xml"
            catalina start
            wait_for_portal "$node_b" 8180 0
            NODE_B_URL=http://localhost:8180/uPortal/ playwright nodes tests/redis/nodes.spec.ts
            catalina stop
            ;;
        cas)
            cas_started=true
            cas up --detach --wait
            ./gradlew -q tomcatStop
            ./gradlew -q -PauthMode=cas tomcatConfig
            tests/redis/configure.sh "$tomcat"
            # As in tests/directory/configure.sh
            cat >> "$tomcat/portal/uPortal.properties" << 'P'
org.apereo.portal.security.cas.assertion.copyAttributesToUserAttributes=true
org.apereo.portal.security.oauth.IdTokenFactory.customClaims=badge,eduPersonAffiliation,employeeType
P
            start_portal
            AUTH_MODE=cas playwright cas tests/ux/auth/cas-sign-in.spec.ts
            # The same CAS with people who have attributes
            cas --file tests/directory/cas/compose.yaml up --detach --wait
            AUTH_MODE=cas playwright cas-attributes tests/redis/cas-sessions.spec.ts
            ;;
        *) echo "Unknown part $part" >&2; exit 2 ;;
    esac
done
if [ ${#failed[@]} -gt 0 ]; then
    log "FAILED with $server: ${failed[*]}"
    exit 1
fi
log "OK: $server"
