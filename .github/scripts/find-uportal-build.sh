#!/usr/bin/env bash
#
# Finds an earlier build of the uPortal commit that this run tests (MOD-I342), so that the
# "Build uPortal" job can reuse it instead of building the same commit again. Integration,
# Migration equivalence, G-index and HTTP replay each build uPortal, often the same commit, minutes
# apart.
#
# Each build uploads ~/.m2/repository/org/jasig/portal as the artifact uportal-m2-<commit>, with
# the file uportal-build.txt that names the repository and commit it was built from. This script
# lists the artifacts of that name in this repository and picks the newest one that:
#   * has not expired;
#   * comes from a run of this repository itself (not from a fork), started by a push, a manual
#     run or the schedule.
# The job then downloads it and checks uportal-build.txt before it uses it; when anything is
# missing or wrong, it builds.
#
# The workflows of a push that build uPortal (Integration, G-index, Migration equivalence, HTTP
# replay and Docker images) start at the same time, so none of them finds the others' build, and
# more than half of the builds repeated one that another workflow of the same push was doing. So
# when LEADER_WORKFLOW names a workflow file (G-index, Migration equivalence, HTTP replay and
# Docker images give integration.yml) and its push run for HEAD_SHA has a "Build uPortal" job in
# progress, this script waits for that job's artifact: it asks every POLL_SECONDS (20), at most
# MAX_POLLS (18) times, and stops when the job ends. When the leader's job is queued, skipped or
# missing, or its artifact doesn't come, the job builds as before. The leader itself never waits,
# so two jobs never wait for each other.
#
# Environment: REPOSITORY (owner/name of this repository), UPORTAL_REPOSITORY and UPORTAL_SHA (the
# uPortal that choose-uportal.sh chose), GITHUB_OUTPUT, and GH_TOKEN for gh. LEADER_WORKFLOW and
# HEAD_SHA (github.sha) to wait for the leader's build.
# Outputs: artifact=uportal-m2-<commit> always; run-id=<id> when an earlier build was found.
# Exit status: 0, unless the output can't be written. An API failure means "build".
#
set -uo pipefail

REPOSITORY=${REPOSITORY:?REPOSITORY is not set}
UPORTAL_REPOSITORY=${UPORTAL_REPOSITORY:-}
UPORTAL_SHA=${UPORTAL_SHA:-}
GITHUB_OUTPUT=${GITHUB_OUTPUT:?GITHUB_OUTPUT is not set}

if ! [[ "$UPORTAL_SHA" =~ ^[0-9a-f]{40}$ ]]; then
    echo "artifact=uportal-m2-unknown" >> "$GITHUB_OUTPUT"
    echo "No uPortal commit was chosen ('$UPORTAL_SHA'), so uPortal is built"
    exit 0
fi
name="uportal-m2-$UPORTAL_SHA"
echo "artifact=$name" >> "$GITHUB_OUTPUT"

if ! repository_id=$(gh api "repos/$REPOSITORY" --jq .id 2>&1); then
    echo "Could not read this repository ($repository_id), so uPortal is built"
    exit 0
fi

search() {  # search: prints the run id of a build that can be reused; status 1 when there is none
    local artifacts artifact run head_repository event
    # Newest first: id, run id, repository id of the run's head
    if ! artifacts=$(gh api "repos/$REPOSITORY/actions/artifacts?name=$name&per_page=30" \
            --jq '.artifacts | sort_by(.created_at) | reverse | .[] | select(.expired == false) | "\(.id) \(.workflow_run.id) \(.workflow_run.head_repository_id)"' 2>&1); then
        echo "Could not list the artifacts named $name ($artifacts)" >&2
        return 1
    fi
    while read -r artifact run head_repository; do
        [ -n "$artifact" ] || continue
        if [ "$head_repository" != "$repository_id" ]; then
            echo "Artifact $artifact (run $run) comes from another repository; not used" >&2
            continue
        fi
        if ! event=$(gh api "repos/$REPOSITORY/actions/runs/$run" --jq '.event' 2>&1); then
            echo "Could not read run $run ($event); not used" >&2
            continue
        fi
        case "$event" in
            push|workflow_dispatch|schedule) ;;
            *)
                echo "Artifact $artifact comes from a $event run ($run); not used" >&2
                continue
                ;;
        esac
        echo "Reusing the build of $UPORTAL_REPOSITORY@$UPORTAL_SHA from run $run ($event), artifact $artifact" >&2
        echo "$run"
        return 0
    done <<< "$artifacts"
    return 1
}

leader_build() {  # leader_build: prints "<run id> <status>" of the leader's Build uPortal job
    local run status
    run=$(gh api "repos/$REPOSITORY/actions/workflows/$LEADER_WORKFLOW/runs?head_sha=$HEAD_SHA&event=push&per_page=5" \
        --jq '.workflow_runs | sort_by(.id) | reverse | .[0].id // empty' 2> /dev/null) || return 1
    [ -n "$run" ] || return 1
    status=$(gh api "repos/$REPOSITORY/actions/runs/$run/jobs?per_page=100" \
        --jq '[.jobs[] | select(.name == "Build uPortal")][0].status // empty' 2> /dev/null) || return 1
    echo "$run ${status:-none}"
}

found() {
    echo "run-id=$1" >> "$GITHUB_OUTPUT"
    exit 0
}

if run=$(search); then found "$run"; fi

if [ -n "${LEADER_WORKFLOW:-}" ] && [ -n "${HEAD_SHA:-}" ]; then
    if leader=$(leader_build) && [ "${leader#* }" = in_progress ]; then
        echo "Run ${leader%% *} of $LEADER_WORKFLOW is building uPortal for this push; waiting for its build"
        for ((poll = 1; poll <= ${MAX_POLLS:-18}; poll++)); do
            sleep "${POLL_SECONDS:-20}"
            if run=$(search); then found "$run"; fi
            if ! leader=$(leader_build) || [ "${leader#* }" != in_progress ]; then
                # the job ended: its artifact is there now, or it never comes
                if run=$(search); then found "$run"; fi
                echo "Run ${leader%% *} of $LEADER_WORKFLOW ended its build without $name"
                break
            fi
        done
    else
        echo "No build of $LEADER_WORKFLOW in progress for this push (${leader:-none found}), so none is waited for"
    fi
fi

echo "No earlier build of $UPORTAL_REPOSITORY@$UPORTAL_SHA, so uPortal is built"
exit 0
