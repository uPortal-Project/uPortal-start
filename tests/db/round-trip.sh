#!/usr/bin/env bash
#
# Does an export keep the portal's data? uPortal exports a database, imports the files into an
# empty one, and the contents of both must be the same. See docs/export-import-round-trip.md.
#
#   tests/db/round-trip.sh [<vendor>] [-- <extra Gradle arguments>]
#
# The vendor is a file in tests/db/vendors and defaults to hsqldb, which replaces the database of
# this checkout. The others need Docker.
#
# The data are the quickstart data, the fixture of equivalence.sh and generated people, groups and
# permissions. ROUND_TRIP_PEOPLE and ROUND_TRIP_GROUPS set their number (500 and 100).
#
# Everything a run writes is in build/db-round-trip. Exit status: 0 when both comparisons are equal.
#
set -uo pipefail

cd "$(dirname "$0")/../.." || exit 1
ROOT=$(pwd)

VENDOR=hsqldb
if [ $# -gt 0 ] && [ "$1" != -- ]; then
    VENDOR=$1
    shift
fi
if [ "${1:-}" = -- ]; then shift; fi
# shellcheck disable=SC2034 # used in lib.sh
GRADLE_EXTRA=("$@")
if [ ! -f "tests/db/vendors/$VENDOR.properties" ]; then
    echo "Unknown vendor $VENDOR. See tests/db/vendors" >&2
    exit 2
fi
PEOPLE=${ROUND_TRIP_PEOPLE:-500}
GROUPS_WANTED=${ROUND_TRIP_GROUPS:-100}

# The files have Unicode names, and the JVMs take the encoding from the locale
if [ "$(locale charmap 2>/dev/null)" != UTF-8 ]; then
    export LC_ALL=C.UTF-8
fi

# shellcheck source=tests/db/lib.sh
. tests/db/lib.sh

OUT="$ROOT/build/db-round-trip"
rm -rf "$OUT"
mkdir -p "$OUT/nothing"

fail() {
    github_annotation error "Export and import" "$1"
    echo "FAILED: $1" >&2
    stop_database "$VENDOR"
    exit 1
}

# An interrupted run leaves no container and no HSQLDB server behind
trap 'stop_database "$VENDOR"; exit 130' INT
trap 'stop_database "$VENDOR"; exit 143' TERM

step() {  # step <name> <log> <command...>
    local name="$1" log="$OUT/$2"
    shift 2
    if ! timed "$name" "$@" > "$log" 2>&1; then
        tail -n 60 "$log"
        fail "$name (see $log)"
    fi
    echo "$name: done"
}

uportal() {  # uportal <Gradle arguments>: a Gradle call on the vendor's database
    use_vendor "$VENDOR"
    gradle -PdbVendor="$VENDOR" "$@"
}

contents() {  # contents <name>
    step "read the $1 database" "$1.log" uportal dbContents -PcontentsDir="$OUT/$1"
}

same() {  # same <what> <report> <diff arguments>
    local report="$OUT/$2"
    if ! diff -r -U0 "${@:3}" > "$report"; then
        echo "Differences ($1), $(grep -c '^-[^-]' "$report") lines lost and $(grep -c '^+[^+]' "$report") new:"
        head -n 80 "$report" | cut -c1-400
        fail "$1 differ (see $report)"
    fi
    echo "EQUAL: $1"
}

step "start the database" start.log start_database "$VENDOR"
grep -E '^(WARNING|::warning)' "$OUT/start.log" || true
step "create the database" create.log uportal tomcatInstall :overlays:uPortal:tomcatDeploy dbWait dbSetup \
    :overlays:uPortal:dataInit
step "generate $PEOPLE people and $GROUPS_WANTED groups" generate.log \
    python3 -B tests/db/round-trip/generate.py "$OUT/generated" "$PEOPLE" "$GROUPS_WANTED"
step "import the fixture" fixture.log uportal :overlays:uPortal:dataImport -Ddir="$ROOT/tests/db/equivalence/fixture/uportal"
step "import the generated data" generated.log uportal :overlays:uPortal:dataImport -Ddir="$OUT/generated"
# A file can't have a missing description, only an empty one
step "remove descriptions" null.log uportal dbClearDescriptions
contents source

# What the comparison would miss if the import had dropped it already
in_table() {  # in_table <expected number> <table> <pattern>
    local found
    found=$(grep -cE "$3" "$OUT/source/$2.txt")
    [ "$found" -eq "$1" ] || fail "$2 has $found rows with $3, not $1"
}
in_table $((PEOPLE - (PEOPLE + 9) / 10)) UP_GROUP_MEMBERSHIP 'GROUP_ID=[^|]*/RT Everybody '
in_table $(((GROUPS_WANTED + 9) / 10 * 4)) UP_PERMISSION 'TARGET=rt-target-'
in_table $((GROUPS_WANTED < 10 ? GROUPS_WANTED : 10)) UP_GROUP 'DESCRIPTION= .*GROUP_NAME=RT Group '

step "export" export.log uportal :overlays:uPortal:dataExport -Ddir="$OUT/export"
contents exported
same "the database before and after its export" export.diff "$OUT/source" "$OUT/exported"

# dataInit drops all tables first. Then it imports two directories, and the second one is empty
step "import into an empty database" import.log uportal :overlays:uPortal:dataInit \
    -Dbase.entities.location="$OUT/export" -Dimplementation.entities.location="$OUT/nothing"
contents imported
same "the exported and the imported database" import.diff -x not-exported.txt "$OUT/source" "$OUT/imported"

stop_database "$VENDOR"
phase_summary "Export and import on $VENDOR"
