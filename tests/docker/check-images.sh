#!/usr/bin/env bash
#
# Checks the three Docker images that uPortal-start builds (README, "Creating a Docker Image"):
#
#   apereo/uportal       starts as some user, passes its own health check, and a user signs in to it.
#                        Then the same with a read-only root file system and 2 GB of memory;
#   apereo/uportal-cli   exports a portlet definition, imports it with another description, and
#                        exports it again with that description;
#   apereo/uportal-demo  fills its own database, passes its health check, and a user signs in.
#
#   ./gradlew portalInit                 # the images copy the assembled Tomcat;  leaves HSQLDB running
#   ./gradlew dockerBuildImages
#   tests/docker/check-images.sh         # or only some of them: web, cli, demo
#
# It takes the names and the tag of the images from gradle.properties, as the build does.  After a build
# with -PdockerImageBaseName or -PdockerImageVersion, set DOCKER_IMAGE_BASE_NAME or
# DOCKER_IMAGE_VERSION to the same value.  It never pulls an image.
#
# The check of the CLI image changes the description of the calendar portlet in your own HSQLDB.  A
# second run stops there:  run portalInit again first.
#
# The first two use HSQLDB on the host, so its port (8887) and Tomcat's (8080) are the defaults, and
# Tomcat must be stopped.  The demo image has a network of its own, on port DEMO_PORT (8180).
#
# A uPortal built from source isn't on Maven Central.  The CLI and demo images then find it in
# ~/.m2, which this script mounts read-only, with Gradle's init scripts, when they are there.
#
# The demo image needs neither HSQLDB nor a Tomcat on the host.
#
# Everything a run writes is in build/docker-images/.  Exit status: 0 when every check passed.
#
set -uo pipefail

cd "$(dirname "$0")/../.." || exit 1
ROOT=$(pwd)
OUT=$ROOT/build/docker-images
DEMO_PORT=${DEMO_PORT:-8180}
ENTITY=calendar
DESCRIPTION="Imported with the CLI image"
property() {  # property <name>: its value in gradle.properties
    sed -n "s/^$1=//p" gradle.properties | tr -d '\r' | tail -n 1
}
BASE_NAME=${DOCKER_IMAGE_BASE_NAME:-$(property dockerImageBaseName)}
VERSION=${DOCKER_IMAGE_VERSION:-$(property dockerImageVersion)}
WEB=$BASE_NAME:$VERSION
CLI=$BASE_NAME-cli:$VERSION
DEMO=$BASE_NAME-demo:$VERSION
rm -rf "$OUT"
mkdir -p "$OUT/first" "$OUT/import" "$OUT/second"

# shellcheck disable=SC2329 # the trap calls it
cleanup() {
    docker rm -f uportal-check-web uportal-check-demo > /dev/null 2>&1 || true
}
trap cleanup EXIT
cleanup

fail() {
    echo "FAILED: $*" >&2
    if [ -n "${GITHUB_ACTIONS:-}" ]; then echo "::error title=Docker images::$*"; fi
    exit 1
}

CHECKS=${*:-web cli demo}
IMAGES=()
for check in $CHECKS; do
    case "$check" in
        web) IMAGES+=("$WEB") ;;
        cli) IMAGES+=("$CLI") ;;
        demo) IMAGES+=("$DEMO") ;;
        *) echo "usage: $0 [web] [cli] [demo]" >&2; exit 2 ;;
    esac
done
wanted() { [[ " $CHECKS " = *" $1 "* ]]; }

for image in "${IMAGES[@]}"; do
    docker image inspect "$image" > /dev/null 2>&1 || fail "there is no image $image;  run ./gradlew dockerBuildImages"
done

MOUNTS=()
if [ -d "$HOME/.m2/repository/org/jasig/portal" ]; then
    # The CLI image runs as root, the demo image as user 1000
    for home in /root /home/ubuntu; do
        MOUNTS+=(-v "$HOME/.m2/repository/org/jasig/portal:$home/.m2/repository/org/jasig/portal:ro")
    done
fi
if [ -d "${GRADLE_USER_HOME:-$HOME/.gradle}/init.d" ]; then
    MOUNTS+=(-v "${GRADLE_USER_HOME:-$HOME/.gradle}/init.d:/home/gradle/user-home/init.d:ro")
fi

wait_until_healthy() {  # wait_until_healthy <container> <seconds>: Docker's own health check of the image
    local container="$1" deadline=$((SECONDS + $2)) state
    while [ "$SECONDS" -lt "$deadline" ]; do
        state=$(docker inspect -f '{{.State.Status}} {{.State.Health.Status}}' "$container")
        case "$state" in
            "running healthy") echo "$container is healthy"; return 0 ;;
            running*) sleep 5 ;;
            *) break ;;
        esac
    done
    docker cp "$container:/tomcat/logs" "$OUT/$container-logs" > /dev/null 2>&1 ||
        docker cp "$container:/home/gradle/.gradle/tomcat/logs" "$OUT/$container-logs" > /dev/null 2>&1
    docker logs --tail 40 "$container" 2>&1 | cut -c1-300
    case "$state" in
        running*) fail "$container isn't healthy after $2 seconds: $state" ;;
        *) fail "$container stopped (${state:-no such container}), exit code $(docker inspect -f '{{.State.ExitCode}}' "$container")" ;;
    esac
}

signed_in_as() {  # signed_in_as <base url> <user> <password>: the user of the session after a sign-in
    local jar
    jar=$(mktemp)
    curl -s -o /dev/null -c "$jar" "$1/Login?userName=$2&password=$3"
    curl -s -b "$jar" "$1/api/session.json" | sed -n 's/.*"userName":"\([^"]*\)".*/\1/p'
    rm -f "$jar"
}

