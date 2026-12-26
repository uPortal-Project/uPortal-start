#!/usr/bin/env bash
# Table test of demo-release.sh. Each row gives the event, the repository, the kind and name of the
# ref and uPortalVersion, and what the script should answer: publish, dry-run or FAIL.
#
#   .github/scripts/demo-release.test.sh
set -uo pipefail

SCRIPT=$(cd "$(dirname "$0")" && pwd)/demo-release.sh
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
failures=0
cases=0
UP=uPortal-Project/uPortal-start

row() {  # row <expected> <event> <repository> <ref type> <ref name> <uPortalVersion>
    local got out
    cases=$((cases + 1))
    printf 'version=1.0\nuPortalVersion=%s\r\n' "$6" > "$WORK/gradle.properties"
    if ! out=$(EVENT_NAME=$2 REPOSITORY=$3 REF_TYPE=$4 REF_NAME=$5 "$SCRIPT" "$WORK/gradle.properties" 2> /dev/null); then
        got=FAIL
    elif [ "$out" = "publish=true
version=$6" ]; then
        got=publish
    elif [ "$out" = "publish=false
version=$6" ]; then
        got=dry-run
    else
        got="other output"
    fi
    if [ "$got" = "$1" ]; then
        printf 'ok    %-9s %s %s %s %q %q\n' "$got" "$2" "$3" "$4" "$5" "$6"
    else
        printf 'FAIL  expected %s, got %s: %s %s %s %q %q\n' "$1" "$got" "$2" "$3" "$4" "$5" "$6"
        failures=$((failures + 1))
    fi
}

row publish push "$UP" tag v6.0.0 6.0.0
row publish push "$UP" tag v6.10.12 6.10.12
row publish push "$UP" tag v10.0.0 10.0.0
# the tag has to be the version of a release
row FAIL    push "$UP" tag v6.0.1 6.0.0
row FAIL    push "$UP" tag 6.0.0 6.0.0
row FAIL    push "$UP" tag v6.0.0-RC1 6.0.0
row FAIL    push "$UP" tag v6.0.0 6.0.0-SNAPSHOT
row FAIL    push "$UP" tag v6.0.0-SNAPSHOT 6.0.0-SNAPSHOT
row FAIL    push "$UP" tag 'v6.0.0;id' 6.0.0
row FAIL    push "$UP" tag $'v6.0.0\npublish=true' 6.0.0
row FAIL    push "$UP" tag v6.0.0 '6.0.0;id'
row FAIL    push "$UP" tag v6.0.0 ''
# uPortal 5
row FAIL    push "$UP" tag v5.17.9 5.17.9
# a fork, whatever its tags are
row dry-run push someone/uPortal-start tag v6.0.0 6.0.0
row dry-run push uPortal-Project/uPortal-start-fork tag v6.0.0 6.0.0
row dry-run push uportal-project/uportal-start tag v6.0.0 6.0.0
# anything but a pushed tag
row dry-run workflow_dispatch "$UP" branch master 6.0.0
row dry-run workflow_dispatch "$UP" tag v6.0.0 6.0.0
row dry-run push "$UP" branch v6.0.0 6.0.0
row dry-run push "$UP" branch staging/landing-60 6.0.0-SNAPSHOT
row dry-run pull_request "$UP" tag v6.0.0 6.0.0

echo "$cases rows, $failures failed"
[ "$failures" = 0 ]
