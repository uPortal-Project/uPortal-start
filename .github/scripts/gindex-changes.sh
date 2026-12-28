#!/usr/bin/env bash
# Does this run need G-index? (MOD-D30, MOD-D55, MOD-I306)
#
# G-index loads a large database and runs the portal against it for about an hour, and it
# measures the schema, the queries and the indexes. A push to a topic branch
# (<type>/<topic>) that touches none of those has nothing new for it to measure.
# branches.sh says which branch is a topic, a staging or the integration branch.
# This script says "run" for every other kind of run, and for a topic push only when the push
# changes persistence, SQL, schema, data files or G-index itself:
#
#   - the integration branch, a staging branch (staging/landing-<n>), a manual run and the nightly
#     run always run G-index;
#   - on a topic push, two lists of changed files are compared with the paths below. The first is
#     uPortal-start's own (the topic branch against origin/<integration branch>); the second is
#     the uPortal branch of the same name, if there is one, against uPortal's integration branch.
#     The integration branch is the first name in branches.sh that the repository has.
#   - when the script cannot tell (a branch or a history it cannot fetch), it runs G-index.
#
# Environment:
#   EVENT_NAME   github.event_name
#   BRANCH       github.ref_name
#   START_DIR    a checkout of uPortal-start with the history of origin/<integration branch>
#                (default .)
#   UPORTAL_URL  where to fetch uPortal from; empty skips the uPortal check
#
# It writes run=true or run=false, full=true or full=false and a one-line report to
# $GITHUB_OUTPUT (to standard output when
# that is unset), and the files that matched, or "no matching changes, G-index skipped", to the job
# summary, the log and a notice annotation. The API doesn't return job summaries, but it does return
# the annotations of a job, and the workflow prints the report again in the last step of the job.
#
# Rule of thumb for the paths: when unsure, include the path. A false "run" costs an hour of a
# runner; a false "skip" is caught by the next push to the integration branch, which always runs.
# full says whether G-index runs in full: the whole Playwright suite as part of the workload, then
# the audit again with seeded faults (a dropped and a duplicated index), which must fail it. A
# topic push that runs G-index runs it in full only when it changes G-index itself, its allowlist,
# the schema snapshots or the files that can define indexes in uPortal (FULL_START_PATHS,
# FULL_UPORTAL_PATHS and ENTITY_ANNOTATIONS below). Otherwise it runs the light form: the driver, the analytics jobs and
# the audit, about 15 minutes instead of 39. The staging branches, the integration branch, manual
# and nightly runs, and a topic push the script is unsure about run it in full.
#
# The table test is .github/scripts/gindex-changes.test.sh.
set -uo pipefail

EVENT_NAME=${EVENT_NAME:?EVENT_NAME is not set}
BRANCH=${BRANCH:?BRANCH is not set}
# The branch names: branch_kind, integration_ref and integration_on
# shellcheck source=.github/scripts/branches.sh
. "$(dirname "${BASH_SOURCE[0]}")/branches.sh"
START_DIR=${START_DIR:-.}
UPORTAL_URL=${UPORTAL_URL:-}
LIST_LIMIT=40
FULL=true
# uPortal-start: G-index itself with its allowlist, and the schema snapshots of the harness
FULL_START_PATHS='^(tests/db/gindex/|tests/db/snapshots/|\.github/workflows/g-index\.yml$|\.github/scripts/gindex-changes(\.test)?\.sh$)'
# uPortal: the files that can define tables and indexes: SQL, the Hibernate mappings and
# configuration, orm.xml and the persistence contexts. A changed .java file counts when it has one
# of ENTITY_ANNOTATIONS, at the topic's head or, for a deleted file, on the integration branch.
FULL_UPORTAL_PATHS='(\.sql$|\.hbm\.xml$|\.cfg\.xml$|(^|/)orm\.xml$|(^|/)hibernate[^/]*\.(xml|properties)$|(^|/)[a-z]*persistence[a-z]*context[^/]*\.xml$)'
ENTITY_ANNOTATIONS='@(Entity|Table|Index|JoinTable|CollectionTable|NaturalId)\b'