check_sign_in() {  # check_sign_in <image> <base url>
    local user
    rm -f "$OUT/cookies"
    user=$(signed_in_as "$2" student student)
    [ "$user" = student ] || fail "$1: signed in as '$user' and not as student"
    user=$(signed_in_as "$2" student wrong)
    [ "$user" != student ] || fail "$1: a wrong password signs in"
    # The page redirects until the session cookie comes back
    curl -s -L -c "$OUT/cookies" -b "$OUT/cookies" -o "$OUT/guest.html" "$2/f/welcome/normal/render.uP"
    grep -q 'up-portlet-wrapper' "$OUT/guest.html" ||
        fail "$1: the guest page has no portlet"
    echo "$1: student signs in, a wrong password doesn't, and the guest page has portlets"
}

check_user() {  # check_user <container> <user id>: who runs the portal
    local user
    user=$(docker exec "$1" stat -c %u /proc/1)
    [ "$user" = "$2" ] || fail "$1 runs as user $user and not as $2"
}

check_stop() {  # check_stop <container>: Tomcat stops when Docker asks it to, before Docker kills it
    local code
    docker stop -t 60 "$1" > /dev/null
    code=$(docker inspect -f '{{.State.ExitCode}}' "$1")
    [ "$code" = 143 ] || fail "$1 ended with exit code $code and not with 143"
}

cli() {  # cli <name of the log> <task and arguments...>: runs a task in the CLI image
    local log="$OUT/$1.log"
    shift
    if ! docker run --pull=never --rm --network host "${MOUNTS[@]+"${MOUNTS[@]}"}" -v "$OUT:/data-out" \
        "$CLI" "$@" > "$log" 2>&1; then
        tail -n 40 "$log" | cut -c1-300
        fail "uportal-cli $* failed (see $log)"
    fi
}

check_web() {
    echo "==== $WEB"
    # User 1234 stands for the user that a platform such as OpenShift chooses
    docker run --pull=never -d --name uportal-check-web --network host --user 1234:1234 "$WEB" > /dev/null || fail "$WEB doesn't start"
    wait_until_healthy uportal-check-web 300
    check_sign_in "$WEB" http://localhost:8080/uPortal
    check_user uportal-check-web 1234
    check_stop uportal-check-web
    docker rm uportal-check-web > /dev/null

    echo "==== $WEB, read-only"
    # As docs/docker-images.md describes it
    docker run --pull=never -d --name uportal-check-web --network host --memory 2g \
        --read-only --cap-drop ALL --security-opt no-new-privileges --tmpfs /tmp --tmpfs /tomcat/temp \
        --tmpfs /tomcat/work --tmpfs /tomcat/logs --tmpfs /tomcat/webapps/uPortal/WEB-INF/index \
        "$WEB" > /dev/null || fail "$WEB doesn't start with a read-only root file system"
    wait_until_healthy uportal-check-web 300
    check_sign_in "$WEB" http://localhost:8080/uPortal
    check_user uportal-check-web 1000
    heap=$(docker exec uportal-check-web java -XX:+PrintFlagsFinal -version 2> /dev/null | awk '$2 == "MaxHeapSize" { print $4 / 1048576 }')
    [ "$heap" = 1024 ] || fail "the heap is $heap MB in a container of 2 GB, and not half of it"
    if docker exec uportal-check-web sh -c 'tr "\\0" "\\n" < /proc/1/cmdline' | grep -e '-Xmx'; then
        fail "something sets a heap of a fixed size"
    fi
    check_stop uportal-check-web
}

check_cli() {
    echo "==== $CLI"
    definition=portlet-definition/$ENTITY.portlet-definition.xml
    cli export-first :overlays:uPortal:dataExport -Dtype=portlet-definition -Ddir=/data-out/first
    [ -s "$OUT/first/$definition" ] || fail "the export has no $definition"
    if grep -q "$DESCRIPTION" "$OUT/first/$definition"; then
        fail "the database already has the description that the import sets;  run portalInit again"
    fi
    sed "s#<desc>.*</desc>#<desc>$DESCRIPTION</desc>#" "$OUT/first/$definition" > "$OUT/import/$ENTITY.portlet-definition.xml"
    cli import :overlays:uPortal:dataImport "-Dfile=/data-out/import/$ENTITY.portlet-definition.xml"
    cli export-second :overlays:uPortal:dataExport -Dtype=portlet-definition -Ddir=/data-out/second
    grep -q "<desc>$DESCRIPTION</desc>" "$OUT/second/$definition" ||
        fail "the second export doesn't have the imported description"
    echo "$CLI: exported $(find "$OUT/first" -type f | wc -l) definitions, and the import changed one"
    docker rm -f uportal-check-web > /dev/null
}

check_demo() {
    echo "==== $DEMO"
    docker run --pull=never -d --name uportal-check-demo -p "127.0.0.1:$DEMO_PORT:8080" "${MOUNTS[@]+"${MOUNTS[@]}"}" \
        "$DEMO" > /dev/null || fail "$DEMO doesn't start"
    wait_until_healthy uportal-check-demo 900
    check_user uportal-check-demo 1000
    check_sign_in "$DEMO" "http://localhost:$DEMO_PORT/uPortal"
    # A dump of the demo database was there when the image was built, and it fits
    if ls db-dumps/hsqldb-*.dump > /dev/null 2>&1; then
        docker logs uportal-check-demo 2>&1 | grep '^Loaded ' || fail "$DEMO didn't load the dump of its database"
    fi
}

if wanted web; then check_web; fi
if wanted cli; then check_cli; fi
if wanted demo; then check_demo; fi

echo "OK: the images work ($CHECKS)"
