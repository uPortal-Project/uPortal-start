#!/usr/bin/env bash
#
# Migration equivalence (MOD-D29 item 1): does the build under test read back exactly the data
# that uPortal 5.17 wrote? See docs/migration-equivalence.md.
#
#   tests/db/equivalence.sh [--keep] copy <source> <target> [-- <extra Gradle arguments>]
#   tests/db/equivalence.sh [--keep] record <vendor> [-- <extra Gradle arguments>]
#
# Both start like a 5.17 portal: uPortal 5.17 (OLD_UPORTAL_VERSION) creates the database with
# dataInit, imports the fixture (tests/db/equivalence/fixture), starts once and exports everything
# (dataExport of uPortal and of News Reader). That export, normalised and with its volatile values
# masked, must equal tests/db/equivalence/reference, apart from exactly the recorded difference
# tests/db/equivalence/vendors/<vendor>.diff, or <family>.diff (mysql, mariadb, ...), if there is
# one. A second export (the first one writes to the database, MOD-I154) is what the build under
# test must reproduce. On SQL Server, where 5.17 keeps only windows-1252 text (MOD-I196), the
# fixture and the reference are first converted to that code page (tests/db/equivalence/code_page.py).
# On Oracle, where 5.17 can't export layout profiles (MOD-I200), 5.17 doesn't export: the build
# under test's export, masked, must equal the reference apart from the vendor's recorded diff. A copy
# into Oracle must also differ by exactly vendors/oracle.diff: Oracle keeps empty text as null.
#
#   copy      The build under test (NEW_UPORTAL_VERSION) creates <target> with dataInit, dbMigrate copies <source> into
#             it (--target-profile 6.0, --source-zone of the run's zone: MOD-I141), and the build
#             under test starts on <target> and exports; identical to 5.17's export of <source>,
#             unmasked, apart from exactly tests/db/equivalence/copy-6.0.diff: the fixture's
#             definitions of portlets that web components replaced (MOD-I133). Timestamps compare in
#             whole seconds when one side keeps less precision than the other (MySQL/MariaDB
#             DATETIME, SQL Server datetime: MOD-I95).
#   record    Only 5.17 runs, and its masked export becomes the new reference (on hsqldb; see the
#             doc).
#
# Options:
#   --keep     leave the database containers running
#
# Environment:
#   OLD_UPORTAL_VERSION   the 5.17 release that writes the data (default 5.17.9)
#   NEW_UPORTAL_VERSION   the build under test (default: uPortalVersion in gradle.properties)
#   EQUIVALENCE_CODE_PAGE the code page to convert the fixture to (default: cp1252 when the 5.17
#                         side is SQL Server, else none); e.g. cp1252 to try SQL Server's on hsqldb
#   EQUIVALENCE_ZONE      the time zone of every JVM the run starts (default UTC); 5.17 stores some
#                         timestamps in it, and the copy converts them from it (MOD-I141)
#
# Needs Docker for every vendor but hsqldb, and the build under test's uPortal-db-migrate for copy.
# Everything a run produces is in build/db-equivalence/<source-to-target|record-vendor>/. On GitHub
# Actions the results go to the job summary and every difference becomes an annotation.
# Exit status: 0 when every comparison matched, 1 otherwise, 2 for a usage error.
#
set -uo pipefail

cd "$(dirname "$0")/../.." || exit 1
ROOT=$(pwd)

RECORD=false
KEEP=false
ARGS=()
GRADLE_EXTRA=()
while [ $# -gt 0 ]; do
    case "$1" in
        --keep) KEEP=true ;;
        --) shift; GRADLE_EXTRA=("$@"); break ;;
        -h|--help) sed -n '2,47p' "$0"; exit 0 ;;
        -*) echo "Unknown option: $1" >&2; exit 2 ;;
        *) ARGS+=("$1") ;;
    esac
    shift
done

