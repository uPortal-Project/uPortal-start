#!/usr/bin/env bash
# Table test of run-e2e.sh.
#
#   .github/scripts/run-e2e.test.sh
set -uo pipefail

SCRIPT=$(cd "$(dirname "$0")" && pwd)/run-e2e.sh
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
failures=0
cases=0

row() {  # row <run, skip or FAIL> <content of gradle.properties>
    local got=FAIL out
    cases=$((cases + 1))
    printf '%b' "$2" > "$WORK/gradle.properties"
    : > "$WORK/output"
    if out=$(GITHUB_OUTPUT=$WORK/output "$SCRIPT" "$WORK/gradle.properties" 2> /dev/null); then
        # A skip has a notice, and a run has none
        case "$(cat "$WORK/output")/$(grep -c '^::notice ' <<< "$out")" in
            run=true/0) got=run ;;
            run=false/1) got=skip ;;
            *) got=WRONG ;;
        esac
    fi
    if [ "$got" = "$1" ]; then
        printf 'ok    %-5s %q\n' "$got" "$2"
    else
        printf 'WRONG expected %s, got %s: %q\n' "$1" "$got" "$2"
        failures=$((failures + 1))
    fi
}

row skip 'uPortalVersion=5.17.9\n'
row skip 'uPortalVersion=5.17.10-SNAPSHOT\n'
row run  'uPortalVersion=6.0.0\n'
row run  'uPortalVersion=6.0.0-SNAPSHOT\n'
row run  'uPortalVersion=6.0.0-RC1\n'
row run  'uPortalVersion=6.1.2\r\n'
row run  'uPortalVersion=10.0.0\n'
row run  'tomcatVersion=5.0.0\nuPortalVersion=6.0.0\nportletVersion=1.0.0\n'
row FAIL 'uPortalVersion=\n'
row FAIL 'uPortalVersion=latest\n'
row FAIL 'tomcatVersion=11.0.30\n'

echo "$cases rows, $failures failed"
[ "$failures" = 0 ]
