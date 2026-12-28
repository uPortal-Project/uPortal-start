#!/usr/bin/env bash
#
# Seeds a job's Gradle home from the integration branch (branches.sh). GitHub's cache is scoped to
# a branch: a push to a topic or staging branch restores only its own branch's entries and the
# default branch's, never the integration branch's. Without a seed, the first push of each new
# branch resolves every dependency from Maven Central again (about 1.2 GB of Gradle home), and each
# branch saves its own 1.2 GB entry into the repository's 10 GB of cache, which pushes out the
# others.
#
# The cache-writing job of Integration uploads its Gradle module cache and wrapper as the artifact
# gradle-home-seed when it passes on the integration branch. On a topic or staging branch this
# script:
#   * writes GRADLE_CACHE_SEEDED=true to $GITHUB_ENV, so that setup-gradle's post step saves
#     nothing: only the integration branch writes the cache that others read;
#   * when the Gradle home has no module cache yet, finds the newest gradle-home-seed artifact that
#     a push run of this repository uploaded on the integration branch, from a run that passed as a
#     whole (not one still running or failed), for the job to download.
# On the integration branch, and on any other branch, it does nothing.
#
# Environment: REPOSITORY (owner/name of this repository), BRANCH (github.ref_name), GRADLE_HOME
# (the Gradle user home), GITHUB_OUTPUT, GITHUB_ENV, and GH_TOKEN for gh.
# Outputs: run-id=<id> when a seed is to be downloaded.
# Exit status: 0, unless an output can't be written. An API failure means "no seed": the job
# resolves every dependency itself, as before.
# The table test is .github/scripts/find-gradle-seed.test.sh.
#
set -uo pipefail

REPOSITORY=${REPOSITORY:?REPOSITORY is not set}
BRANCH=${BRANCH:?BRANCH is not set}
GRADLE_HOME=${GRADLE_HOME:?GRADLE_HOME is not set}
GITHUB_OUTPUT=${GITHUB_OUTPUT:?GITHUB_OUTPUT is not set}
GITHUB_ENV=${GITHUB_ENV:?GITHUB_ENV is not set}
NAME=gradle-home-seed

# shellcheck source=.github/scripts/branches.sh
. "$(dirname "${BASH_SOURCE[0]}")/branches.sh"

kind=$(branch_kind "$BRANCH")
case "$kind" in
    topic | staging) ;;
    *)
        echo "Gradle seed: $BRANCH is $kind, so the job keeps its own cache"
        exit 0
        ;;
esac
echo "GRADLE_CACHE_SEEDED=true" >> "$GITHUB_ENV" || exit 1
if [ -d "$GRADLE_HOME/caches/modules-2/files-2.1" ]; then
    echo "Gradle seed: the Gradle home already has a module cache, so no seed is downloaded"
    exit 0
fi

if ! repository_id=$(gh api "repos/$REPOSITORY" --jq .id 2>&1); then
    echo "Gradle seed: could not read this repository ($repository_id), so none is used"
    exit 0
fi
# Newest first: id, run id, repository id of the run's head, branch of the run
if ! artifacts=$(gh api "repos/$REPOSITORY/actions/artifacts?name=$NAME&per_page=30" \
        --jq '.artifacts | sort_by(.created_at) | reverse | .[] | select(.expired == false) | "\(.id) \(.workflow_run.id) \(.workflow_run.head_repository_id) \(.workflow_run.head_branch)"' 2>&1); then
    echo "Gradle seed: could not list the artifacts named $NAME ($artifacts), so none is used"
    exit 0
fi
while read -r artifact run head branch; do
    [ -n "$artifact" ] || continue
    if [ "$head" != "$repository_id" ]; then
        echo "Artifact $artifact (run $run) comes from another repository; not used"
        continue
    fi
    if [ "$(branch_kind "$branch")" != integration ]; then
        echo "Artifact $artifact (run $run) comes from branch '$branch'; not used"
        continue
    fi
    if ! run_info=$(gh api "repos/$REPOSITORY/actions/runs/$run" --jq '"\(.event) \(.conclusion)"' 2>&1); then
        echo "Could not read run $run ($run_info); not used"
        continue
    fi
    if [ "$run_info" != "push success" ]; then
        echo "Artifact $artifact comes from run $run ($run_info), not a passing push run; not used"
        continue
    fi
    echo "run-id=$run" >> "$GITHUB_OUTPUT" || exit 1
    echo "Gradle seed: artifact $artifact of run $run on $branch"
    exit 0
done <<< "$artifacts"
echo "Gradle seed: no seed from the integration branch, so the job resolves every dependency (through the Maven Central mirror unless CENTRAL_MIRROR is off)"
exit 0
