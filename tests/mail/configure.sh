#!/usr/bin/env bash
# Points a deployed portal at the test mail server (start.sh):  configure.sh <tomcat directory> [port]
# Restart Tomcat afterwards. A new tomcatConfig undoes it. The mail server need not run yet: until
# it does, every mail fails, as in a portal without a mail server.
set -euo pipefail
properties="$1/portal/uPortal.properties"
port="${2:-3025}"

sed -i '/^org.apereo.portal.email.\(host\|port\)=/d' "$properties"
cat >> "$properties" <<P

org.apereo.portal.email.host=127.0.0.1
org.apereo.portal.email.port=$port
P
echo "The portal sends mail to 127.0.0.1:$port after its next start"
