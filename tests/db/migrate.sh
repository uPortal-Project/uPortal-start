#!/usr/bin/env bash
#
# Copy-migration check (G-migrate, MOD-D11/MOD-D25). See "Copy migration" in
# docs/db-upgrade-harness.md.
#
# For one source and one target vendor (files in tests/db/vendors):
#   1. start both databases (throwaway containers, or uPortal-start's HSQLDB server);
#   2. source: deploy uPortal 5.17 (OLD_UPORTAL_VERSION) and every overlay for it, dataInit, start the
#      portal and let four users use it, so it holds a used 5.17 portal's data (events, layouts,
#      portlet lists, the tables that Bookmarks, Feedback and Notification create on first start).
#      dbSeed adds rows to the tables that this leaves empty, such as those of the statistics;
#   3. target: deploy the build under test for it, dataInit, start the portal once (MOD-I92: those
#      portlet tables must exist before the copy) and stop it;
#   4. ./gradlew dbMigrate -PsourceDbVendor=<source> -PtargetDbVendor=<target>
#      -PdbMigrateClearTarget -PdbMigrateTargetProfile=6.0 -PdbMigrateSourceZone=UTC, which copies,
#      positions the generators and verifies every table; the same again must be refused. The copy
#      must then have those rows and the schema of the 6.0 baseline, with every generator above the ids
#      in use;
#   5. with --playwright: start the portal on the migrated target and run the whole Playwright suite
#      (needs `npx playwright install chromium`).
#
# With --raw-events, step 4 copies the raw events in two runs, as a large site does (PostgreSQL and
# MariaDB only): `recent` with everything else, then `older` twice, first as if the target's portal
# had purged up to an hour ago (a short purgeDelay, so nothing is left to copy) and then as if it
# keeps events for longer.
#
#   tests/db/migrate.sh [--playwright] [--raw-events] [--keep] <source> <target> [-- <extra Gradle arguments>]
#
# Environment:
#   OLD_UPORTAL_VERSION   the 5.17 release that fills the source (default 5.17.9)
#
# Needs Docker, `npm ci`, and the uPortal build (uPortalVersion) including uPortal-db-migrate.
# Everything a run produces is in build/db-migrate/ (the tool's JSON report) and
# build/db-migrate/<source>-to-<target>/ (logs, Playwright output).
# Exit status: 0 when every step passed, 1 otherwise.
#
set -uo pipefail

cd "$(dirname "$0")/../.." || exit 1
ROOT=$(pwd)

PLAYWRIGHT=false
RAW_EVENTS=false
KEEP=false
VENDORS=()
GRADLE_EXTRA=()
while [ $# -gt 0 ]; do
    case "$1" in
        --playwright) PLAYWRIGHT=true ;;
        --raw-events) RAW_EVENTS=true ;;
        --keep) KEEP=true ;;
        --) shift; GRADLE_EXTRA=("$@"); break ;;
        -h|--help) sed -n '2,/^[^#]/{/^#/p}' "$0"; exit 0 ;;
        -*) echo "Unknown option: $1" >&2; exit 2 ;;
        *) VENDORS+=("$1") ;;
    esac
    shift
done
if [ ${#VENDORS[@]} -ne 2 ]; then
    echo "Usage: $0 [--playwright] [--raw-events] [--keep] <source> <target> [-- <gradle args>]" >&2
    exit 2
fi
SOURCE=${VENDORS[0]}
TARGET=${VENDORS[1]}
for v in "$SOURCE" "$TARGET"; do
    if [ ! -f "tests/db/vendors/$v.properties" ]; then
        echo "Unknown vendor $v; vendors: $(cd tests/db/vendors && ls ./*.properties | sed 's#^\./##; s/\.properties$//' | tr '\n' ' ')" >&2
        exit 2
    fi
done
if [ "$SOURCE" = "$TARGET" ]; then
    echo "Source and target must be different databases" >&2
    exit 2
fi

if [ "$RAW_EVENTS" = true ]; then
    for v in "$SOURCE" "$TARGET"; do
        case "$v" in
            postgres-*|mariadb-*) ;;
            *) echo "--raw-events needs PostgreSQL or MariaDB on both sides, not $v" >&2; exit 2 ;;
        esac
    done
fi

for arg in "${GRADLE_EXTRA[@]+"${GRADLE_EXTRA[@]}"}"; do
    case "$arg" in
        -PuPortalVersion=*)
            echo "This argument would also replace 5.17. Set uPortalVersion in gradle.properties for the build under test, or OLD_UPORTAL_VERSION." >&2
            exit 2 ;;
    esac
done

