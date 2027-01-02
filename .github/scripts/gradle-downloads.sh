#!/usr/bin/env bash
# Downloads everything that the jobs of a workflow let Gradle download, into one directory:
#
#   .github/scripts/gradle-downloads.sh <directory>
#
# Run it in uPortal-start with a gradle.properties. The directory then works as GRADLE_RO_DEP_CACHE
# (Gradle's read-only dependency cache), so a job with it asks Maven Central for nothing that is in
# it. Without this, each job of a run downloads about 1 GB, and Maven Central answers some of them
# with 429. A dependency that is missing here is downloaded by the job that needs it.
#
# It resolves the dependencies of this version, of the 5.17 release that the database jobs upgrade
# from, and of a portal with CAS.
set -euo pipefail

target=$1
here=$(cd "$(dirname "$0")" && pwd)
old=$(sed -n 's/^OLD=${OLD_UPORTAL_VERSION:-\(.*\)}$/\1/p' tests/db/migrate.sh)
if [ -z "$old" ]; then
    echo "tests/db/migrate.sh doesn't say which 5.17 release it uses" >&2
    exit 1
fi

mkdir -p "$target"
GRADLE_USER_HOME=$(mktemp -d)
export GRADLE_USER_HOME
trap 'rm -rf "$GRADLE_USER_HOME"' EXIT
# The daemon's JDK, as in the other jobs
echo "org.gradle.java.installations.fromEnv=JAVA_HOME_21_X64" > "$GRADLE_USER_HOME/gradle.properties"

# The HSQLDB that wrote a 5.17 database
read -ra hsqldb <<< "$(sed -n 's/^gradle.args=//p' tests/db/vendors/hsqldb-2.5.1.properties)"

for options in default old cas; do
    echo "==== $options"
    case "$options" in
        default) args=() ;;
        old) args=("-PuPortalVersion=$old" "${hsqldb[@]}") ;;
        cas) args=(-PauthMode=cas) ;;
    esac
    # nodeSetup gets Node.js, which isn't in any configuration
    ./gradlew --no-daemon -q -I "$here/../gradle/resolve-dependencies.gradle" \
        resolveDependencies nodeSetup "${args[@]}" | tee -a "$GRADLE_USER_HOME/log"
done

# 5.17 doesn't have the copy tool
missing=$(grep '^Not resolved:' "$GRADLE_USER_HOME/log" | grep -v ' dbMigrateTool:' | sort -u || true)
if [ -n "$missing" ]; then
    echo "::warning title=Gradle downloads are incomplete::The jobs download these themselves: ${missing//$'\n'/%0A}"
fi

# Gradle's documentation says to leave out the lock files and gc.properties
find "$GRADLE_USER_HOME/caches/modules-2" \( -name '*.lock' -o -name gc.properties \) -delete
mv "$GRADLE_USER_HOME/caches/modules-2" "$target/"
du -sh "$target/modules-2"
