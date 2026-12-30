# shellcheck shell=bash
# Shared by tests/db/harness.sh, migrate.sh, equivalence.sh and gindex/gindex.sh (sourced, not
# run). The caller sets ROOT (the checkout), GRADLE_EXTRA (arguments for every Gradle call) and
# HTTP_PORT.
#
# A vendor is a file in tests/db/vendors. One with a container.image runs as a throwaway Docker
# container named uportal-dbh-<vendor> on its host.port; one without is served by uPortal-start's
# own HSQLDB server (hsqlStart), with the vendor's gradle.args (port, directory, HSQLDB version).

VENDOR_ARGS=()

prop() {  # prop <vendor> <key>: one value from tests/db/vendors/<vendor>.properties
    sed -n "s/^$2=//p" "tests/db/vendors/$1.properties" | tail -1
}

use_vendor() {  # use_vendor <vendor>: later gradle calls get the vendor's gradle.args
    VENDOR_ARGS=()
    if [ -n "$1" ]; then
        read -r -a VENDOR_ARGS <<< "$(prop "$1" gradle.args)"
    fi
}

gradle() {
    echo "+ ./gradlew $* ${VENDOR_ARGS[*]+"${VENDOR_ARGS[*]}"}"
    ./gradlew --no-daemon "$@" "${VENDOR_ARGS[@]+"${VENDOR_ARGS[@]}"}" "${GRADLE_EXTRA[@]+"${GRADLE_EXTRA[@]}"}"
}

# The Playwright reporter option of the harness and G-migrate runs: the list reporter prints a
# line for every passing test, which buries the failures in a CI job log. On CI (CI is set) the
# dot reporter prints a character per test and the failures at the end, and the github reporter
# adds an annotation for each; locally the list reporter shows each test as it runs.
playwright_reporter() {
    if [ -n "${CI:-}" ]; then echo "--reporter=dot,github"; else echo "--reporter=list"; fi
}

container_name() {
    echo "uportal-dbh-$1"
}

hsql_database_dir() {  # the HSQLDB directory of the current vendor (see use_vendor)
    local arg dir=.gradle/hsqldb
    for arg in "${VENDOR_ARGS[@]+"${VENDOR_ARGS[@]}"}"; do
        case "$arg" in -PhsqlDatabaseDir=*) dir="${arg#-PhsqlDatabaseDir=}" ;; esac
    done
    echo "$dir"
}

start_database() {  # start_database <vendor>: a fresh, empty database
    local vendor="$1" image port env args hostport container start
    image=$(prop "$vendor" container.image)
    use_vendor "$vendor"
    if [ -z "$image" ]; then
        # HSQLDB: start from an empty database directory so object names repeat
        rm -rf "$(hsql_database_dir)"
        gradle hsqlStart || return 1
        return 0
    fi
    port=$(prop "$vendor" container.port)
    env=$(prop "$vendor" container.env)
    args=$(prop "$vendor" container.args)
    hostport=$(prop "$vendor" host.port)
    container=$(container_name "$vendor")
    local envargs=() kv
    for kv in $env; do envargs+=(-e "$kv"); done
    # SQL Server 2025 crashes in some starts, before it opens a database. The same container
    # mostly crashes again when it is started again, and a new one mostly starts (docs/db-upgrade-harness.md)
    for start in 1 2 3; do
        docker rm -f "$container" > /dev/null 2>&1 || true
        # shellcheck disable=SC2086
        docker run -d --name "$container" -p "$hostport:$port" "${envargs[@]}" "$image" $args > /dev/null || return 1
        if keeps_running "$container"; then
            echo "Started $image as $container on port $hostport"
            return 0
        fi
        echo "WARNING: $container stopped right after start $start of 3"
        container_report "$vendor"
        github_annotation warning "$vendor: the database stopped right after its start" \
            "Start $start of 3 of $container. The log of this step has its last state and output."
    done
    docker rm -f "$container" > /dev/null 2>&1 || true
    echo "$container stopped after each of 3 starts" >&2
    return 1
}

keeps_running() {  # keeps_running <container>: whether it still runs after CONTAINER_WATCH_SECONDS (10)
    local second running
    for ((second = 0; second < ${CONTAINER_WATCH_SECONDS:-10}; second++)); do
        sleep 1
        # Asked again when docker gives no answer
        running=$(docker inspect -f '{{.State.Running}}' "$1" 2>/dev/null) ||
            running=$(docker inspect -f '{{.State.Running}}' "$1" 2>/dev/null)
        [ "$running" = true ] || return 1
    done
}