# uPortal-start: the tests/db scripts and vendor files, the data files, G-index's workflow and this
# script, the Gradle tasks that gindex.sh runs (database, Tomcat, dataInit) and the build files they
# read, the portal and Tomcat settings (data source, pool), and the overlays' versions.
START_PATHS='^(tests/db/|data/|\.github/workflows/g-index\.yml$|\.github/scripts/gindex-changes(\.test)?\.sh$|gradle/tasks/|build\.gradle$|settings\.gradle$|gradle\.properties\.example$|buildSrc/|etc/(portal|hsql|tomcat)/|overlays/(build\.gradle$|[^/]+/build\.gradle$|patches/))'

# uPortal: SQL and Hibernate or JPA mappings and configuration, the data access, the RDBM stores,
# the aggregation of events, the import and export of data, the scripts of uPortal-tools, and the
# Spring contexts and property files that set up the data source and the caches.
UPORTAL_PATHS='(\.sql$|\.hbm\.xml$|\.cfg\.xml$|(^|/)(persistence|orm)\.xml$|(^|/)hibernate[^/]*\.properties$|(^|/)cache-regions\.properties$|(^|/)[a-z]*(persistence|datasource|cache|importexport)[a-z]*context[^/]*\.xml$|^uPortal-webapp/src/main/resources/properties/(db/|rdbm\.properties$|portal\.properties$)|(^|/)(dao|jpa|aggr|rdbm|hibernate|persistence|entity|entities|usertype)(/|$)|(^|/)RDBM[^/]*\.java$|^uPortal-(rdbm|hibernate|db-migrate|io|events|tools)/|^gradle\.properties$|^gradle/[^/]*\.(toml|properties)$)'

finish() {  # finish <true|false> <heading> <one-line report> [markdown lines...]
    local run="$1" heading="$2" report="$3" text note
    shift 3
    text=$(printf '### G-index change check: %s\n\n' "$heading"; if [ $# -gt 0 ]; then printf '%s\n' "$@"; fi)
    echo "$text"
    if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then echo "$text" >> "$GITHUB_STEP_SUMMARY"; fi
    # an annotation message: % first, then the line ends
    note=${text//'%'/'%25'}; note=${note//$'\r'/'%0D'}; note=${note//$'\n'/'%0A'}
    echo "::notice title=G-index change check::$note"
    if [ -n "${GITHUB_OUTPUT:-}" ]; then
        { echo "run=$run"; echo "full=$FULL"; echo "report=$report"; } >> "$GITHUB_OUTPUT"
    else
        echo "run=$run"
        echo "full=$FULL"
        echo "report=$report"
    fi
    exit 0
}

bullets() {  # bullets <label> <files>: the first LIST_LIMIT files, one bullet each
    local label="$1" files="$2" total
    total=$(printf '%s\n' "$files" | wc -l)
    echo "$label ($total):"
    printf '%s\n' "$files" | head -n "$LIST_LIMIT" | sed 's/^/- `/; s/$/`/'
    if [ "$total" -gt "$LIST_LIMIT" ]; then echo "- and $((total - LIST_LIMIT)) more"; fi
}

case "$EVENT_NAME:$(branch_kind "$BRANCH")" in
    push:staging)
        finish true "run" "run: $BRANCH is a staging branch" \
            "$BRANCH is a staging branch, which always runs G-index." ;;
    push:topic) ;;
    *) finish true "run" "run: $EVENT_NAME on $BRANCH is not a push to a topic branch" \
        "$EVENT_NAME on $BRANCH is not a push to a topic branch, so G-index always runs." ;;
esac

# uPortal-start's own changes
if ! integration=$(integration_ref "$START_DIR"); then
    finish true "run" "run: this checkout has no integration branch to compare with" \
        "This checkout has none of origin/${INTEGRATION_BRANCHES[*]}, so G-index runs to be safe."
fi
if ! start_files=$(git -C "$START_DIR" diff --no-renames --name-only "$integration...HEAD" 2>&1); then
    finish true "run" "run: could not compare this push with $integration" \
        "Could not compare this push with $integration, so G-index runs to be safe:" '```' "$start_files" '```'
fi
start_matched=$(printf '%s\n' "$start_files" | grep -E -i -- "$START_PATHS" || true)