HTTP_PORT=8080
for arg in "${GRADLE_EXTRA[@]+"${GRADLE_EXTRA[@]}"}"; do
    case "$arg" in -PtomcatHttpPort=*) HTTP_PORT="${arg#-PtomcatHttpPort=}" ;; esac
done

# shellcheck source=tests/db/lib.sh
. tests/db/lib.sh

OLD=${OLD_UPORTAL_VERSION:-5.17.9}
# 5.17 stores some timestamps as the clock time of its JVM
export TZ=UTC

PAIR="$SOURCE-to-$TARGET"
OUT="build/db-migrate/$PAIR"
mkdir -p "$OUT"
FAILED_STEP=
FAILED_LOG=

step() {  # step <name> <log> <command...>: run, log, time (see phase_begin); remember the first failure
    local name="$1" log="$OUT/$2" status
    shift 2
    phase_begin "$name"
    "$@" 2>&1 | tee "$log"
    status=${PIPESTATUS[0]}
    phase_end "$status"
    if [ "$status" -ne 0 ] && [ -z "$FAILED_STEP" ]; then FAILED_STEP=$name; FAILED_LOG=$log; fi
    return "$status"
}

deploy_and_init() {  # deploy_and_init <vendor> [Gradle arguments]: every overlay against the vendor's database
    local vendor="$1"
    shift
    use_vendor "$vendor"
    gradle -PdbVendor="$vendor" "$@" tomcatInstall tomcatDeploy dbWait dbSetup dataInit
}

start_and_stop_portal() {  # MOD-I92: the first start creates the remaining portlet tables
    start_portal "$1" || return 1
    stop_own_tomcat "$1"
}

run_specs() {  # run_specs <vendor> <output dir> [spec paths]: Playwright against the running portal
    local vendor="$1" output="$2" status
    shift 2
    start_portal "$vendor" || return 1
    PORTAL_BASE_URL="http://localhost:$HTTP_PORT/uPortal/" npx playwright test \
        --config=tests/uportal-pw.config.ts "$@" "$(playwright_reporter)" --output="$output"
    status=$?
    stop_own_tomcat "$vendor"
    return $status
}

use_copy() {  # the users find their tabs in the target, and the pages that list seeded rows open
    COPIED_DATA=true run_specs "$TARGET" "$OUT/target-copied-data" tests/db/migrate/copied-data.spec.ts
}

use_old_portal() {  # use_old_portal <vendor>: what the source's users did. The specs need a 6.0 portal
    local vendor="$1" user jar status=0
    start_portal "$vendor" || return 1
    for user in student faculty staff admin; do
        jar=$(mktemp)
        use_as "$user" "$jar" || { echo "$user could not use the portal" >&2; status=1; }
        rm -f "$jar"
        # The raw events are split by time later
        sleep 2
    done
    stop_own_tomcat "$vendor"
    return $status
}

use_as() {  # use_as <user> <cookie file>: sign in, look at pages, add a tab and a portlet list, sign out
    local url="http://localhost:$HTTP_PORT/uPortal" page
    ask() { curl -sS -L --fail -o /dev/null -b "$COOKIES" -c "$COOKIES" "$@"; }
    local COOKIES="$2"
    ask "$url/Login?userName=$1&password=$1" || return 1
    for page in "/" "/p/bookmarks/max/render.uP" "/p/search/max/render.uP" "/api/v4-3/dlm/layout.json"; do
        ask "$url$page" || return 1
    done
    ask --data-urlencode "tabName=Tab of $1" --data "widths%5B%5D=50&widths%5B%5D=50" "$url/api/layout?action=addTab" &&
        ask -H 'Content-Type: application/json' --data '{"name":"list-of-'"$1"'","items":[]}' "$url/api/portlet-list/" &&
        ask "$url/Logout"
}

# SQL Server's columns of 5.17 keep windows-1252 only (MOD-I196), and an event of HSQLDB has at most
# 10,000 characters
SEED_ARGS=()
case "$SOURCE" in
    sqlserver-*) SEED_ARGS=(-PdbSeedCharset=windows-1252) ;;
    hsqldb*) SEED_ARGS=(-PdbSeedLength=9000) ;;
esac

seed_source() {  # rows for the tables that the short use of the portal leaves empty
    use_vendor "$SOURCE"
    gradle -PdbVendor="$SOURCE" "${SEED_ARGS[@]+"${SEED_ARGS[@]}"}" dbSeed
}