container_report() {  # container_report <vendor>: state, and first and last log lines, of its container
    local container log
    [ -n "$(prop "$1" container.image)" ] || return 0
    container=$(container_name "$1")
    docker inspect -f "$container: {{.State.Status}}, exit code {{.State.ExitCode}}, OOM killed {{.State.OOMKilled}}" \
        "$container" 2>/dev/null || { echo "$container: no such container"; return 0; }
    # A crash gives its reason first, and what follows can be long
    log=$(docker logs "$container" 2>&1 | cut -c1-200)
    if [ "$(wc -l <<< "$log")" -le 35 ]; then
        echo "$log"
    else
        head -n 20 <<< "$log"
        echo "[...]"
        tail -n 15 <<< "$log"
    fi
}

stop_database() {  # stop_database <vendor>
    local vendor="$1"
    use_vendor "$vendor"
    if [ -z "$(prop "$vendor" container.image)" ]; then
        gradle hsqlStop || true
    else
        docker rm -f "$(container_name "$vendor")" > /dev/null 2>&1 || true
        echo "Removed $(container_name "$vendor")"
    fi
}

stop_own_tomcat() {  # stop_own_tomcat <vendor>
    # tomcatStop can leave the JVM running (MOD-I53); only ever touch this checkout's Tomcat.
    use_vendor "$1"
    gradle -PdbVendor="$1" tomcatStop || true
    local base="$ROOT/.gradle/tomcat"
    for _ in 1 2 3 4 5 6 7 8 9 10; do
        pgrep -f -- "-Dcatalina.base=$base " > /dev/null || return 0
        sleep 3
    done
    echo "Tomcat in $base did not exit after tomcatStop; sending SIGTERM"
    pkill -f -- "-Dcatalina.base=$base " || true
}

start_portal() {  # start_portal <vendor>: start Tomcat on the vendor's database and wait for uPortal
    local url="http://localhost:$HTTP_PORT/uPortal/" log="$ROOT/.gradle/tomcat/logs/portal/portal.log" offset=0
    use_vendor "$1"
    [ ! -f "$log" ] || offset=$(wc -c < "$log" | tr -d ' ')
    gradle -PdbVendor="$1" tomcatStart || return 1
    for _ in $(seq 1 60); do
        if curl -s -o /dev/null -w "%{http_code}" "$url" | grep -qE "200|302"; then
            echo "uPortal is up at $url against $1"
            # A page rendered before a portlet has registered breaks that portlet until Tomcat restarts
            "$ROOT/.github/scripts/wait-for-portlets.sh" "$ROOT/.gradle/tomcat" "$offset" && return 0
            stop_own_tomcat "$1"
            return 1
        fi
        sleep 5
    done
    echo "uPortal did not answer at $url" >&2
    stop_own_tomcat "$1"
    return 1
}

# Database connections (MOD-I190): how many the portal and the bundled portlets hold at once, against
# the server's max_connections less 10 for admin and monitoring tools (docs/connection-budget.md).
# Report only: uPortal-start sets no connection budget yet.
CONNECTION_LIMIT=

start_connection_sampler() {  # start_connection_sampler <container> <file>: count client connections every second
    local container="$1" file="$2" max
    : > "$file"
    max=$(docker exec "$container" psql -U uportal -d uportal -Atc "show max_connections" 2>/dev/null)
    CONNECTION_LIMIT=
    if [ -n "$max" ]; then CONNECTION_LIMIT=$((max - 10)); fi
    (
        while :; do
            n=$(docker exec "$container" psql -U uportal -d uportal -Atc \
                "select count(*) from pg_stat_activity where backend_type = 'client backend' and pid <> pg_backend_pid()" \
                2>/dev/null) && echo "$(date -u +%H:%M:%S) $n" >> "$file"
            sleep 1
        done
    ) &
    SAMPLER_PID=$!
}

