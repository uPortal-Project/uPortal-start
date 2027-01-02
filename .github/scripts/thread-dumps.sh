#!/usr/bin/env bash
# Writes a thread dump of every running JVM (Tomcat, the HSQLDB server, a Gradle daemon), and
# prints the size and the last change of HSQLDB's files. A job that ran into its time limit runs
# it before it uploads its logs, because they don't say what a hanging process waits for. Always
# exits 0, so the upload that follows still runs.
#
# Usage: thread-dumps.sh [directory]    default: .gradle/tomcat/logs
set -uo pipefail

dir=${1:-.gradle/tomcat/logs}
bin="${JAVA_HOME:+$JAVA_HOME/bin/}"
mkdir -p "$dir"

count=0
while read -r pid main; do
  main=${main##*/}
  case "$main" in
    Jps | *.Jps) continue ;;
  esac
  file="$dir/threads-${main:-unknown}-$pid.txt"
  # A JVM that can't reach a safepoint doesn't answer
  if timeout -k 5 20 "${bin}jstack" -l "$pid" > "$file" 2>&1; then
    echo "Wrote $file"
  else
    echo "No thread dump of $main ($pid): $(tail -n 1 "$file")"
  fi
  count=$((count + 1))
done < <("${bin}jps" -l)
[ "$count" -gt 0 ] || echo "No JVM is running"

# One directory for each server: hsqldb, and hsqldb-<version> in the migration jobs
shopt -s nullglob
hsqldb=(.gradle/hsqldb*/)
if [ ${#hsqldb[@]} -gt 0 ]; then
  ls -lR --time-style=full-iso "${hsqldb[@]}"
fi
exit 0
