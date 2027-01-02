#!/usr/bin/env bash
#
# Finds key requests that cost more on a site with more data. See docs/query-budgets.md, "Growth".
#
# Measures some requests with a few generated portlets, people and groups and again with a few
# hundred, each time after a start of Tomcat, and fails if the statements or the answers grow by
# more than tests/query-budget/growth.mjs allows for each portlet, person or group.
#
#   tests/query-budget/growth.sh [-- <extra Gradle arguments>]
#
# Needs the portal as tests/query-budget/run.sh leaves it: deployed, with p6spy's log, its Tomcat
# stopped and its database running. The generated data stays in the database (dataInit removes it).
#
set -uo pipefail

cd "$(dirname "$0")/../.." || exit 1
ROOT=$(pwd)

GRADLE_EXTRA=()
case "${1:-}" in
    --) shift; GRADLE_EXTRA=("$@") ;;
    -h|--help) sed -n '3,12p' "$0"; exit 0 ;;
    '') ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
esac

HTTP_PORT=8080
for arg in "${GRADLE_EXTRA[@]+"${GRADLE_EXTRA[@]}"}"; do
    case "$arg" in -PtomcatHttpPort=*) HTTP_PORT="${arg#-PtomcatHttpPort=}" ;; esac
done
export PORTAL_BASE_URL="http://localhost:$HTTP_PORT/uPortal/"
# shellcheck source=tests/db/lib.sh
. tests/db/lib.sh

OUT=$ROOT/build/query-budget
TOMCAT=$ROOT/.gradle/tomcat
SQL_LOG=$TOMCAT/logs/portal/sql.log
SMALL=10 LARGE=310 # Portlets, people and groups each
mkdir -p "$OUT"

if ! grep -q 'name="P6SPY"' "$TOMCAT/webapps/uPortal/WEB-INF/classes/logback.xml" 2> /dev/null; then
    echo "The deployed portal doesn't log its statements; run tests/query-budget/run.sh first" >&2
    exit 1
fi
POOL_CHECK=$(sed -n 's/^hibernate.connection.validationQuery=//p' "$TOMCAT/portal/global.properties" | tail -n 1)
export POOL_CHECK

measure() {  # measure <name> <how many>
    node tests/query-budget/growth.mjs data "$OUT/growth-data" "$2" "$2" "$2" || return 1
    gradle -PquietImport :overlays:uPortal:dataImport "-Ddir=$OUT/growth-data" || return 1
    gradle tomcatStart || return 1
    node tests/query-budget/growth.mjs measure "$SQL_LOG" "$OUT/growth-$1.json"
    local status=$?
    stop_own_tomcat ''
    cp "$SQL_LOG" "$OUT/growth-$1.log"
    return $status
}

use_vendor ''
for size in "small $SMALL" "large $LARGE"; do
    # shellcheck disable=SC2086
    if ! measure $size; then
        github_annotation error "query growth" "The measurement with ${size#* } portlets, people and groups failed; see the log of this step"
        exit 1
    fi
done
node tests/query-budget/growth.mjs compare "$OUT/growth-small.json" "$OUT/growth-large.json" \
    $((LARGE - SMALL)) $((LARGE - SMALL)) $((LARGE - SMALL)) | tee "$OUT/growth.txt"
status=${PIPESTATUS[0]}
if [ "$status" -ne 0 ]; then
    github_annotation error "query growth" "$(sed -n '/^FAILED/,$p' "$OUT/growth.txt")"
fi
exit "$status"
