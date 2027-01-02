#!/usr/bin/env bash
# Points a deployed portal at the test Grouper server (grouper-ws.mjs):  configure.sh <tomcat dir>
# Restart Tomcat afterwards. A new tomcatDeploy and tomcatConfig undo it.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
tomcat="$1"
classes="$tomcat/webapps/uPortal/WEB-INF/classes"

# 1. Turn on the Grouper group service in the composite, and do not cache its answers, so a
#    membership change is not hidden by the service's own cache while the spec measures.
python3 - "$classes/properties/groups/compositeGroupServices.xml" <<'PY'
import re, sys
p = sys.argv[1]
s = open(p).read()
m = re.search(r'<!--\s*\n(\s*<service>\s*\n\s*<name>grouper</name>.*?</service>)\s*\n-->', s, re.S)
if m:  # uncomment the grouper service block
    block = m.group(1).replace('<caching_enabled>true</caching_enabled>',
                               '<caching_enabled>false</caching_enabled>')
    s = s[:m.start()] + block + s[m.end():]
    open(p, 'w').write(s)
if '<name>grouper</name>' not in re.sub(r'<!--.*?-->', '', s, flags=re.S):
    sys.exit(f'{p}: the grouper service could not be turned on')
PY

# 2. Point grouperClient at the local test server, with a short read timeout so a hung server does
#    not hold a sign-in for the shipped 90 seconds, and a short pause so the spec can watch it lapse.
props="$classes/grouper.client.properties"
sed -i \
  -e 's#^grouperClient.webService.url = .*#grouperClient.webService.url = http://127.0.0.1:18643/grouper-ws/servicesRest/#' \
  -e 's#^grouperClient.webService.httpSocketTimeoutMillis = .*#grouperClient.webService.httpSocketTimeoutMillis = 3000#' \
  -e 's#^grouperClient.webService.httpConnectionManagerTimeoutMillis = .*#grouperClient.webService.httpConnectionManagerTimeoutMillis = 3000#' \
  "$props"
grep -q '^grouperClient.webService.login' "$props" || echo 'grouperClient.webService.login = GrouperSystem' >> "$props"
grep -q '^grouperClient.webService.password' "$props" || echo 'grouperClient.webService.password = notasecret' >> "$props"
grep -q '^uportal.grouper.failurePauseSeconds' "$props" || echo 'uportal.grouper.failurePauseSeconds = 10' >> "$props"

# 3. Shorten the caches the open session's tab rides on, so a removal shows up within the spec's
#    watch instead of after the shipped two hours. The finished layout is in LAYOUT_CACHE
#    (ttl 7200, tti 900); the group lookups behind the fragment are in the IEntityGroup (21600) and
#    GroupMemberImpl.parentGroups (300) regions. All three go to 30 seconds.
props_portal="$tomcat/portal/uPortal.properties"
add_region() {
  # Anchored, so the commented-out default line for the same region does not count as present.
  grep -q "^org.apereo.portal.cache.region.$1=" "$props_portal" ||
    echo "org.apereo.portal.cache.region.$1=$2" >> "$props_portal"
}
add_region "org.apereo.portal.layout.dlm.LAYOUT_CACHE" "ttl=30"
add_region "org.apereo.portal.groups.GroupMemberImpl.parentGroups" "ttl=30"
add_region "org.apereo.portal.groups.IEntityGroup" "size=5000, ttl=30"
# The portal also keeps its answers to "may this person open this portlet" (180 and 300 seconds).
add_region "org.apereo.portal.security.provider.AuthorizationImpl.PRINCIPAL_HAS_PERMISSION" "ttl=30"
add_region "org.apereo.portal.security.provider.AuthorizationImpl.ENTITY_PARENTS_CACHE" "ttl=30"
add_region "org.apereo.portal.security.provider.AnyUnblockedGrantPermissionPolicy.HAS_UNBLOCKED_GRANT" "ttl=30"

echo "configured Grouper against 127.0.0.1:18643, 3s read timeout, 10s pause, 30s caches; restart Tomcat"
