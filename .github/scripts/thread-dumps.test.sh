#!/usr/bin/env bash
# Test of thread-dumps.sh, with a JVM that waits and with a jstack that fails.
#
#   .github/scripts/thread-dumps.test.sh
set -uo pipefail

SCRIPT=$(cd "$(dirname "$0")" && pwd)/thread-dumps.sh
WORK=$(mktemp -d)
pid=
cleanup() {
    [ -z "$pid" ] || kill "$pid" 2> /dev/null
    rm -rf "$WORK"
}
trap cleanup EXIT
failures=0

# check <name> <command>...: the command must succeed
check() {
    local name="$1"
    shift
    if "$@"; then
        echo "ok: $name"
    else
        echo "FAILED: $name"
        printf '%s\n' "$out" | sed 's/^/    /'
        failures=$((failures + 1))
    fi
}

cd "$WORK" || exit 1
cat > Waits.java << 'JAVA'
public class Waits {
    public static void main(String[] args) throws Exception {
        Thread.currentThread().setName("waits-for-the-test");
        System.out.println("started");
        Thread.sleep(600_000);
    }
}
JAVA
"${JAVA_HOME:+$JAVA_HOME/bin/}javac" Waits.java || exit 1
"${JAVA_HOME:+$JAVA_HOME/bin/}java" Waits > started.txt &
pid=$!
for _ in $(seq 100); do
    [ ! -s started.txt ] || break
    sleep 0.1
done

mkdir -p .gradle/hsqldb
echo data > .gradle/hsqldb/uPortal.log
out=$("$SCRIPT" 2>&1)
check "exits 0" test $? = 0
check "dumps the threads of a JVM" grep -q waits-for-the-test ".gradle/tomcat/logs/threads-Waits-$pid.txt"
check "has no dump of jps itself" test -z "$(find .gradle/tomcat/logs -name '*Jps*')"
check "lists HSQLDB's files" grep -q ' 5 .*uPortal\.log$' <<< "$out"

out=$("$SCRIPT" build/cluster 2>&1)
check "writes to the directory it gets" test -s "build/cluster/threads-Waits-$pid.txt"

# A JDK whose jstack gets no answer
mkdir -p jdk/bin
printf '#!/bin/sh\necho "7 org.example.Main"\n' > jdk/bin/jps
printf '#!/bin/sh\necho "7: no answer" >&2\nexit 1\n' > jdk/bin/jstack
chmod +x jdk/bin/*
out=$(JAVA_HOME="$WORK/jdk" "$SCRIPT" 2>&1)
check "exits 0 without an answer" test $? = 0
check "says which JVM didn't answer" grep -q 'No thread dump of org.example.Main (7): 7: no answer' <<< "$out"

printf '#!/bin/sh\n' > jdk/bin/jps
out=$(JAVA_HOME="$WORK/jdk" "$SCRIPT" 2>&1)
check "exits 0 without a JVM" test $? = 0
check "says that no JVM runs" grep -q 'No JVM is running' <<< "$out"

[ "$failures" = 0 ] || exit 1
