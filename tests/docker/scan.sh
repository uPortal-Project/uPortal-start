#!/usr/bin/env bash
#
# Looks for known vulnerabilities in Docker images, and writes their bills of materials (SBOM).
#
#   tests/docker/scan.sh [--libraries] [--details] <image>...
#       fails if an image has a high or critical vulnerability that an update fixes. The JDK isn't
#       a package of the operating system, and the scanner doesn't look at it
#   tests/docker/scan.sh --sbom <file> <image>
#       writes what is in the image to the file, in CycloneDX's JSON format
#
# Options:
#   --libraries  look at the Java and JavaScript libraries too, not only at the packages of the
#                operating system
#   --details    print the findings. Don't use it in CI: the logs of a public repository are public,
#                and a finding isn't, until it is fixed
#
# The scanner (tests/docker/scanner.properties) gets a copy of the image, no network and no access to
# Docker. Only the download of its database, before that, has the network. The database is kept in
# SCAN_CACHE (default build/docker-scan). With SCAN_OFFLINE=1 the one there is used as it is.
#
# Exit status: 0 nothing found, 1 something found, 2 not scanned.
#
set -euo pipefail

cd "$(dirname "$0")/../.."
SCANNER=$(sed -n 's/^trivy.image=//p' tests/docker/scanner.properties)
CACHE=${SCAN_CACHE:-build/docker-scan}
TYPES=os
DETAILS=false
SBOM=
usage() { sed -n '3,17p' "$0" >&2; exit 2; }
while [ $# -gt 0 ]; do
    case "$1" in
        --libraries) TYPES=os,library ;;
        --details) DETAILS=true ;;
        --sbom) SBOM=${2:-}; [ -n "$SBOM" ] || usage; shift ;;
        -*) usage ;;
        *) break ;;
    esac
    shift
done
[ $# -gt 0 ] || usage
[ -z "$SBOM" ] || [ $# -eq 1 ] || usage

mkdir -p "$CACHE"
CACHE=$(cd "$CACHE" && pwd)
# Not in build/, which CI uploads
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
mkdir "$WORK/in" "$WORK/out"

not_scanned() {
    echo "NOT SCANNED: $*" >&2
    if [ -n "${GITHUB_ACTIONS:-}" ]; then echo "::error title=Image scan::not scanned: $*"; fi
    exit 2
}

trivy() {  # trivy <Docker's options> -- <Trivy's options>
    local options=()
    while [ "$1" != -- ]; do options+=("$1"); shift; done
    shift
    docker run --rm --user "$(id -u):$(id -g)" --cap-drop ALL --security-opt no-new-privileges \
        --read-only --tmpfs /tmp "${options[@]}" "$SCANNER" --cache-dir /cache "$@"
}

if [ "${SCAN_OFFLINE:-}" != 1 ]; then
    databases=()
    if [ -z "$SBOM" ]; then databases+=(--download-db-only); fi
    # Says which library a jar is, when the jar itself doesn't
    if [ -n "$SBOM" ] || [ "$TYPES" != os ]; then databases+=(--download-java-db-only); fi
    for database in "${databases[@]}"; do
        trivy -v "$CACHE:/cache" -- image --quiet --no-progress "$database" ||
            not_scanned "the scanner's database can't be downloaded"
    done
fi

scan() {  # scan <Trivy's options>:  of the saved image
    trivy --network none -v "$CACHE:/cache" -v "$WORK/in:/in:ro" -v "$WORK/out:/out" -- image --quiet \
        --input /in/image.tar --cache-backend memory --skip-db-update --skip-java-db-update \
        --skip-version-check --timeout 20m "$@"
}

found=0
for image in "$@"; do
    docker save -o "$WORK/in/image.tar" "$image" || not_scanned "there is no image $image"
    chmod 644 "$WORK/in/image.tar"
    if [ -n "$SBOM" ]; then
        scan --format cyclonedx --output /out/sbom.json || not_scanned "$image"
        mkdir -p "$(dirname "$SBOM")"
        cp "$WORK/out/sbom.json" "$SBOM"
        echo "$image: $(grep -c '"purl"' "$SBOM") components in $SBOM"
        exit 0
    fi
    status=0
    scan --scanners vuln --pkg-types "$TYPES" --severity HIGH,CRITICAL --ignore-unfixed --list-all-pkgs \
        --exit-code 10 --format json --output /out/report.json || status=$?
    case "$status" in 0|10) ;; *) not_scanned "$image" ;; esac
    # Trivy passes an operating system that it doesn't know
    grep -q '"Class": "os-pkgs"' "$WORK/out/report.json" || not_scanned "$image: unknown operating system"
    if [ "$status" = 0 ]; then
        echo "PASS: $image"
    else
        found=1
        echo "FAIL: $image has a vulnerability that an update fixes. For the details, run tests/docker/scan.sh --details on your own machine"
        if [ -n "${GITHUB_ACTIONS:-}" ]; then echo "::error title=Image scan::$image fails"; fi
        if [ "$DETAILS" = true ]; then
            trivy --network none -v "$CACHE:/cache" -v "$WORK/out:/out:ro" -- convert --quiet --format table /out/report.json
        fi
    fi
done
exit "$found"
