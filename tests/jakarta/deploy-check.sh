#!/usr/bin/env bash
#
# Deploys transformed (jakarta) WARs on a standalone Tomcat 11, without a portal, and reports for
# each one:  whether its context started, whether each servlet (the portlets' PortletServlet
# included) initialized, whether the classes that portlet.xml and web.xml name and every class in
# WEB-INF/classes load with their members, and whether its JSPs compile.  See
# docs/jakarta-war-transform.md.
#
#   tests/jakarta/deploy-check.sh <tomcat-11.0.x.tar.gz> <shared-lib-dir> <webapp.war>...
#
# <shared-lib-dir> holds the jars for Tomcat's shared/lib, already transformed:  the portlet API,
# Pluto's container API, driver API and tag library, and the person directory API.  It also
# holds javax.annotation-api 1.3.2, as it is:  Tomcat 9's lib had javax.annotation, and 11's
# has only jakarta.annotation.
#
# Environment:
#   WORK           work directory (default build/jakarta-deploy-check);  emptied first
#   PORT           HTTP port (default 8380);  SHUTDOWN_PORT (default 8305)
#   VALIDATE=1     have Tomcat validate web.xml, web-fragment.xml and TLDs against their schemas
#   PORTAL_HOME    the portal's configuration directory (global.properties), such as
#                  .gradle/tomcat/portal after portalInit;  the portlets read their database
#                  settings from it.  Without it, the portlets that need a database don't start.
#   JAVA_HOME      the JDK that runs Tomcat (Tomcat 11 needs 17 or later)
#   ANT_JAR        Apache Ant's ant.jar (org.apache.ant:ant), which Tomcat's JspC needs and Tomcat
#                  doesn't ship;  without it the JSPs are not compiled, and the check fails
#
# Exits non-zero when a context fails to start, a servlet is unavailable, javax.annotation isn't
# visible to a webapp (Tomcat 9 provided it, and Spring needs it for @Resource and
# @PostConstruct;  put javax.annotation-api in <shared-lib-dir>), a class fails to load
# because of a javax or jakarta container API, a JSP fails to compile because of one, or JspC
# doesn't run.  A class or JSP that fails for another reason (an optional dependency the WAR
# doesn't package, a JSP that is broken on javax too) is listed, and doesn't fail the check.
set -euo pipefail