MODE=${ARGS[0]:-}
case "$MODE" in
    record) [ ${#ARGS[@]} -eq 2 ] || { echo "Usage: $0 [--keep] record <vendor>" >&2; exit 2; }
        RECORD=true; SOURCE=${ARGS[1]}; TARGET=${ARGS[1]}; NAME="record-$SOURCE" ;;
    copy) [ ${#ARGS[@]} -eq 3 ] || { echo "Usage: $0 [--keep] copy <source> <target>" >&2; exit 2; }
        SOURCE=${ARGS[1]}; TARGET=${ARGS[2]}; NAME="$SOURCE-to-$TARGET"
        if [ "$SOURCE" = "$TARGET" ]; then echo "Source and target must be different databases" >&2; exit 2; fi ;;
    *) echo "Usage: $0 [--keep] copy <source> <target> | record <vendor> [-- <gradle args>]" >&2; exit 2 ;;
esac
for v in "$SOURCE" "$TARGET"; do
    if [ ! -f "tests/db/vendors/$v.properties" ]; then
        echo "Unknown vendor $v; vendors: $(cd tests/db/vendors && ls ./*.properties | sed 's#^\./##; s/\.properties$//' | tr '\n' ' ')" >&2
        exit 2
    fi
done

OLD=${OLD_UPORTAL_VERSION:-5.17.9}
NEW=${NEW_UPORTAL_VERSION:-$(sed -n 's/^uPortalVersion=//p' gradle.properties 2>/dev/null | tr -d '\r' | tail -1)}
if [ -z "$NEW" ]; then
    echo "No build under test: set NEW_UPORTAL_VERSION or uPortalVersion in gradle.properties" >&2
    exit 2
fi
if [ "$RECORD" = true ] && [ "${OLD%%.*}" != 5 ]; then
    echo "The reference is recorded with uPortal 5.17 code only (OLD_UPORTAL_VERSION=$OLD)" >&2
    exit 2
fi

# 5.17 stores some timestamps as the JVM's local clock time; the build under test stores them in
# UTC and a copy into 6.0 converts them (MOD-I141). Every JVM of the run (5.17's, the build under
# test's, the copy tool's) runs in one zone, which the copy is told as --source-zone
ZONE=${EQUIVALENCE_ZONE:-UTC}
if [ ! -f "/usr/share/zoneinfo/$ZONE" ]; then
    echo "Unknown time zone EQUIVALENCE_ZONE=$ZONE (no /usr/share/zoneinfo/$ZONE)" >&2
    exit 2
fi
export TZ="$ZONE"

HTTP_PORT=8080
for arg in "${GRADLE_EXTRA[@]+"${GRADLE_EXTRA[@]}"}"; do
    case "$arg" in -PtomcatHttpPort=*) HTTP_PORT="${arg#-PtomcatHttpPort=}" ;; esac
done

# Exported file names are user, group and portlet names (Unicode in the fixture): the JVMs need a
# UTF-8 file system encoding, which they take from the locale
if [ "$(locale charmap 2>/dev/null)" != UTF-8 ]; then
    export LC_ALL=C.UTF-8
fi

# shellcheck source=tests/db/lib.sh
. tests/db/lib.sh

EQ=tests/db/equivalence
OUT="build/db-equivalence/$NAME"
rm -rf "$OUT"
mkdir -p "$OUT"
FAILED=()
RESULTS=()

step() {  # step <name> <log> <command...>: run, log and time a step (see phase_begin); remember a failure
    local name="$1" log="$OUT/$2" status
    shift 2
    phase_begin "$name"
    "$@" 2>&1 | tee "$log"
    status=${PIPESTATUS[0]}
    phase_end "$status"
    if [ "$status" -ne 0 ]; then FAILED+=("$name (see $log)"); fi
    return "$status"
}

family() {  # family <vendor>: the vendor without its version or edition (oracle-xe-21 is oracle)
    local name="${1%%-[0-9]*}"
    echo "${name%-xe}"
}

vendor_diff() {  # vendor_diff <vendor>: the recorded difference of 5.17's export on the vendor
    if [ -f "$EQ/vendors/$1.diff" ]; then
        echo "$EQ/vendors/$1.diff"
    else
        echo "$EQ/vendors/$(family "$1").diff"
    fi
}

empty_text_diff() {  # empty_text_diff: what a copy into Oracle changes, which keeps empty text as null
    if [ "$(family "$TARGET")" = oracle ]; then vendor_diff "$TARGET"; fi
}

code_page() {  # code_page <vendor>: the code page 5.17's text columns keep on the vendor, if not Unicode
    case "$(family "$1")" in
        sqlserver) echo cp1252 ;;  # varchar on the default collation (MOD-I196)
    esac
}