stop_connection_sampler() {  # stop_connection_sampler <file> <label>: report the peak
    local file="$1" label="$2" peak samples
    kill "$SAMPLER_PID" 2>/dev/null; wait "$SAMPLER_PID" 2>/dev/null
    samples=$(wc -l < "$file")
    peak=$(awk 'BEGIN { m = 0 } $2 > m { m = $2; t = $1 } END { print m " at " t }' "$file")
    echo "Database connections ($label): peak ${peak:-0}, $samples samples," \
        "server max_connections less 10: ${CONNECTION_LIMIT:-unknown}"
    if [ -n "$CONNECTION_LIMIT" ] && [ "${peak%% *}" -gt "$CONNECTION_LIMIT" ]; then
        github_annotation warning "$label: database connections near the server's limit" \
            "Peak ${peak} connections, max_connections less 10 is $CONNECTION_LIMIT (docs/connection-budget.md)"
    fi
}

github_annotation() {  # github_annotation <level> <title> <text>: on GitHub Actions only
    [ "${GITHUB_ACTIONS:-}" = true ] || return 0
    local title="$2" text="$3"
    # A property value also ends at ',' and ':'
    title=${title//'%'/'%25'}; title=${title//$'\r'/'%0D'}; title=${title//$'\n'/'%0A'}
    title=${title//':'/'%3A'}; title=${title//','/'%2C'}
    text=${text//'%'/'%25'}; text=${text//$'\r'/'%0D'}; text=${text//$'\n'/'%0A'}
    echo "::$1 title=$title::$text"
}

tomcat_errors() {  # the distinct database and schema errors in this checkout's Tomcat logs
    grep -rhE 'ERROR|SEVERE|Exception' "$ROOT/.gradle/tomcat/logs" 2>/dev/null |
        grep -iE 'dialect|schema|deadlock|table|hibernate|sql' | sed -E 's/^[0-9: ,.-]+//' |
        cut -c1-300 | sort | uniq -c | sort -rn | head -n 15
}

failed_specs() {  # the failure summary at the end of a Playwright log (list, dot and line reporters print it alike)
    sed -n '/^  [0-9]* failed/,$p' "$1" | head -n 40
}

# Phase times. These scripts run as one workflow step, so the step list shows only their total.
# A phase is a log group (GitHub Actions folds it) that ends with a line giving the seconds it
# took; phase_summary lists every phase at the end, in the log, in the job summary and as a notice
# annotation. Locally a phase is a "====" heading. The scripts' behaviour does not depend on any of
# it.
TIMINGS=()
PHASE_TITLE=
PHASE_STARTED=0
PHASE_OPEN=false

phase_begin() {  # phase_begin <title>
    PHASE_TITLE="$1"
    PHASE_STARTED=$SECONDS
    PHASE_OPEN=true
    if [ "${GITHUB_ACTIONS:-}" = true ]; then echo "::group::$1"; else echo "==== $1"; fi
}

phase_end() {  # phase_end <status>: close the phase, print how long it took, remember it
    local status="${1:-0}" took=$(( SECONDS - PHASE_STARTED )) result=ok
    [ "$PHASE_OPEN" = true ] || return 0
    PHASE_OPEN=false
    [ "$status" -eq 0 ] || result=FAILED
    if [ "${GITHUB_ACTIONS:-}" = true ]; then echo "::endgroup::"; fi
    echo "---- $PHASE_TITLE: ${took}s, $result"
    TIMINGS+=("$(printf '%-58s %5ss  %s' "$PHASE_TITLE" "$took" "$result")")
}

phase_next() {  # phase_next <title>: end the open phase, if any, and start the next one
    phase_end 0
    phase_begin "$1"
}

timed() {  # timed <title> <command...>: run a command as one phase and return its status
    local title="$1" status
    shift
    phase_begin "$title"
    "$@"
    status=$?
    phase_end "$status"
    return "$status"
}

phase_summary() {  # phase_summary <title>: every phase's time, in the log, the GitHub job summary and a notice
    [ ${#TIMINGS[@]} -gt 0 ] || return 0
    echo "==== $1"
    printf '%s\n' "${TIMINGS[@]}"
    if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
        { echo "### $1"; echo; echo '```'; printf '%s\n' "${TIMINGS[@]}"; echo '```'; echo; } >> "$GITHUB_STEP_SUMMARY"
    fi
    # The API doesn't return job summaries, but it does return the annotations of a job
    github_annotation notice "$1" "$(printf '%s\n' "${TIMINGS[@]}")"
}
