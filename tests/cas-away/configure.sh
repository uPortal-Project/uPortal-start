#!/usr/bin/env bash
# Sends a deployed portal's ticket checks through cas-validation.mjs:  configure.sh <tomcat directory>
# The address of CAS's login page stays as it is. Restart Tomcat afterwards. tomcatConfig undoes it.
set -euo pipefail
properties="$1/portal/uPortal.properties"
[ -f "$properties" ] || { echo "no $properties: run portalInit first" >&2; exit 1; }
setting='cas.ticketValidationFilter.ticketValidator.server=http://127.0.0.1:8091${cas.context}'
grep -qxF "$setting" "$properties" || printf '\n# tests/cas-away/configure.sh\n%s\n' "$setting" >> "$properties"
