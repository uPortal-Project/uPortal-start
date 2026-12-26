#!/usr/bin/env bash
# Runs the steps of publish-demo-image.yml that check and push the demo image, as they are in that
# file, with another registry in place of Docker Hub, and checks what they do there.
#
#   rehearse-demo-push.sh <registry> <digest>
#
# <registry> is an empty registry without TLS, such as localhost:5000. The image is in the directory
# "image", as in the workflow. Needs skopeo, jq, yq and docker, which GitHub's Ubuntu runners have.
set -euo pipefail

WORKFLOW=$(cd "$(dirname "$0")/.." && pwd)/workflows/publish-demo-image.yml
export IMAGE=$1/apereo/uportal-demo DIGEST=$2 TLS=false GITHUB_STEP_SUMMARY=/dev/null
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

# Go's yq, which GitHub's runners have, needs the option. Python's always writes JSON
{ yq -o=json . "$WORKFLOW" || yq . "$WORKFLOW"; } > "$WORK/workflow.json" 2> /dev/null
script() {  # script <name of a step>: its text
    jq -er --arg name "$1" '.jobs.publish.steps[] | select(.name == $name) | .run' "$WORK/workflow.json"
}
script "Check the image" > "$WORK/check"
script "Push the image" > "$WORK/push"
# As GitHub runs a step with "shell: bash"
run() { bash --noprofile --norc -eo pipefail "$WORK/$1" > "$WORK/log" 2>&1; }

fail() { echo "FAILED: $*" >&2; cat "$WORK/log" >&2; exit 1; }
digest_of() { skopeo inspect --tls-verify=false --format '{{.Digest}}' "docker://$IMAGE:$1"; }
expect() { [ "$(digest_of "$1")" = "$2" ] || fail "$1 is $(digest_of "$1") and not $2"; echo "ok    $3"; }

run check || fail "the check of the image"
echo "ok    the image has the digest, and each part that is there has its own"
if DIGEST=sha256:$(printf '0%.0s' {1..64}) run check; then fail "the check takes another digest"; fi
echo "ok    another digest is refused"
part=$(find image/blobs/sha256 -type f ! -name "${DIGEST#sha256:}" | head -n 1)
cp "$part" "$WORK/part"
echo x >> "$part"
if run check; then fail "the check takes a changed part"; fi
cp "$WORK/part" "$part"
echo "ok    a changed part is refused"

# Files that name two images, of which jq reads the right one and skopeo the other
skopeo copy --quiet oci:image:image oci:other:image
cp other/blobs/sha256/* image/blobs/sha256/
wrong=$(jq -r '.manifests[0].digest' other/index.json)
cp image/index.json "$WORK/index.json"
wrong_index=$(jq -c '.' other/index.json)
raw_digest() { skopeo inspect --raw oci:image:image | sha256sum | cut -d ' ' -f 1; }
for trick in documents keys; do
    case "$trick" in
        documents) printf '%s\n' "$wrong_index" "$(cat "$WORK/index.json")" > image/index.json ;;
        keys) printf '{"schemaVersion":2,"manifests":%s,"Manifests":%s}\n' "$(jq -c .manifests "$WORK/index.json")" \
            "$(jq -c .manifests <<< "$wrong_index")" > image/index.json ;;
    esac
    [ "sha256:$(raw_digest)" = "$wrong" ] || fail "the trick with two $trick doesn't fool skopeo, so it tests nothing"
    run check || fail "the check of the image with two $trick"
    [ "sha256:$(raw_digest)" = "$DIGEST" ] || fail "the image with two $trick would be pushed as $(raw_digest)"
    echo "ok    a file with two $trick doesn't change what is pushed"
done
rm -r other

if TAG=v0.1.0 run push; then fail "a registry that doesn't list its tags"; fi
echo "ok    nothing is pushed when the tags can't be listed"

# Another image, for what is in the registry already
skopeo copy --quiet --dest-tls-verify=false oci:image:image "docker://$IMAGE:other"
other=$(digest_of other)
[ "$other" != "$DIGEST" ] || fail "the other image is the same"

TAG=v0.1.0 run push || fail "the first version"
expect 0.1.0 "$DIGEST" "a new version is pushed, with its digest"
expect latest "$DIGEST" "it is the latest"
TAG=v0.1.0 run push || fail "the same version again"
echo "ok    the same image again is no error"

for tag in 0.10.0 latest; do
    skopeo copy --quiet --dest-tls-verify=false "oci:image:image" "docker://$IMAGE:$tag"
done
TAG=v0.9.1 run push || fail "a patch of an older version"
expect 0.9.1 "$DIGEST" "a patch of an older version is pushed"
expect latest "$other" "it doesn't become the latest"
if TAG=v0.10.0 run push; then fail "a version is replaced"; fi
expect 0.10.0 "$other" "a version that exists isn't replaced"
for tag in 0.2.0 v0.2.0-RC1 'v0.2.0;id' latest; do
    if TAG=$tag run push; then fail "the tag $tag is taken"; fi
done
echo "ok    other tags are refused"

docker buildx imagetools inspect "$IMAGE@$DIGEST"
docker run --rm --entrypoint java "$IMAGE@$DIGEST" -version