# The fixture and the reference this run uses: converted to the source's code page, if it has one
FIXTURE="$EQ/fixture"
REFERENCE="$EQ/reference"
CODE_PAGE=${EQUIVALENCE_CODE_PAGE-$(code_page "$SOURCE")}
if [ -n "$CODE_PAGE" ]; then
    if [ "$RECORD" = true ]; then
        echo "Record the reference on a Unicode database (hsqldb), not on $SOURCE ($CODE_PAGE)" >&2
        exit 2
    fi
    FIXTURE="$OUT/fixture-$CODE_PAGE"
    REFERENCE="$OUT/reference-$CODE_PAGE"
fi

# The portlets still create varchar columns on SQL Server, so a copy into it can't hold News Reader's
# Unicode feed. uPortal's own data stays as it is
NEWS_CODE_PAGE=
if [ "$RECORD" = false ] && [ -z "$CODE_PAGE" ]; then NEWS_CODE_PAGE=$(code_page "$TARGET"); fi
if [ -n "$NEWS_CODE_PAGE" ]; then
    FIXTURE="$OUT/fixture-news-$NEWS_CODE_PAGE"
    REFERENCE="$OUT/reference-news-$NEWS_CODE_PAGE"
fi

convert_news_reader() {  # the fixture and the reference with News Reader's files in the code page
    local tree
    for tree in fixture reference; do
        cp -R "$EQ/$tree" "$OUT/$tree-news-$NEWS_CODE_PAGE" &&
            rm -r "$OUT/$tree-news-$NEWS_CODE_PAGE/news-reader" &&
            python3 -B tests/db/equivalence/code_page.py "$NEWS_CODE_PAGE" "$EQ/$tree/news-reader" \
                "$OUT/$tree-news-$NEWS_CODE_PAGE/news-reader" || return 1
    done
}

convert_to_code_page() {  # the fixture and the reference as a 5.17 database on $SOURCE can hold them
    python3 -B tests/db/equivalence/code_page.py "$CODE_PAGE" "$EQ/fixture" "$FIXTURE" &&
        python3 -B tests/db/equivalence/code_page.py "$CODE_PAGE" "$EQ/reference" "$REFERENCE"
}

# The bundled portlets other than News Reader keep no data that dataExport covers, so only uPortal
# and News Reader are deployed
deploy() {  # deploy <vendor> <version> [extra tasks]: deploy for the vendor, then the extra tasks
    local vendor="$1" version="$2"
    shift 2
    use_vendor "$vendor"
    gradle -PdbVendor="$vendor" -PuPortalVersion="$version" tomcatInstall \
        :overlays:uPortal:tomcatDeploy :overlays:NewsReaderPortlet:tomcatDeploy "$@"
}

create_database() {  # create_database <vendor> <version>: an empty uPortal database, as dataInit makes it
    deploy "$1" "$2" dbWait dbSetup :overlays:uPortal:dataInit :overlays:NewsReaderPortlet:dataInit
}

