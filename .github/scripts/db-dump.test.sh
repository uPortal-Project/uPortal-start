#!/usr/bin/env bash
#
# Tests of etc/db/dump.sh: which dump fits a checkout. It runs the script in a small copy of a
# checkout, with a gradlew that only writes down its tasks and a database that is one file.
# tests/db/dump-check.sh tests the real databases.
#
set -uo pipefail

script=$(cd "$(dirname "$0")/../../etc/db" && pwd)/dump.sh
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work" || exit 2
unset CATALINA_HOME CATALINA_BASE PORTAL_HOME DB_DUMP_DIR
failed=0

mkdir -p etc/db data overlays/uPortal/src overlays/uPortal/build buildSrc/src gradle/tasks \
    .gradle/tomcat/webapps/uPortal/WEB-INF/lib .gradle/tomcat/portal .gradle/hsqldb
cp "$script" etc/db/dump.sh
echo layout > data/student.xml
echo '#!/bin/sh' > overlays/uPortal/src/a
echo task > gradle/tasks/a.gradle
echo source > buildSrc/src/a
echo x > build.gradle; echo x > settings.gradle
# A port that nothing listens on
echo hsqlPort=1 > gradle.properties
echo jar > .gradle/tomcat/webapps/uPortal/WEB-INF/lib/uPortal-core-1.jar
echo out > overlays/uPortal/build/a
echo jar > .gradle/tomcat/webapps/uPortal/WEB-INF/lib/other-1.jar
printf 'hibernate.connection.url=a\nlocale=en\n' > .gradle/tomcat/portal/global.properties
cat > gradlew << 'STUB'
#!/bin/sh
echo "$*" >> tasks.txt
case "$*" in *dataInit*) cat data/student.xml > .gradle/hsqldb/uPortal.script ;; esac
STUB
chmod +x gradlew

check() {  # check <what> <expected> <actual>
    if [ "$2" = "$3" ]; then echo "ok: $1"; else echo "FAILED: $1: expected '$2', got '$3'"; failed=1; fi
}
init() {  # init: "dataInit" or "loaded"
    : > tasks.txt
    rm -f .gradle/hsqldb/*
    etc/db/dump.sh init hsqldb > out.txt 2>&1 || { echo "failed: $(cat out.txt)"; return; }
    if grep -q dataInit tasks.txt; then echo dataInit; else echo loaded; fi
}

etc/db/dump.sh load hsqldb > out.txt 2>&1
check "load without a dump" 3 $?
check "the first init" dataInit "$(init)"
check "the second init" loaded "$(init)"
check "its data" layout "$(cat .gradle/hsqldb/uPortal.script)"

echo 'other layout' > data/student.xml
etc/db/dump.sh load hsqldb > out.txt 2>&1
check "load after a change of the data" 3 $?
check "it names the old dump" 1 "$(grep -c "isn't used" out.txt)"
check "init after a change of the data" dataInit "$(init)"
check "init again" loaded "$(init)"
check "the changed data" 'other layout' "$(cat .gradle/hsqldb/uPortal.script)"
echo layout > data/student.xml
check "init after the data is as before" loaded "$(init)"

change() {  # change <what> <expected> <file> <line>: adds a line to the file, and takes it away again
    cp "$3" saved
    echo "$4" >> "$3"
    etc/db/dump.sh load hsqldb > out.txt 2>&1
    check "load after a change of $1" "$2" $?
    cp saved "$3"
}
change "the version" 3 gradle.properties uPortalVersion=2
change "an overlay" 3 overlays/uPortal/src/a x
change "a task" 3 gradle/tasks/a.gradle x
change "uPortal's jar" 3 .gradle/tomcat/webapps/uPortal/WEB-INF/lib/uPortal-core-1.jar x
change "a setting" 3 .gradle/tomcat/portal/global.properties a=b
change "the database's address" 0 .gradle/tomcat/portal/global.properties hibernate.connection.username=x
change "a build output" 0 overlays/uPortal/build/a x 2> /dev/null

# The directories that build.properties names, also outside data/
mkdir -p own/data
echo own > own/data/a.xml
printf 'implementation.entities.location = own/data\r\n' > build.properties
etc/db/dump.sh load hsqldb > out.txt 2>&1
check "load with a new build.properties" 3 $?
check "init with build.properties" dataInit "$(init)"
check "init again with it" loaded "$(init)"
change "a file in the directory it names" 3 own/data/a.xml x
echo 'base.entities.location=missing' >> build.properties
etc/db/dump.sh load hsqldb > out.txt 2>&1
check "load with a directory that is missing" 1 $?
rm build.properties

etc/db/dump.sh load hsqldb -- -Pa=b > out.txt 2>&1
check "load with other Gradle arguments" 3 $?
etc/db/dump.sh load hsqldb > out.txt 2>&1
check "load without them" 0 $?

cp -R .gradle/tomcat elsewhere
CATALINA_BASE=elsewhere etc/db/dump.sh load hsqldb > out.txt 2>&1
check "load with another Tomcat" 3 $?
mkdir settings
echo a=b > settings/global.properties
PORTAL_HOME=settings etc/db/dump.sh load hsqldb > out.txt 2>&1
check "load with another portal.home" 3 $?

mv .gradle/tomcat/webapps/uPortal/WEB-INF/lib/other-1.jar .gradle/tomcat/webapps/uPortal/WEB-INF/lib/other-2.jar
etc/db/dump.sh load hsqldb > out.txt 2>&1
check "load after a change of a library" 3 $?
rm gradle.properties
etc/db/dump.sh load hsqldb > out.txt 2>&1
check "load without gradle.properties" 1 $?

exit $failed
