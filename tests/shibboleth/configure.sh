#!/usr/bin/env bash
# Lets a deployed portal take its users from the service provider that start.sh runs:
#   configure.sh <tomcat directory> [<directory of start.sh>]
# Restart Tomcat afterwards. tomcatInstall, tomcatDeploy and tomcatConfig undo it.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
tomcat="$1"
out="${2:-$here/../../build/shibboleth}"
properties="$tomcat/portal/uPortal.properties"
[ -f "$properties" ] || { echo "no $properties: run portalInit first" >&2; exit 1; }
[ -s "$out/ajp-secret" ] || { echo "no $out/ajp-secret: run start.sh first" >&2; exit 1; }

# 1. The connector that httpd talks to. tomcatAuthentication="false" makes Tomcat take the user from
#    httpd. Tomcat answers 403 to a request with an attribute that the pattern doesn't allow.
python3 - "$tomcat/conf/server.xml" "$(cat "$out/ajp-secret")" "$out/tomcat-port" <<'PY'
import re, sys
import xml.etree.ElementTree as ET
path, secret, port_file = sys.argv[1:]
text = open(path, encoding="utf-8").read()
connector = f"""<!-- tests/shibboleth -->
    <Connector protocol="AJP/1.3" address="127.0.0.1" port="8009"
               secret="{secret}" tomcatAuthentication="false"
               allowedRequestAttributesPattern="Shib-.*|uid|mail|displayName|employeeType|unscoped-affiliation"
               maxParameterCount="10000" maxPartCount="50" />
    <!-- end of tests/shibboleth -->"""
text = re.sub(r"\s*<!-- tests/shibboleth -->.*?<!-- end of tests/shibboleth -->", "", text, flags=re.S)
services = list(re.finditer(r'<Service\s[^>]*\bname="Catalina"[^>]*>', text))
if len(services) != 1:
    sys.exit(f'{path}: found no single <Service name="Catalina">')
end = services[0].end()
text = text[:end] + "\n    " + connector + text[end:]
open(path, "w", encoding="utf-8").write(text)

# For the spec that asks Tomcat without httpd
ports = [c.get("port") for c in ET.fromstring(text.encode()).iter("Connector") if c.get("protocol") == "HTTP/1.1"]
if len(ports) != 1:
    sys.exit(f"{path}: found no single HTTP connector")
open(port_file, "w", encoding="utf-8").write(ports[0])
PY

# 2. The attributes
cp "$here/shibbolethContext.xml" "$tomcat/webapps/uPortal/WEB-INF/classes/properties/contextOverrides/"

# 3. The user, the address for signing out, and claims that show attributes to the specs
sed -i '/^# tests\/shibboleth$/,/^# end of tests\/shibboleth$/d' "$properties"
cat >> "$properties" <<'P'
# tests/shibboleth
org.apereo.portal.security.provider.RemoteUserSecurityContextFactory.enabled=true
logout.redirect=/Shibboleth.sso/Logout?return=${portal.context}/
org.apereo.portal.security.oauth.IdTokenFactory.customClaims=eduPersonAffiliation,employeeType
# end of tests/shibboleth
P
