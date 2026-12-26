#!/usr/bin/env bash
# Decides whether a run of publish-demo-image.yml publishes the demo image, and as which version. It
# is a dry run unless a version tag was pushed to uPortal-Project/uPortal-start itself. There, a tag
# that doesn't fit uPortalVersion in gradle.properties.example fails the run, and so does a version
# before 6.0.0.
#
#   demo-release.sh [<gradle.properties>]     prints publish=true|false and version=<version>
#
# Environment: EVENT_NAME, REPOSITORY, REF_TYPE and REF_NAME, from the github context.
# The job that publishes checks the same again, without this file (publish-demo-image.yml).
# .github/scripts/demo-release.test.sh tests it.
set -euo pipefail

UPSTREAM=uPortal-Project/uPortal-start
properties=${1:-$(dirname "$0")/../../gradle.properties.example}
version=$(sed -n 's/^uPortalVersion=//p' "$properties" | tr -d '\r' | tail -n 1)
if ! [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-SNAPSHOT)?$ ]]; then
    echo "Unexpected uPortalVersion in $properties" >&2
    exit 1
fi

publish=false
if [ "$EVENT_NAME" = push ] && [ "$REF_TYPE" = tag ] && [ "$REPOSITORY" = "$UPSTREAM" ]; then
    if [[ "$version" = *-SNAPSHOT ]] || [ "$REF_NAME" != "v$version" ]; then
        printf 'The tag %q is not v%s, the uPortalVersion of a release\n' "$REF_NAME" "$version" >&2
        exit 1
    fi
    if [ "${version%%.*}" -lt 6 ]; then
        echo "The demo image is published from version 6.0.0 on" >&2
        exit 1
    fi
    publish=true
fi
echo "publish=$publish"
echo "version=$version"
