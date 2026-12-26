#!/usr/bin/env bash
#
# Checks what the shipped etc/tomcat/conf/server.xml does when Tomcat gets SIGTERM, as from
# `docker stop`, Kubernetes or ECS (docs/faster-setup.md, "Stop"):
#   - a running request gets its answer, though it takes longer than Tomcat's own 2 s
#   - the port refuses new connections meanwhile, so a load balancer sends them elsewhere
#   - without a running request, the stop takes no longer than before
#
#   tests/stop/graceful-stop.sh [Tomcat]      default: the one that tomcatInstall installed
#
# It needs no portal: it starts that Tomcat with a directory of its own (CATALINA_BASE), the shipped
# server.xml and a webapp with one slow page. It takes about 15 s.
#
# Environment: STOP_HTTP_PORT (18180), STOP_SHUTDOWN_PORT (18105)
#
set -uo pipefail

cd "$(dirname "$0")/../.." || exit 2
HOME_DIR=$(cd "${1:-.gradle/tomcat}" && pwd) || exit 2
PORT=${STOP_HTTP_PORT:-18180}
SHUTDOWN_PORT=${STOP_SHUTDOWN_PORT:-18105}
URL="http://127.0.0.1:$PORT"
BASE=$(mktemp -d)
PID=
FAILED=0

cleanup() {
    [ -n "$PID" ] && kill -9 "$PID" 2> /dev/null
    rm -rf "$BASE"
}
trap cleanup EXIT

fail() { echo "FAILED: $1" >&2; FAILED=1; }
now() { echo $(($(date +%s%N) / 1000000)); }

mkdir -p "$BASE"/{logs,temp,work,portal,webapps/ROOT}
cp -R "$HOME_DIR/conf" "$BASE/conf"
sed -e "s/@tomcatHttpPort@/$PORT/" -e "s/@tomcatShutdownPort@/$SHUTDOWN_PORT/" \
    etc/tomcat/conf/server.xml > "$BASE/conf/server.xml"
cat > "$BASE/webapps/ROOT/slow.jsp" << 'JSP'
<%@page session="false"%><% Thread.sleep(Long.parseLong(request.getParameter("ms"))); %>answered
JSP

start() {
    CATALINA_HOME="$HOME_DIR" CATALINA_BASE="$BASE" CATALINA_PID="$BASE/pid" PORTAL_HOME="$BASE/portal" \
        "$HOME_DIR/bin/catalina.sh" start > "$BASE/start.log" 2>&1
    PID=$(cat "$BASE/pid")
    for _ in $(seq 300); do
        # Also compiles the page, so that later requests take only their own time
        [ "$(curl -s -m 20 "$URL/slow.jsp?ms=0" | tr -d '\n')" = answered ] && return 0
        kill -0 "$PID" 2> /dev/null || break
        sleep 0.2
    done
    cat "$BASE/start.log" "$BASE/logs/catalina.out" >&2
    echo "FAILED: Tomcat doesn't start" >&2
    exit 1
}

wait_for_exit() {  # wait_for_exit <seconds>
    for _ in $(seq $(($1 * 10))); do
        kill -0 "$PID" 2> /dev/null || { PID=; return 0; }
        sleep 0.1
    done
    fail "Tomcat still runs $1 s after SIGTERM"
    kill -9 "$PID"
    PID=
}

echo "A stop while a request of 5 s runs"
start
curl -s -m 60 -w ' %{http_code}' -o "$BASE/answer" "$URL/slow.jsp?ms=5000" > "$BASE/status" &
REQUEST=$!
sleep 1
T0=$(now)
kill -TERM "$PID"
sleep 1
curl -s -m 5 -o /dev/null "$URL/slow.jsp?ms=0"
CODE=$?
# 7: curl couldn't connect
[ "$CODE" = 7 ] || fail "a new connection 1 s after SIGTERM ended with curl's exit code $CODE, expected 7 (refused)"
wait "$REQUEST"
[ "$(tr -d '\n' < "$BASE/answer") $(cat "$BASE/status")" = "answered  200" ] ||
    fail "the running request got '$(cat "$BASE/answer" 2> /dev/null)', status$(cat "$BASE/status")"
wait_for_exit 20
echo "  Tomcat ended $(($(now) - T0)) ms after SIGTERM"

echo "A stop without a request"
start
T0=$(now)
kill -TERM "$PID"
wait_for_exit 20
TOOK=$(($(now) - T0))
echo "  Tomcat ended $TOOK ms after SIGTERM"
[ "$TOOK" -lt 5000 ] || fail "a stop without a request took $TOOK ms, expected less than 5000"

[ "$FAILED" = 0 ] && echo "Passed"
exit "$FAILED"
