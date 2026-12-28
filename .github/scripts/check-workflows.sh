#!/usr/bin/env bash
# Checks the workflows and the scripts beside this one, as the Workflow lint workflow does:
# actionlint, then check-uportal-downloads.py and every *.test.sh in this directory.
#
# Usage: check-workflows.sh          actionlint and the script tests
#        check-workflows.sh tests    the script tests only
# The second form is what Workflow lint runs, since it runs actionlint from a pinned image first.
# Run the first form before you push a change to .github/. Either form works from any directory in
# the repository. The tests are found by name, so a new *.test.sh runs here and in Workflow lint
# without being listed anywhere.
# Exit status: 0 when every check passes, 1 when one fails, 2 when actionlint isn't installed or
# the arguments are wrong.
set -uo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
# Workflow lint pins this version (workflow-lint.yml); another one may report other findings
ACTIONLINT_VERSION=1.7.12

case "${1:-all}" in
    all) lint=yes ;;
    tests) lint=no ;;
    *)
        echo "usage: $0 [tests]" >&2
        exit 2
        ;;
esac
if [ $# -gt 1 ]; then
    echo "usage: $0 [tests]" >&2
    exit 2
fi

cd "$ROOT" || exit 2
failed=()

if [ "$lint" = yes ]; then
    if ! command -v actionlint > /dev/null; then
        echo "actionlint is not installed, so the workflows can't be checked. Install actionlint" \
            "$ACTIONLINT_VERSION (https://github.com/rhysd/actionlint/releases) and put it on PATH," \
            "or run '$0 tests' for the script tests alone." >&2
        exit 2
    fi
    echo "== actionlint ($(actionlint -version 2> /dev/null | head -n 1))"
    if ! actionlint; then
        failed+=(actionlint)
    fi
fi

checks=(.github/scripts/check-uportal-downloads.py .github/scripts/*.test.sh)
for check in "${checks[@]}"; do
    echo "== $check"
    if ! "$check"; then
        failed+=("$check")
    fi
done

if [ ${#failed[@]} -gt 0 ]; then
    printf 'FAILED: %s\n' "${failed[@]}" >&2
    exit 1
fi
echo "All workflow checks passed (${#checks[@]} scripts$([ "$lint" = yes ] && echo ' and actionlint'))."
