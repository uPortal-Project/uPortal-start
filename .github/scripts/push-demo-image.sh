#!/usr/bin/env bash
# Pushes the demo image of a release to Docker Hub by hand, for as long as Docker Hub has no OpenID
# Connect for the organization. docs/developer/publish-demo-image.md says when and how.
#
#   push-demo-image.sh <id of the run of "Publish demo image">
#
# It pushes only what that run built, a maintainer approved and the workflow signed. It takes the
# checks and the push from publish-demo-image.yml as they are in your checkout, so check out the default
# branch first. Sign in to both sides before: gh auth login, and skopeo login docker.io.
#
# Needs gh, git, jq, skopeo and yq.
set -euo pipefail

export GITHUB_SERVER_URL=https://github.com GITHUB_REPOSITORY=uPortal-Project/uPortal-start
FILE=.github/workflows/publish-demo-image.yml
WORKFLOW=$(cd "$(dirname "$0")/../.." && pwd)/$FILE
[[ "${1:-}" =~ ^[0-9]+$ ]] || { sed -n '5p' "$0" >&2; exit 2; }
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

run=$(gh api "repos/$GITHUB_REPOSITORY/actions/runs/$1")
if ! jq -e --arg file "$FILE" '(.path | split("@")[0]) == $file and .event == "push" and .conclusion == "success"' \
    <<< "$run" > /dev/null; then
    echo "Run $1 isn't a run of $FILE for a tag that passed" >&2
    exit 1
fi
TAG=$(jq -r .head_branch <<< "$run")
GITHUB_SHA=$(jq -r .head_sha <<< "$run")
export TAG GITHUB_SHA GITHUB_STEP_SUMMARY=/dev/null IMAGE=docker.io/apereo/uportal-demo TLS=true

# Go's yq needs the option. Python's always writes JSON
{ yq -o=json . "$WORKFLOW" || yq . "$WORKFLOW"; } > "$WORK/workflow.json" 2> /dev/null
step() {  # step <name>: runs the step of the job "publish", as GitHub does
    echo "== $1"
    jq -er --arg name "$1" '.jobs.publish.steps[] | select(.name == $name) | .run' "$WORK/workflow.json" > "$WORK/step"
    (cd "$WORK" && bash --noprofile --norc -eo pipefail step)
}

step "Check that the tag is still on this commit"
gh run download "$1" --repo "$GITHUB_REPOSITORY" --name demo-image --dir "$WORK/image"
DIGEST=$(jq -er '.manifests[0].digest' "$WORK/image/index.json")
export DIGEST
# The signature decides whether this digest is the right one. The next step then takes nothing else
# from the file that it was read from
[[ "$DIGEST" =~ ^sha256:[0-9a-f]{64}$ ]]
echo "== Check the signature of $DIGEST"
gh attestation verify "$WORK/image/blobs/sha256/${DIGEST#sha256:}" --repo "$GITHUB_REPOSITORY" \
    --signer-workflow "$GITHUB_REPOSITORY/$FILE" --source-ref "refs/tags/$TAG" --source-digest "$GITHUB_SHA" \
    --deny-self-hosted-runners
step "Check the image"
step "Push the image"