if [ $# -lt 3 ]; then
    sed -n '3,25p' "$0" >&2
    exit 2
fi
abs() { echo "$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"; }
TARBALL=$(abs "$1")
SHARED=$(abs "$2")
shift 2
HERE=$(cd "$(dirname "$0")" && pwd)
WORK=${WORK:-build/jakarta-deploy-check}
PORT=${PORT:-8380}
SHUTDOWN_PORT=${SHUTDOWN_PORT:-8305}
JAVA=${JAVA_HOME:+$JAVA_HOME/bin/}java

rm -rf "$WORK"
mkdir -p "$WORK/results"
WORK=$(cd "$WORK" && pwd)
tar -xzf "$TARBALL" -C "$WORK"
CATALINA_HOME=$(echo "$WORK"/apache-tomcat-*)
export CATALINA_HOME CATALINA_BASE=$CATALINA_HOME
rm -rf "$CATALINA_HOME"/webapps/*

# Ports, shared/lib, and (VALIDATE=1) schema validation of the descriptors
sed -i -e "s/port=\"8080\"/port=\"$PORT\"/" -e "s/port=\"8005\"/port=\"$SHUTDOWN_PORT\"/" "$CATALINA_HOME/conf/server.xml"
sed -i 's|^shared.loader=.*|shared.loader="${catalina.base}/shared/lib","${catalina.base}/shared/lib/*.jar"|' \
    "$CATALINA_HOME/conf/catalina.properties"
mkdir -p "$CATALINA_HOME/shared/lib"
cp "$SHARED"/*.jar "$CATALINA_HOME/shared/lib/"
if [ "${VALIDATE:-0}" = 1 ]; then
    sed -i 's|<Context>|<Context xmlValidation="true" xmlNamespaceAware="true" tldValidation="true">|' \
        "$CATALINA_HOME/conf/context.xml"
fi

NAMES=()
for war in "$@"; do
    war=$(abs "$war")
    name=$(basename "$war" .war)
    NAMES+=("$name")
    mkdir -p "$CATALINA_HOME/webapps/$name"
    (cd "$CATALINA_HOME/webapps/$name" && "${JAVA_HOME:+$JAVA_HOME/bin/}jar" -xf "$war")
    cp "$HERE/jakarta-verify.jspx" "$CATALINA_HOME/webapps/$name/__jakarta-verify.jspx"
done

export CATALINA_PID=$WORK/tomcat.pid
export CATALINA_OPTS="-Xmx4g ${PORTAL_HOME:+-Dportal.home=$(cd "$PORTAL_HOME" && pwd)} ${CATALINA_OPTS:-}"
"$CATALINA_HOME/bin/catalina.sh" start >/dev/null
stop() { "$CATALINA_HOME/bin/catalina.sh" stop 60 -force >/dev/null 2>&1 || true; }
trap stop EXIT
LOG=$CATALINA_HOME/logs/catalina.out
for _ in $(seq 1 900); do
    grep -q 'Server startup in' "$LOG" 2>/dev/null && break
    sleep 1
done
grep -q 'Server startup in' "$LOG" || { echo "Tomcat did not start in 15 minutes" >&2; tail -50 "$LOG" >&2; exit 1; }

failed=0
{
    echo "Tomcat $(basename "$CATALINA_HOME"), $("$JAVA" -version 2>&1 | head -1), validation ${VALIDATE:-0}"
    for name in "${NAMES[@]}"; do
        out=$WORK/results/$name.txt
        code=$(curl -s -o "$out" -w '%{http_code}' "http://localhost:$PORT/$name/__jakarta-verify.jspx" || true)
        started=yes
        if grep -qE "Context \[/$name\] startup failed|One or more (listeners|Filters) failed to start.*\[/$name\]" "$LOG"; then
            started=NO
        fi
        if [ "$code" != 200 ]; then
            started=NO
        fi
        servlets=$(grep -c '^servlet ' "$out" || true)
        initialized=$(grep -c '^servlet .* INITIALIZED$' "$out" || true)
        unavailable=$(grep -c '^servlet .* UNAVAILABLE$' "$out" || true)
        summary=$(grep '^summary ' "$out" || echo "summary none")
        jsr250=$(sed -n 's/^jsr250 //p' "$out")
        spring=$(sed -n 's/^spring-jsr250 //p' "$out")
        echo "$name  started=$started http=$code servlets=$servlets initialized=$initialized unavailable=$unavailable jsr250=${jsr250:-none} springJsr250=${spring:-no-root-context} ${summary#summary }"
        grep -E '^(portlet-class|servlet .*PortletServlet)' "$out" | sed 's/^/    /' || true
    done
} | tee "$WORK/summary.txt"
# The loop above runs in a pipe, in a subshell:  read its verdict from what it wrote
# springJsr250 is for the record:  Feedback, ResourceServingWebapp and cas-proxy-test-portlet don't
# register Spring's annotation processor on Tomcat 9 and javax either
grep -qE ' started=NO|unavailable=[1-9]|jsr250=(MISSING|none)|transformProblems=[1-9]' "$WORK/summary.txt" && failed=1

stop
trap - EXIT

# Each context's log lines, for the record
for name in "${NAMES[@]}"; do
    grep -E "\[/$name\]|webapps/$name\]" "$LOG" > "$WORK/results/$name-log.txt" || true
done
grep -E 'SEVERE|Exception' "$LOG" > "$WORK/results/severe.txt" || true

# JSPs:  compiled with Tomcat's own JspC, against shared/lib and each webapp's own jars
echo "JSP compilation (Tomcat JspC):" | tee -a "$WORK/summary.txt"
if [ ! -f "${ANT_JAR:-}" ]; then
    echo "not run:  set ANT_JAR to Apache Ant's ant.jar" | tee -a "$WORK/summary.txt"
    exit 1
fi
for name in "${NAMES[@]}"; do
    dir=$CATALINA_HOME/webapps/$name
    rm -f "$dir/__jakarta-verify.jspx"
    jsps=$(find "$dir" -name '*.jsp' -o -name '*.jspx' | wc -l)
    [ "$jsps" = 0 ] && { echo "$name  jsps=0" | tee -a "$WORK/summary.txt"; continue; }
    log=$WORK/results/$name-jspc.txt
    rc=0
    "$JAVA" -cp "$CATALINA_HOME/bin/tomcat-juli.jar:$CATALINA_HOME/lib/*:$CATALINA_HOME/shared/lib/*:$ANT_JAR" \
        org.apache.jasper.JspC -webapp "$dir" -d "$WORK/jspc/$name" -compile -javaEncoding UTF-8 > "$log" 2>&1 || rc=$?
    # One class per JSP, not counting its inner classes ($1)
    compiled=$(find "$WORK/jspc/$name" \( -name '*_jsp.class' -o -name '*_jspx.class' \) 2>/dev/null | wc -l)
    # One "Compilation error" per JSP that failed;  the lines after it give the cause
    errors=$(grep -c 'Compilation error' "$log" || true)
    container=$(grep -cE '(NoClassDefFoundError|ClassNotFoundException):? (javax|jakarta)[./](servlet|el)[./]|(javax|jakarta)\.(servlet|el)\S* (cannot be resolved|resolves to a package)|cannot be resolved to a type.*(Servlet|PageContext|JspWriter)' "$log" || true)
    echo "$name  jsps=$jsps compiledClasses=$compiled jspcExit=$rc errors=$errors containerApiErrors=$container" | tee -a "$WORK/summary.txt"
    # A JSP error that names a container API fails the check, and so does a JspC that didn't
    # run:  a non-zero exit, or fewer JSPs compiled than failed and passed together.  Other JSP
    # errors are listed for a person to compare with Tomcat 9's JspC on the javax WAR.
    if [ "$container" != 0 ] || { [ "$errors" = 0 ] && [ "$rc" != 0 ]; } || [ $((compiled + errors)) -lt "$jsps" ]; then
        failed=1
    fi
done
exit $failed