# the uPortal branch of the same name, if there is one
uportal_matched=
uportal_note="no uPortal branch named $BRANCH"
if [ -n "$UPORTAL_URL" ]; then
    git ls-remote --exit-code --heads "$UPORTAL_URL" "refs/heads/$BRANCH" > /dev/null 2>&1
    case $? in
        0)
            if ! uportal_integration=$(integration_on "$UPORTAL_URL"); then
                finish true "run" "run: could not find uPortal's integration branch" \
                    "Could not find uPortal's integration branch (${INTEGRATION_BRANCHES[*]}), so G-index runs to be safe."
            fi
            tmp=$(mktemp -d)
            trap 'rm -rf "$tmp"' EXIT
            git -C "$tmp" init -q
            if ! git -C "$tmp" fetch -q --no-tags --filter=blob:none "$UPORTAL_URL" \
                    "+refs/heads/$uportal_integration:refs/remotes/u/integration" "+refs/heads/$BRANCH:refs/remotes/u/topic" 2> "$tmp/fetch.err" ||
                ! uportal_files=$(git -C "$tmp" diff --no-renames --name-only u/integration...u/topic 2>&1); then
                finish true "run" "run: could not compare uPortal's $BRANCH with its $uportal_integration" \
                    "Could not compare uPortal's $BRANCH with its $uportal_integration, so G-index runs to be safe:" '```' "$(cat "$tmp/fetch.err" 2> /dev/null)" "${uportal_files:-}" '```'
            fi
            uportal_matched=$(printf '%s\n' "$uportal_files" | grep -E -i -- "$UPORTAL_PATHS" || true)
            uportal_note="uPortal branch $BRANCH, $(printf '%s\n' "$uportal_files" | grep -c .) changed files"
            ;;
        2) ;;
        *) finish true "run" "run: could not list the branches of uPortal" \
            "Could not list the branches of uPortal, so G-index runs to be safe." ;;
    esac
fi

entity_changed() {  # entity_changed: does a changed uPortal .java file declare an entity or an index?
    local file
    [ -n "${uportal_files:-}" ] || return 1
    while read -r file; do
        [ -n "$file" ] || continue
        # the blobs come on demand from the partial fetch above; a deleted file is read from the
        # integration branch
        if { git -C "$tmp" show "u/topic:$file" 2> /dev/null || git -C "$tmp" show "u/integration:$file" 2> /dev/null; } |
                grep -q -E -- "$ENTITY_ANNOTATIONS"; then
            echo "$file declares an entity or an index, so G-index runs in full"
            return 0
        fi
    done < <(printf '%s\n' "$uportal_files" | grep -E '\.java$')
    return 1
}
if ! printf '%s\n' "$start_files" | grep -q -E -- "$FULL_START_PATHS" &&
    ! printf '%s\n' "${uportal_files:-}" | grep -q -E -i -- "$FULL_UPORTAL_PATHS" &&
    ! entity_changed; then
    FULL=false
fi

if [ -z "$start_matched" ] && [ -z "$uportal_matched" ]; then
    finish false "skipped" "skipped: no matching changes, G-index skipped" "no matching changes, G-index skipped" "" \
        "Checked uPortal-start against $integration ($(printf '%s\n' "$start_files" | grep -c .) changed files) and uPortal ($uportal_note)."
fi

lines=("This push changes files that G-index measures:" "")
if [ -n "$start_matched" ]; then lines+=("$(bullets "uPortal-start" "$start_matched")" ""); fi
if [ -n "$uportal_matched" ]; then lines+=("$(bullets "uPortal branch $BRANCH" "$uportal_matched")" ""); fi
report="run: $(printf '%s\n' "$start_matched" | grep -c .) matching files in uPortal-start"
if [ -n "$start_matched" ]; then report+=" (first: $(printf '%s\n' "$start_matched" | head -n 1))"; fi
report+=", $(printf '%s\n' "$uportal_matched" | grep -c .) in uPortal"
if [ -n "$uportal_matched" ]; then report+=" (first: $(printf '%s\n' "$uportal_matched" | head -n 1))"; fi
finish true "run" "$report" "${lines[@]}"
