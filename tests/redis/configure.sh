#!/usr/bin/env bash
# Makes a deployed portal keep its sessions in the Redis of tests/redis/run.sh:
#   configure.sh <tomcat directory> [on|off]
# Restart Tomcat afterwards. These are the settings that docs/redis-sessions.md describes, with the
# time limit for Redis that UPGRADING-6.0.md in uPortal recommends. With REDIS_TLS, the directory with
# the certificates of tests/redis/certificates.sh, the portal connects with TLS and as a user.
set -euo pipefail
tomcat="$1"
properties="$tomcat/portal/uPortal.properties"
[ -f "$properties" ] || { echo "no $properties: run portalInit first" >&2; exit 1; }

sed -i '/^# tests\/redis\/configure.sh$/d; /^org.apereo.portal.session.redis\./d' "$properties"
sed -i '/^export ORG_APEREO_PORTAL_SESSION_STORETYPE=/d' "$tomcat/bin/setenv.sh"
[ "${2:-on}" = on ] || exit 0

cat >> "$properties" <<P
# tests/redis/configure.sh
org.apereo.portal.session.redis.host=127.0.0.1
org.apereo.portal.session.redis.port=${REDIS_PORT:-6399}
org.apereo.portal.session.redis.timeout=2000
P
echo 'export ORG_APEREO_PORTAL_SESSION_STORETYPE=redis' >> "$tomcat/bin/setenv.sh"

[ -n "${REDIS_TLS:-}" ] || exit 0
cat >> "$properties" <<P
org.apereo.portal.session.redis.username=portal
org.apereo.portal.session.redis.password=test-only
org.apereo.portal.session.redis.tls.enabled=true
org.apereo.portal.session.redis.tls.ca=$REDIS_TLS/ca.crt
org.apereo.portal.session.redis.tls.certificate=$REDIS_TLS/portal.crt
org.apereo.portal.session.redis.tls.key=$REDIS_TLS/portal.key
P
