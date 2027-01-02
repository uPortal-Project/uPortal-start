#!/usr/bin/env bash
# Table test of the step of publish-demo-image.yml that compares the tag with the commit of the run. It
# takes the step's text from that file and runs it against small repositories in place of GitHub.
# rehearse-demo-push.sh tests the other steps of that job.
#
#   .github/scripts/publish-demo-image.test.sh
#
# Needs git, jq and yq.
set -uo pipefail

WORKFLOW=$(cd "$(dirname "$0")/.." && pwd)/workflows/publish-demo-image.yml
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
failures=0
cases=0

# Go's yq, which GitHub's runners have, needs the option. Python's always writes JSON
{ yq -o=json . "$WORKFLOW" || yq . "$WORKFLOW"; } > "$WORK/workflow.json" 2> /dev/null
jq -er '.jobs.publish.steps[] | select(.name == "Check that the tag is still on this commit") | .run' \
    "$WORK/workflow.json" > "$WORK/step" || { echo "The step isn't in $WORKFLOW" >&2; exit 1; }

REPO=$WORK/owner/repo
git init -q -b master "$REPO"
in_repo() { git -C "$REPO" -c user.email=test@example.com -c user.name=test -c commit.gpgsign=false -c tag.gpgsign=false "$@"; }
in_repo commit -q --allow-empty -m first
FIRST=$(in_repo rev-parse HEAD)
in_repo commit -q --allow-empty -m second
SECOND=$(in_repo rev-parse HEAD)

row() {  # row <pass or refuse> <what> <tag> <commit of the run>
    local got=refuse
    cases=$((cases + 1))
    if TAG=$3 GITHUB_SHA=$4 GITHUB_SERVER_URL=file://$WORK GITHUB_REPOSITORY=owner/repo \
        bash --noprofile --norc -eo pipefail "$WORK/step" > /dev/null 2>&1; then got=pass; fi
    if [ "$got" = "$1" ]; then
        printf 'ok    %-7s %s\n' "$got" "$2"
    else
        printf 'WRONG expected %s, got %s: %s\n' "$1" "$got" "$2"
        failures=$((failures + 1))
    fi
}

in_repo tag v6.0.0 "$FIRST"
row pass   "a tag on the commit of the run" v6.0.0 "$FIRST"
row refuse "a run of another commit" v6.0.0 "$SECOND"
in_repo tag -f v6.0.0 "$SECOND" > /dev/null
row refuse "an old run, after the tag moved" v6.0.0 "$FIRST"
row pass   "the new run, after the tag moved" v6.0.0 "$SECOND"
in_repo tag -a -m release v6.1.0 "$FIRST"
row pass   "an annotated tag" v6.1.0 "$FIRST"
row refuse "an annotated tag, and its own id in place of the commit" v6.1.0 "$(in_repo rev-parse v6.1.0)"
in_repo tag -f -a -m release v6.1.0 "$SECOND" > /dev/null
row refuse "an old run, after an annotated tag moved" v6.1.0 "$FIRST"
row refuse "a tag that isn't there" v6.2.0 "$FIRST"
in_repo update-ref "refs/heads/refs/tags/v6.2.0" "$FIRST"
in_repo update-ref "refs/tags/old/refs/tags/v6.2.0" "$FIRST"
row refuse "a deleted tag, and other refs that end like it" v6.2.0 "$FIRST"
in_repo tag v6.2.0 "$SECOND"
row refuse "a tag that moved, and other refs that end like it" v6.2.0 "$FIRST"
in_repo update-ref refs/heads/v6.3.0 "$FIRST"
row refuse "a branch with the name of the tag" v6.3.0 "$FIRST"
row refuse "no commit" v6.4.0 ""
mv "$REPO" "$REPO.away"
row refuse "a repository that doesn't answer" v6.0.0 "$SECOND"

echo "$cases rows, $failures failed"
[ "$failures" = 0 ]
