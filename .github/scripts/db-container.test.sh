#!/usr/bin/env bash
# Table test of start_database and container_report in tests/db/lib.sh, with a docker that starts
# nothing: it reads from a file how each container ends, and counts the starts.
#
#   .github/scripts/db-container.test.sh
set -uo pipefail
cd "$(dirname "$0")/../.." || exit 1

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
failures=0
cases=0

# $FAKE/ends has a word for each start: runs, or crashes. $FAKE/log is what each container prints
mkdir "$WORK/bin"
cat > "$WORK/bin/docker" <<'EOF'
#!/usr/bin/env bash
starts=$(wc -l < "$FAKE/starts")
end=$(sed -n "$((starts > 0 ? starts : 1))p" "$FAKE/ends")
case "$1" in
    run) echo "$*" >> "$FAKE/starts"; [ "$(sed -n "$((starts + 1))p" "$FAKE/ends")" != refused ] ;;
    rm) echo rm >> "$FAKE/removed" ;;
    inspect)
        # No answer the first time, when the row says so
        if [ -e "$FAKE/silent" ]; then rm "$FAKE/silent"; exit 1; fi
        case "$3" in
            '{{.State.Running}}') if [ "$end" = runs ]; then echo true; else echo false; fi ;;
            *) if [ "$end" = runs ]; then echo "db: running, exit code 0"; else echo "db: exited, exit code 1"; fi ;;
        esac ;;
    logs) cat "$FAKE/log" ;;
esac
EOF
chmod +x "$WORK/bin/docker"
export FAKE="$WORK" PATH="$WORK/bin:$PATH" CONTAINER_WATCH_SECONDS=1

# row <name> <ends> <expected status> <expected starts> <text in the output> <text not in it>
row() {
    local name="$1" status="$3" starts="$4" out actual
    cases=$((cases + 1))
    : > "$WORK/starts"
    tr ' ' '\n' <<< "$2" > "$WORK/ends"
    out=$(ROOT=$PWD HTTP_PORT=0 GITHUB_ACTIONS=true bash -c \
        'GRADLE_EXTRA=(); . tests/db/lib.sh; start_database sqlserver-2025' 2>&1)
    actual=$?
    if [ "$actual" != "$status" ] || [ "$(wc -l < "$WORK/starts")" != "$starts" ] ||
        ! grep -qF -- "$5" <<< "$out" || { [ -n "$6" ] && grep -qF -- "$6" <<< "$out"; }; then
        failures=$((failures + 1))
        echo "FAIL $name: expected status $status after $starts starts, got $actual after $(wc -l < "$WORK/starts"):"
        sed 's/^/    /' <<< "$out"
    else
        echo "ok   $name"
    fi
}

echo "Failed to load LSA" > "$WORK/log"
row "a container that keeps running" "runs" 0 1 "Started mcr" "WARNING"
row "a crash, then a new container" "crashes runs" 0 2 "right after start 1 of 3" "start 2 of 3"
row "a crash is annotated" "crashes runs" 0 2 "::warning title=sqlserver-2025" "::error"
row "two crashes, then a new container" "crashes crashes runs" 0 3 "right after start 2 of 3" "start 3 of 3"
row "three crashes" "crashes crashes crashes runs" 1 3 "stopped after each of 3 starts" "Started mcr"
row "docker refuses the start" "refused runs" 1 1 "" "WARNING"

{ echo "the reason"; seq -f 'line %g' 2 99; echo "the end"; } > "$WORK/log"
row "a long log keeps its first lines" "crashes runs" 0 2 "the reason" "line 50"
row "a long log keeps its last lines" "crashes runs" 0 2 "the end" "line 21"

echo "Failed to load LSA" > "$WORK/log"
touch "$WORK/silent"
row "docker gives no answer once" "runs" 0 1 "Started mcr" "WARNING"
: > "$WORK/removed"
row "three crashes leave no container" "crashes crashes crashes" 1 3 "stopped after each of 3 starts" "Started mcr"
cases=$((cases + 1))
if [ "$(wc -l < "$WORK/removed")" = 4 ]; then
    echo "ok   the last container is removed too"
else
    failures=$((failures + 1))
    echo "FAIL the last container is removed too"
fi

echo "$cases cases, $failures failed"
[ "$failures" -eq 0 ]