# The target's portal starts after the source's has stopped here, the other way round than at a site.
# To the copy tool that looks like a target in use, so its first run has --discard-target-changes
migrate() {  # migrate <gradle arguments>
    # Only the two vendor files matter here: the source's gradle.args (e.g. its HSQLDB port) must
    # not leak into the target's settings
    use_vendor ''
    # A copy into 6.0 converts the timestamps 5.17 stored as the JVM's clock time to UTC, from the
    # source portal's zone (MOD-I141), which is the TZ of this script
    gradle dbMigrate -PsourceDbVendor="$SOURCE" -PtargetDbVendor="$TARGET" \
        -PdbMigrateTargetProfile=6.0 -PdbMigrateSourceZone=UTC "$@"
}

dbsql() {  # dbsql <vendor> <sql>: run it in the vendor's container and print the values
    case "$1" in
        postgres-*) docker exec -e PGPASSWORD=uportal "$(container_name "$1")" \
            psql -U uportal -d uportal -AtqX -v ON_ERROR_STOP=1 -c "$2" ;;
        *) docker exec -e MYSQL_PWD=uportal "$(container_name "$1")" mariadb -u uportal -D uportal -N -B -e "$2" ;;
    esac
}

raw_events_status() {  # raw_events_status <vendor> <type> <date>: how far the aggregator or the purge got
    dbsql "$1" "DELETE FROM up_event_aggr_status WHERE processing_type = '$2'" &&
        dbsql "$1" "INSERT INTO up_event_aggr_status (id, entity_version, processing_type, last_event_date)
            VALUES ($([ "$2" = PURGING ] && echo 900001 || echo 900002), 0, '$2', '$3')"
}

expect_raw_events() {  # expect_raw_events <count> <when>: how many the target holds
    local n
    n=$(dbsql "$TARGET" "SELECT COUNT(*) FROM up_raw_events") || return 1
    echo "Raw events in the target $2: $n, expected $1"
    [ "$n" = "$1" ]
}

migrate_raw_events_apart() {
    # The aggregator's position in the middle of the events that the users left, so that both
    # runs have some, whatever the portal had counted when it stopped
    local all recent middle purged long_ago older
    all=$(dbsql "$SOURCE" "SELECT COUNT(*) FROM up_raw_events") || return 1
    middle=$(dbsql "$SOURCE" "SELECT timestamp FROM up_raw_events ORDER BY timestamp LIMIT 1 OFFSET $((all / 2))") || return 1
    middle=${middle:0:19}
    purged=$(date -u -d "$middle UTC - 1 hour" '+%Y-%m-%d %H:%M:%S') || return 1
    long_ago=$(date -u -d "$middle UTC - 30 days" '+%Y-%m-%d %H:%M:%S') || return 1
    raw_events_status "$SOURCE" AGGREGATION "$middle" || return 1
    # The copy takes the source's purgeDelay from these two dates
    raw_events_status "$SOURCE" PURGING "$long_ago" || return 1
    recent=$(dbsql "$SOURCE" "SELECT COUNT(*) FROM up_raw_events WHERE timestamp >= '$middle'") || return 1
    echo "$all raw events in the source, $recent of them from $middle on"
    if [ "$recent" -eq 0 ] || [ "$recent" -ge "$all" ]; then
        echo "The source has no raw events for one of the two runs" >&2
        return 1
    fi
    migrate -PdbMigrateClearTarget '-PdbMigrateArgs=--raw-events recent --discard-target-changes' || return 1
    expect_refused_again || return 1
    expect_raw_events "$recent" "after the first run" || return 1
    # It takes the date from the table that the first run left in the target
    older="--raw-events older"
    # A purgeDelay of an hour: the portal is about to delete the older events
    raw_events_status "$TARGET" PURGING "$purged" || return 1
    migrate "-PdbMigrateArgs=$older" || return 1
    expect_raw_events "$recent" "after the second run with a short purgeDelay" || return 1
    raw_events_status "$TARGET" PURGING "$long_ago" || return 1
    migrate "-PdbMigrateArgs=$older" || return 1
    expect_raw_events "$all" "after the second run"
}

# The tool notes in the target that the copy has finished (UP_DB_MIGRATE). It must not copy over what
# people may have changed there since, unless --discard-target-changes says so
expect_refused_again() {
    local output
    if output=$(migrate -PdbMigrateClearTarget 2>&1); then
        echo "$output"
        echo "dbMigrate copied over a target whose copy had finished" >&2
        return 1
    fi
    echo "$output" | grep 'The copy into this target has finished' || { echo "$output"; return 1; }
    if ls build/db-migrate/source.properties build/db-migrate/target.properties 2>/dev/null; then
        echo "A failed dbMigrate left its files with the passwords" >&2
        return 1
    fi
}

