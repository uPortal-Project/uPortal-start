#!/usr/bin/env bash
# Table test of install-browsers.sh. A fake npx hangs, fails or passes on each call, as the row
# gives, and the row compares the script's exit status, its number of calls and a line of its
# output with the ones it expects.
#
#   .github/scripts/install-browsers.test.sh
set -uo pipefail

SCRIPT=$(cd "$(dirname "$0")" && pwd)/install-browsers.sh
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
failures=0
cases=0

# The fake npx: call <n> does what line <n> of $PLAN says (hang, fail or pass), and logs its
# arguments. A hang starts a child that hangs too, as npm and apt-get would.
mkdir -p "$WORK/bin"
cat > "$WORK/bin/npx" <<'FAKE'
#!/usr/bin/env bash
echo "$*" >> "$CALLS"
n=$(wc -l < "$CALLS")
case "$(sed -n "${n}p" "$PLAN")" in
    hang) sleep 60 > /dev/null 2>&1 & echo $! >> "$CHILDREN"; wait ;;
    fail) exit 1 ;;
    pass) exit 0 ;;
esac
FAKE
# The fake id and sudo: another user than root, for whom sudo runs the command and logs it
cat > "$WORK/bin/id" <<'FAKE'
#!/usr/bin/env bash
echo 1001
FAKE
cat > "$WORK/bin/sudo" <<'FAKE'
#!/usr/bin/env bash
echo "$*" >> "$CALLS.sudo"
[ "$1" = -n ] && shift
exec "$@"
FAKE
chmod +x "$WORK/bin/npx" "$WORK/bin/id" "$WORK/bin/sudo"

# row <name> <expected status> <expected calls> <expected line> <plan, "," between calls> [args]
row() {
    local name="$1" status="$2" calls="$3" line="$4" plan="$5" fake="$WORK/case$cases" out got n child
    shift 5
    cases=$((cases + 1))
    mkdir -p "$fake"
    tr ',' '\n' <<< "$plan" > "$fake/plan"
    : > "$fake/calls"
    : > "$fake/children"
    out=$(env PATH="$WORK/bin:$PATH" PLAN="$fake/plan" CALLS="$fake/calls" CHILDREN="$fake/children" \
        TRY_SECONDS=1 "$SCRIPT" "$@" 2>&1)
    got=$?
    n=$(wc -l < "$fake/calls")
    # a stopped try leaves no running process behind (a stopped child that no parent has reaped
    # yet shows as Z)
    sleep 0.2
    while read -r child; do
        [ -n "$child" ] || continue
        if [[ "$(ps -o stat= -p "$child" 2> /dev/null)" =~ ^[^Z] ]]; then
            kill "$child"
            got="a child process of a stopped try still runs"
        fi
    done < "$fake/children"
    if [ "$got" = "$status" ] && [ "$n" = "$calls" ] && grep -qF -- "$line" <<< "$out"; then
        printf 'ok    %-50s status %s, %s calls\n' "$name" "$got" "$n"
    else
        printf 'FAIL  %-50s expected status %s, %s calls, "%s"; got %s, %s calls\n%s\n' \
            "$name" "$status" "$calls" "$line" "$got" "$n" "$out"
        failures=$((failures + 1))
    fi
}

# Each try calls npx for the system packages and, if that passes, for the browsers
row "passes on the first try"           0 2 ""                                       pass,pass chromium
row "the packages hang once"            0 3 "passed on try 2"                        hang,pass,pass chromium
row "the browsers hang once"            0 4 "passed on try 2"                        pass,hang,pass,pass chromium
row "the packages fail once"            0 3 "failed with exit status 1"              fail,pass,pass chromium
row "hangs every time"                  1 3 "failed 3 times"                         hang,hang,hang chromium
row "a hang is reported as such"        1 3 "didn't finish in 1 s"                   hang,hang,hang chromium
row "passes the browsers on"            0 2 ""                                       pass,pass firefox webkit
row "no browser given"                  2 0 "usage"                                  pass

# same <name> <expected> <got>
same() {
    cases=$((cases + 1))
    if [ "$2" = "$3" ]; then
        printf 'ok    %-50s\n' "$1"
    else
        printf 'FAIL  %-50s expected "%s", got "%s"\n' "$1" "$2" "$3"
        failures=$((failures + 1))
    fi
}

# The browsers reach npx unchanged
same "the arguments of npx" "$(printf 'playwright install%s firefox webkit\n' -deps '')" \
    "$(cat "$WORK/case6/calls")"
# The time limit runs as root too, or it couldn't stop the apt-get
same "sudo starts the time limit, for the packages only" \
    "timeout --kill-after=10 1 npx playwright install-deps firefox webkit" \
    "$(sed 's/^-n env PATH=[^ ]* //' "$WORK/case6/calls.sudo")"

echo "$cases rows, $failures failed"
[ "$failures" -eq 0 ]
