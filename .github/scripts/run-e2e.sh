#!/usr/bin/env bash
# Decides whether CI runs its Playwright job, which tests the released uPortal in
# gradle.properties.example. The suite is written for uPortal 6.0, so the job runs from that version on.
# Until then, Integration runs the suite with a uPortal built from source.
#
#   run-e2e.sh [<gradle.properties>]     prints run=true|false, and a notice when it is false
#
# The output goes to $GITHUB_OUTPUT when that is set. Exit status 1 when there is no version to read.
# .github/scripts/run-e2e.test.sh tests it.
set -euo pipefail

properties=${1:-$(dirname "$0")/../../gradle.properties.example}
version=$(sed -n 's/^uPortalVersion=//p' "$properties" | tr -d '\r' | tail -n 1)
if ! [[ "$version" =~ ^([0-9]+)\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]]; then
    echo "Unexpected uPortalVersion in $properties" >&2
    exit 1
fi
run=true
if [ "$((10#${BASH_REMATCH[1]}))" -lt 6 ]; then
    run=false
    echo "::notice title=Playwright E2E tests::Skipped: uPortalVersion is $version, and the suite needs uPortal 6.0 or later. Integration runs it with uPortal from source."
fi
echo "run=$run" | tee -a "${GITHUB_OUTPUT:-/dev/null}"