verify_copy() {  # the rows, the schema of the baseline, and generators above the ids in use
    use_vendor "$TARGET"
    gradle -PdbVendor="$TARGET" "${SEED_ARGS[@]+"${SEED_ARGS[@]}"}" dbVerifySeed dbSnapshot dbVerifyCopy
}

migrate_and_try_again() {
    migrate -PdbMigrateClearTarget '-PdbMigrateArgs=--discard-target-changes' && expect_refused_again
}

copy_summary() {  # the copy tool's own summary of this pair (build/db-migrate/<pair>.txt), if any
    local f="build/db-migrate/$PAIR.txt"
    [ -f "$f" ] || return 0
    head -n 5 "$f"
    tail -n +6 "$f" | grep -iE 'mismatch|fail|error|missing' | head -n 20
}

cleanup() {
    if [ "$KEEP" = false ]; then
        timed "stop the $SOURCE database" stop_database "$SOURCE"
        timed "stop the $TARGET database" stop_database "$TARGET"
    fi
}

echo "==== Copy migration $SOURCE ($(prop "$SOURCE" vendor.name)) -> $TARGET ($(prop "$TARGET" vendor.name))"
rm -f "build/db-migrate/$PAIR.json" "build/db-migrate/$PAIR.txt"
# Both databases start first: Oracle and SQL Server need a while before they accept connections
if ! timed "start the $SOURCE database" start_database "$SOURCE" || ! timed "start the $TARGET database" start_database "$TARGET"; then
    cleanup
    exit 1
fi

step "source: deploy $OLD, dataInit" source-init.log deploy_and_init "$SOURCE" -PuPortalVersion="$OLD" &&
    step "source: four users use the portal" source-use.log use_old_portal "$SOURCE" &&
    step "source: add rows to the empty tables" source-seed.log seed_source &&
    step "target: deploy, dataInit" target-init.log deploy_and_init "$TARGET" &&
    step "target: first start (portlet tables)" target-first-start.log start_and_stop_portal "$TARGET" &&
    if [ "$RAW_EVENTS" = true ]; then
        step "dbMigrate (raw events in two runs)" db-migrate.log migrate_raw_events_apart
    else
        step "dbMigrate (copy, generators, verify)" db-migrate.log migrate_and_try_again
    fi &&
    step "target: rows, schema and generators" verify-copy.log verify_copy &&
    step "target: the portal reads the copied data" target-copied-data-specs.log use_copy &&
    if [ "$PLAYWRIGHT" = true ]; then
        step "target: whole Playwright suite" target-playwright.log \
            run_specs "$TARGET" "$OUT/target-playwright"
    fi
status=$?
if [ -n "$FAILED_STEP" ] || [ "$status" -ne 0 ]; then
    # Before the containers go: did a database die (e.g. out of memory)?
    CONTAINERS=$(container_report "$SOURCE"; container_report "$TARGET")
    echo "$CONTAINERS"
fi
cleanup

phase_summary "Copy migration $PAIR phases"
echo "==== Copy migration $PAIR summary"
if [ -n "$FAILED_STEP" ] || [ "$status" -ne 0 ]; then
    echo "FAILED: ${FAILED_STEP:-starting the databases} ${FAILED_LOG:+(see $FAILED_LOG)}"
    if [ -f "$FAILED_LOG" ]; then
        case "$(basename "$FAILED_LOG")" in
            *playwright*|*specs*) text=$(failed_specs "$FAILED_LOG") ;;
            *db-migrate*) text="$(copy_summary)"$'\n'"$(grep -v '^\s*at ' "$FAILED_LOG" | grep -iE 'error|exception|caused by' | tail -n 20)" ;;
            *) text=$(grep -v '^\s*at ' "$FAILED_LOG" | grep -iE 'error|exception|fail|mismatch|caused by' | tail -n 30) ;;
        esac
        github_annotation error "G-migrate $PAIR: $FAILED_STEP" "${text:-$(tail -n 30 "$FAILED_LOG")}"
        text=$(tomcat_errors)
        if [ -n "$text" ]; then github_annotation warning "G-migrate $PAIR: Tomcat log errors" "$text"; fi
    fi
    if [ -n "${CONTAINERS:-}" ]; then github_annotation warning "G-migrate $PAIR: database containers" "$CONTAINERS"; fi
    exit 1
fi
echo "OK: $SOURCE copied to $TARGET and verified$([ "$PLAYWRIGHT" = true ] && echo ', Playwright suite passed on the target')"
text=$(copy_summary)
github_annotation notice "G-migrate $PAIR: OK" "${text:-$SOURCE copied to $TARGET and verified}"
