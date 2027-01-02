#!/usr/bin/env bash
#
# Checks etc/db/dump.sh with a real database: a database loaded from a dump has the same tables,
# rows and generators as one that dataInit filled, and it is loaded without dataInit.
#
#   tests/db/dump-check.sh <vendor> <database>     such as postgres-18 postgresql, or hsqldb hsqldb
#
# <vendor> is a file in tests/db/vendors, <database> the name that dump.sh knows. Needs Docker, but
# not for hsqldb. Deploys the Tomcat of this checkout for the vendor. Results are in
# build/db-dump/<vendor>/. The dumps go there too, so your own stay as they are.
#
set -euo pipefail

cd "$(dirname "$0")/../.."
ROOT=$(pwd)
HTTP_PORT=8080
GRADLE_EXTRA=()
export ROOT HTTP_PORT
# shellcheck source=tests/db/lib.sh
. tests/db/lib.sh

[ $# -eq 2 ] || { sed -n '3,12p' "$0"; exit 2; }
VENDOR=$1
DATABASE=$2
OUT=build/db-dump/$VENDOR
rm -rf "$OUT"
mkdir -p "$OUT"
export DB_DUMP_DIR=$OUT/dumps

CONTAINER=()
if [ "$DATABASE" != hsqldb ]; then CONTAINER=("$(container_name "$VENDOR")"); fi
trap 'stop_database "$VENDOR" > /dev/null 2>&1 || true' EXIT

fail() {
    echo "FAILED: $VENDOR: $*" >&2
    if [ -n "${GITHUB_ACTIONS:-}" ]; then echo "::error title=Database dump::$VENDOR: $*"; fi
    exit 1
}

fill() {  # fill <name>:  a new database, filled by dump.sh, and its snapshot
    local start
    # A running HSQLDB wouldn't notice that its files are gone
    stop_database "$VENDOR" > /dev/null 2>&1
    start_database "$VENDOR" > "$OUT/$1.log" 2>&1 ||
        { cat "$OUT/$1.log"; fail "the database doesn't start, see $OUT/$1.log"; }
    # A second start of the container passes, and still has to be seen
    grep -E '^(WARNING|::warning)' "$OUT/$1.log" || true
    start=$SECONDS
    etc/db/dump.sh init "$DATABASE" "${CONTAINER[@]+"${CONTAINER[@]}"}" -- -PdbVendor="$VENDOR" dbWait dbSetup \
        >> "$OUT/$1.log" 2>&1 || { tail -n 30 "$OUT/$1.log"; fail "dump.sh failed, see $OUT/$1.log"; }
    echo "$VENDOR, $1: $((SECONDS - start)) s. $(tail -n 1 "$OUT/$1.log")" | tee -a "$OUT/results.txt"
    gradle -PdbVendor="$VENDOR" dbSnapshot > "$OUT/$1-snapshot.log" 2>&1 || fail "no snapshot, see $OUT/$1-snapshot.log"
    cp -R "build/db-harness/$VENDOR" "$OUT/$1"
}

gradle -PdbVendor="$VENDOR" tomcatInstall tomcatDeploy > "$OUT/deploy.log" 2>&1 || fail "the deploy failed, see $OUT/deploy.log"
fill first
grep -q '^Saved ' "$OUT/first.log" || fail "the first run saved no dump"
fill second
grep -q '^Loaded ' "$OUT/second.log" || fail "the second run loaded no dump"
if grep -q 'dataInit' "$OUT/second.log"; then fail "the second run ran dataInit"; fi
[ -s "$OUT/first/schema.txt" ] || fail "the snapshot is empty"
diff -r "$OUT/first" "$OUT/second" > "$OUT/difference.txt" ||
    { head -n 40 "$OUT/difference.txt"; fail "the loaded database differs from the one of dataInit"; }
echo "OK: $VENDOR has the same tables, rows and generators from the dump"