# Why an entity failed to import or export is only in the reports of dataImport and dataExport:
# keep them with the logs, and show their start in the job log
show_reports() {  # show_reports <import|export>
    local report
    while IFS= read -r report; do
        mkdir -p "$OUT/$(dirname "$report")"
        cp "$report" "$OUT/$report"
        echo "==== $report"
        head -n 40 "$report"
        # A stack trace's cause comes after its first 40 lines
        grep -E '^(Caused by|[[:space:]]*[A-Za-z0-9_.$]+(Exception|Error):)' "$report" | sort -u | head -n 10
    done < <(find overlays/*/build/data-"$1"-reports -type f 2>/dev/null | sort)
}

import_fixture() {  # import_fixture <vendor> <version>
    use_vendor "$1"
    rm -rf overlays/*/build/data-import-reports
    if gradle -PdbVendor="$1" -PuPortalVersion="$2" :overlays:uPortal:dataImport -Ddir="$ROOT/$FIXTURE/uportal" &&
        gradle -PdbVendor="$1" -PuPortalVersion="$2" :overlays:NewsReaderPortlet:dataImport -Ddir="$ROOT/$FIXTURE/news-reader"; then
        return 0
    fi
    show_reports import
    return 1
}

start_once() {  # start_once <vendor>: start the deployed portal, wait for it, stop it
    start_portal "$1" || return 1
    stop_own_tomcat "$1"
}

export_all() {  # export_all <vendor> <version> <dir>
    local vendor="$1" version="$2" dir="$ROOT/$3"
    rm -rf "$dir"
    mkdir -p "$dir/uportal" "$dir/news-reader"
    use_vendor "$vendor"
    rm -rf overlays/*/build/data-export-reports
    if gradle -PdbVendor="$vendor" -PuPortalVersion="$version" :overlays:uPortal:dataExport -Ddir="$dir/uportal" &&
        gradle -PdbVendor="$vendor" -PuPortalVersion="$version" :overlays:NewsReaderPortlet:dataExport -Ddir="$dir/news-reader"; then
        return 0
    fi
    show_reports export
    return 1
}

normalize() {  # normalize <export dir> <normalised dir> [Gradle options]
    local from="$1" to="$2"
    shift 2
    use_vendor ''
    gradle dataExportNormalize -PexportDir="$ROOT/$from" -PnormalizedDir="$ROOT/$to" "$@"
}

compare() {  # compare <title> <expected dir> <actual dir> <labels> <report> [recorded diff...]
    local title="$1" expected="$2" actual="$3" labels="$4" report="$5" status diff diffs=''
    shift 5
    local options=()
    for diff in "$@"; do
        if [ -f "$diff" ]; then diffs="$diffs${diffs:+,}$ROOT/$diff"; fi
    done
    if [ -n "$diffs" ]; then options+=(-PexpectedDiff="$diffs"); fi
    use_vendor ''
    gradle dataExportCompare -Pexpected="$ROOT/$expected" -Pactual="$ROOT/$actual" \
        -PcompareLabels="$labels" -PcompareReport="$ROOT/$report" "${options[@]+"${options[@]}"}" \
        > "$report.log" 2>&1
    status=$?
    if [ "$status" -ne 0 ] && [ ! -f "$report" ]; then
        cat "$report.log"
    fi
    report_result "$title" "$report" "$status"
    return "$status"
}

report_result() {  # report_result <title> <report> <status>: log, summary and annotation
    local title="$1" report="$2" status="$3" summary
    summary=$(sed -n 's/^Compared: //p' "$report" 2>/dev/null)
    if [ "$status" -eq 0 ]; then
        RESULTS+=("| $title | equivalent | ${summary:-} |")
        echo "EQUIVALENT: $title (${summary:-})"
        return 0
    fi
    RESULTS+=("| $title | **DIFFERENT** | ${summary:-see $report} |")
    FAILED+=("$title (see $report)")
    echo "DIFFERENT: $title; the full report follows"
    cat "$report" 2>/dev/null
    github_annotation error "Migration equivalence $NAME: $title" "$(head -n 60 "$report" 2>/dev/null)"
    if [ -n "${GITHUB_STEP_SUMMARY:-}" ] && [ -f "$report" ]; then
        {
            echo "<details><summary>$title: ${summary:-different}</summary>"
            echo
            echo '```diff'
            head -n 400 "$report"
            [ "$(wc -l < "$report")" -le 400 ] || echo "... ($(( $(wc -l < "$report") - 400 )) more lines in the job log)"
            echo '```'
            echo '</details>'
        } >> "$OUT/summary-details.md"
    fi
    return 1
}

cleanup() {
    if [ "$KEEP" = false ]; then
        timed "stop the $SOURCE database" stop_database "$SOURCE"
        if [ "$TARGET" != "$SOURCE" ]; then timed "stop the $TARGET database" stop_database "$TARGET"; fi
    fi
}

write_summary() {
    {
        echo "### Migration equivalence: $NAME"
        echo
        echo "uPortal $OLD wrote the data; the build under test is uPortal $NEW. Time zone: $ZONE."
        echo
        echo "| Check | Result | Files |"
        echo "| --- | --- | --- |"
        printf '%s\n' "${RESULTS[@]+"${RESULTS[@]}"}"
        if [ ${#FAILED[@]} -gt 0 ]; then
            echo
            echo "Failed: $(printf '%s; ' "${FAILED[@]}")"
        fi
        echo
        echo '```'
        printf '%s\n' "${TIMINGS[@]+"${TIMINGS[@]}"}"
        echo '```'
        [ -f "$OUT/summary-details.md" ] && cat "$OUT/summary-details.md"
    } > "$OUT/summary.md"
    if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then cat "$OUT/summary.md" >> "$GITHUB_STEP_SUMMARY"; fi
}

WHOLE_SECONDS=()
if [ "$RECORD" = false ] && [ "$(family "$SOURCE")" != "$(family "$TARGET")" ]; then
    case "$(family "$SOURCE") $(family "$TARGET")" in
        *mysql*|*mariadb*|*sqlserver*) WHOLE_SECONDS=(-PwholeSeconds) ;;
    esac
fi

echo "==== Migration equivalence $NAME: uPortal $OLD writes, uPortal $NEW reads, in $ZONE"
if ! timed "start the $SOURCE database" start_database "$SOURCE" ||
    { [ "$TARGET" != "$SOURCE" ] && ! timed "start the $TARGET database" start_database "$TARGET"; }; then
    FAILED+=("starting the databases")
    cleanup
    write_summary
    exit 1
fi

# 5.17's dataExport fails for every layout profile on Oracle (MOD-I200), so its export can't be
# compared there: the build under test's export is compared with the reference instead
OLD_EXPORTS=true
if [ "$(family "$SOURCE")" = oracle ]; then
    if [ "$RECORD" = true ]; then
        echo "Record the reference on hsqldb: 5.17 can't export on $SOURCE (MOD-I200)" >&2
        exit 2
    fi
    OLD_EXPORTS=false
fi

old_exports() {  # 5.17 exports twice, where it can
    [ "$OLD_EXPORTS" = false ] && return 0
    step "5.17 on $SOURCE: dataExport" old-export.log export_all "$SOURCE" "$OLD" "$OUT/export-5.17-first" &&
        step "normalise the 5.17 export, masked" old-normalize-masked.log normalize "$OUT/export-5.17-first" "$OUT/normalized-5.17-masked" -PmaskVolatile &&
        # Exporting layouts writes a default profile for every user without one (MOD-I154), so the
        # first export changed the database. The build under test is compared with a second export,
        # of the database it will read; the reference with the first, of the database 5.17 left.
        step "5.17 on $SOURCE: dataExport again" old-export-again.log export_all "$SOURCE" "$OLD" "$OUT/export-5.17" &&
        step "normalise the second 5.17 export" old-normalize.log normalize "$OUT/export-5.17" "$OUT/normalized-5.17" "${WHOLE_SECONDS[@]+"${WHOLE_SECONDS[@]}"}"
}

# 1. uPortal 5.17 writes the data, runs once, and exports it
if { [ -z "$CODE_PAGE" ] || step "convert the fixture and the reference to $CODE_PAGE" code-page.log convert_to_code_page; } &&
    { [ -z "$NEWS_CODE_PAGE" ] || step "convert News Reader's fixture to $NEWS_CODE_PAGE" news-code-page.log convert_news_reader; } &&
    step "5.17 on $SOURCE: deploy, dataInit" old-init.log create_database "$SOURCE" "$OLD" &&
    step "5.17 on $SOURCE: import the fixture" old-import.log import_fixture "$SOURCE" "$OLD" &&
    step "5.17 on $SOURCE: start once" old-start.log start_once "$SOURCE" &&
    old_exports; then
    if [ "$RECORD" = true ]; then
        use_vendor ''
        step "record the reference" record.log gradle dataExportRecord -PnormalizedDir="$ROOT/$OUT/normalized-5.17-masked"
    elif [ "$OLD_EXPORTS" = true ]; then
        compare "5.17 on $SOURCE = reference" "$REFERENCE" "$OUT/normalized-5.17-masked" reference,export \
            "$OUT/reference-report.txt" "$(vendor_diff "$SOURCE")"
    else
        RESULTS+=("| 5.17 on $SOURCE = reference | not exported (MOD-I200) | |")
    fi
    OLD_OK=true
else
    OLD_OK=false
fi

# 2. The build under test reads a copy of it
if [ "$RECORD" = false ] && [ "$OLD_OK" = true ]; then
    migrate() {
        use_vendor ''
        gradle -PuPortalVersion="$NEW" dbMigrate -PsourceDbVendor="$SOURCE" -PtargetDbVendor="$TARGET" -PdbMigrateClearTarget \
            -PdbMigrateTargetProfile=6.0 -PdbMigrateSourceZone="$ZONE"
    }
    if [ "$OLD_EXPORTS" = true ]; then
        normalize_current() { normalize "$OUT/export-current" "$OUT/normalized-current" "${WHOLE_SECONDS[@]+"${WHOLE_SECONDS[@]}"}"; }
    else
        # Compared with the reference, so masked the same way
        normalize_current() { normalize "$OUT/export-current" "$OUT/normalized-current" -PmaskVolatile "${WHOLE_SECONDS[@]+"${WHOLE_SECONDS[@]}"}"; }
    fi
    if step "$NEW on $TARGET: deploy, dataInit" new-init.log create_database "$TARGET" "$NEW" &&
        step "dbMigrate $SOURCE to $TARGET (copy, verify)" db-migrate.log migrate &&
        step "$NEW on $TARGET: start once" new-start.log start_once "$TARGET" &&
        step "$NEW on $TARGET: dataExport" new-export.log export_all "$TARGET" "$NEW" "$OUT/export-current" &&
        step "normalise the export of the build under test" new-normalize.log normalize_current; then
        if [ "$OLD_EXPORTS" = true ]; then
            compare "$NEW on $TARGET = 5.17 on $SOURCE" "$OUT/normalized-5.17" "$OUT/normalized-current" 5.17,current \
                "$OUT/equivalence-report.txt" "$EQ/copy-6.0.diff" "$(empty_text_diff)"
        else
            compare "$NEW on $TARGET = reference" "$REFERENCE" "$OUT/normalized-current" reference,current \
                "$OUT/equivalence-report.txt" "$EQ/copy-6.0.diff" "$(vendor_diff "$SOURCE")"
        fi
    fi
fi

cleanup
write_summary
echo "==== Migration equivalence $NAME summary"
printf '%s\n' "${TIMINGS[@]+"${TIMINGS[@]}"}"
github_annotation notice "Migration equivalence $NAME: phase times" "$(printf '%s\n' "${TIMINGS[@]+"${TIMINGS[@]}"}")"
printf '%s\n' "${RESULTS[@]+"${RESULTS[@]}"}"
if [ ${#FAILED[@]} -gt 0 ]; then
    printf 'FAILED: %s\n' "${FAILED[@]}"
    for f in "${FAILED[@]}"; do
        case "$f" in *report*) ;; *) github_annotation error "Migration equivalence $NAME" "$f" ;; esac
    done
    exit 1
fi
echo "OK: $NAME$([ "$RECORD" = true ] && echo ': reference recorded')"
