#!/usr/bin/env bash
# Puts the images of several architectures, as `docker save` wrote them, into one image for all of
# them, without a registry.
#
#   oci-index.sh <directory> <architecture>=<file> [<architecture>=<file>...]
#
# The new directory is an OCI image layout with one image, called "image". The script deletes each
# file once it is in the layout, because the disk of a runner is small. It prints the digest of the
# image, which `skopeo copy --all --preserve-digests` keeps in a registry.
#
# Needs skopeo and jq, which GitHub's Ubuntu runners have.
set -euo pipefail

[ $# -ge 2 ] || { sed -n '5p' "$0" >&2; exit 2; }
layout=$1
shift
[ ! -e "$layout" ] || { echo "$layout exists already" >&2; exit 1; }

manifests='[]'
for image in "$@"; do
    architecture=${image%%=*}
    file=${image#*=}
    skopeo copy --quiet "docker-archive:$file" "oci:$layout:$architecture"
    rm "$file"
    manifest=$(jq -c --arg name "$architecture" \
        '.manifests[] | select(.annotations["org.opencontainers.image.ref.name"] == $name)' "$layout/index.json")
    config=$(jq -r '.config.digest' "$layout/blobs/$(jq -r '.digest | sub(":"; "/")' <<< "$manifest")")
    platform=$(jq -c '{architecture, os} + (if .variant then {variant} else {} end)' "$layout/blobs/${config/://}")
    if [ "$(jq -r '"\(.os)/\(.architecture)"' <<< "$platform")" != "linux/$architecture" ]; then
        echo "$file isn't for linux/$architecture: $platform" >&2
        exit 1
    fi
    manifests=$(jq -c --argjson manifest "$manifest" --argjson platform "$platform" \
        '. + [($manifest | {mediaType, digest, size}) + {platform: $platform}]' <<< "$manifests")
done

index=$(jq -c '{schemaVersion: 2, mediaType: "application/vnd.oci.image.index.v1+json", manifests: .}' <<< "$manifests")
digest=$(printf %s "$index" | sha256sum | cut -d ' ' -f 1)
printf %s "$index" > "$layout/blobs/sha256/$digest"
jq -n --arg digest "sha256:$digest" --argjson size "$(stat -c %s "$layout/blobs/sha256/$digest")" '{schemaVersion: 2, manifests: [{
    mediaType: "application/vnd.oci.image.index.v1+json", digest: $digest, size: $size,
    annotations: {"org.opencontainers.image.ref.name": "image"}}]}' > "$layout/index.json"
echo "sha256:$digest"
