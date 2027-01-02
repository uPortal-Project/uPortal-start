#!/usr/bin/env bash
# Installs Playwright browsers and their system libraries, with a time limit for each try
# (MOD-I444). `npx playwright install --with-deps` sometimes hangs until the job's time limit,
# while other jobs of the same run install in seconds. A try that takes longer than TRY_SECONDS is
# stopped, with every process it started, and the install runs again, at most TRIES times. Tests
# are never retried here: this is the install alone.
#
# The system packages have their own command, which sudo starts with the time limit inside it. With
# --with-deps, Playwright calls sudo itself, and the limit can't stop the apt-get of another user.
# That one then holds the lock of apt, so every later try fails.
#
#   .github/scripts/install-browsers.sh <browser>...
#
# Environment: TRIES (default 3), TRY_SECONDS (default 300, for each of the two commands). With the
# browser cache restored, a try takes 10 to 30 seconds; without it, about a minute.
# The table test is .github/scripts/install-browsers.test.sh.
set -uo pipefail

tries=${TRIES:-3}
limit=${TRY_SECONDS:-300}
if [ $# -eq 0 ]; then
    echo "usage: install-browsers.sh <browser>..." >&2
    exit 2
fi

as_root=()
if [ "$(id -u)" -ne 0 ]; then
    as_root=(sudo -n env "PATH=$PATH")
fi

for ((try = 1; try <= tries; try++)); do
    # timeout runs the command in its own process group and stops the whole group
    "${as_root[@]}" timeout --kill-after=10 "$limit" npx playwright install-deps "$@" &&
        timeout --kill-after=10 "$limit" npx playwright install "$@"
    status=$?
    if [ "$status" -eq 0 ]; then
        if [ "$try" -gt 1 ]; then
            echo "::notice title=Browser install::the install of $* passed on try $try"
        fi
        exit 0
    fi
    if [ "$status" -eq 124 ] || [ "$status" -eq 137 ]; then
        why="didn't finish in $limit s"
    else
        why="failed with exit status $status"
    fi
    echo "::warning title=Browser install::try $try of $tries: the install of $* $why"
done
echo "::error title=Browser install::the install of $* failed $tries times"
exit 1
