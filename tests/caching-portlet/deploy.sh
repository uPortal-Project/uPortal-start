#!/usr/bin/env bash
# Compiles the caching portlet and puts it into a Tomcat that has uPortal:
#     tests/caching-portlet/deploy.sh .gradle/tomcat
# No build and no other task deploys it. It's for tests only. To take it out, delete
# webapps/caching-portlet.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
tomcat=$(cd "$1" && pwd)
build=$(mktemp -d)
trap 'rm -rf "$build"' EXIT

cp -R "$here/webapp" "$build/caching-portlet"
"${JAVA_HOME:+$JAVA_HOME/bin/}javac" --release 21 -Xlint:all -Werror \
    -cp "$(printf '%s:' "$tomcat"/shared/lib/*portlet-api*.jar)" \
    -d "$build/caching-portlet/WEB-INF/classes" "$here"/src/caching/*.java
rm -rf "$tomcat/webapps/caching-portlet"
# In one step, so that a running Tomcat doesn't deploy half of it
mv "$build/caching-portlet" "$tomcat/webapps/caching-portlet"
echo "Deployed $tomcat/webapps/caching-portlet. Start Tomcat now, or wait until it finds it."
