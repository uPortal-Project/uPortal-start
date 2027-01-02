#!/usr/bin/env bash
# Compiles the failing portlet and puts it into a Tomcat that has uPortal:
#     tests/failing-portlet/deploy.sh .gradle/tomcat
# No build and no other task deploys it. It's for tests only: its control.jsp lets everybody make
# the portlet fail. To take it out, delete webapps/failing-portlet.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
tomcat=$(cd "$1" && pwd)
build=$(mktemp -d)
trap 'rm -rf "$build"' EXIT

cp -R "$here/webapp" "$build/failing-portlet"
"${JAVA_HOME:+$JAVA_HOME/bin/}javac" --release 21 -Xlint:all -Werror \
    -cp "$(printf '%s:' "$tomcat"/shared/lib/*portlet-api*.jar)" \
    -d "$build/failing-portlet/WEB-INF/classes" "$here"/src/failing/*.java
rm -rf "$tomcat/webapps/failing-portlet"
# In one step, so that a running Tomcat doesn't deploy half of it
mv "$build/failing-portlet" "$tomcat/webapps/failing-portlet"
echo "Deployed $tomcat/webapps/failing-portlet. Start Tomcat now, or wait until it finds it."
