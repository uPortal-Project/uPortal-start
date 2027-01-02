#!/usr/bin/env bash
# Points a deployed portal at the test directory (directory.mjs):
#   configure.sh <tomcat directory> [memberOf|members]
# With a second argument it also turns on the SmartLDAP group service and reads a person's groups
# that way (smartldap-groups.spec.ts); without one it leaves groups alone (the CAS specs).
# Restart Tomcat afterwards. A new tomcatDeploy and tomcatConfig undo it.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
tomcat="$1"
groupsFrom="${2:-}"
webapp="$tomcat/webapps/uPortal/WEB-INF/classes"
properties="$tomcat/portal/uPortal.properties"
# Where the directory is. The defaults match directory.mjs; the slapd core job overrides LDAP_USER
# with the full DN its rootdn needs (cn=portal,dc=example,dc=edu).
ldapUrl="${LDAP_URL:-ldap://localhost:1390}"
ldapUser="${LDAP_USER:-cn=portal}"
ldapPassword="${LDAP_PASSWORD:-portal}"
# Seconds until SmartLDAP reads the groups again, and until the caches below forget them. This is for
# tests only. Sites run with longer times: by default 900 for the groups, 300 for the groups of a
# person and 7200 for the layout.
refresh="${LDAP_REFRESH:-30}"

# LDAP_ATTRIBUTES=1 takes the sources of person-attributes.spec.ts in place of the usual one
rm -f "$webapp"/properties/contextOverrides/{directory,personAttributes}Context.xml
context=directoryContext.xml
[ -z "${LDAP_ATTRIBUTES:-}" ] || context=personAttributesContext.xml
cp "$here/$context" "$webapp/properties/contextOverrides/"

# For secure-ldap.spec.ts. LDAP_TRUST is a PKCS12 file with the CAs that Tomcat's Java trusts, in place
# of its own. LDAP_STARTTLS=1 encrypts an ldap:// address with StartTLS.
rm -f "$webapp/properties/contextOverrides/startTlsContext.xml"
[ -z "${LDAP_STARTTLS:-}" ] || cp "$here/startTlsContext.xml" "$webapp/properties/contextOverrides/"
sed -i '/javax.net.ssl.trustStore/d' "$tomcat/bin/setenv.sh"
[ -z "${LDAP_TRUST:-}" ] ||
    echo "CATALINA_OPTS=\"\$CATALINA_OPTS -Djavax.net.ssl.trustStore=$LDAP_TRUST -Djavax.net.ssl.trustStoreType=PKCS12 -Djavax.net.ssl.trustStorePassword=changeit\"" \
        >> "$tomcat/bin/setenv.sh"

sed -i '/^ldap.defaultLdapContext.\(url\|user\|password\)=/d' "$properties"
cat >> "$properties" <<P
ldap.defaultLdapContext.url=$ldapUrl
ldap.defaultLdapContext.user=$ldapUser
ldap.defaultLdapContext.password=$ldapPassword
P
grep -q '^ldap.defaultLdapContext.baseDn=' "$properties" ||
    cat >> "$properties" <<P

ldap.defaultLdapContext.baseDn=dc=example,dc=edu

# changed-attribute.spec.ts waits for this. The default is 900.
org.apereo.portal.cache.region.org.apereo.services.persondir.USER_INFO.merged=ttl=30

# For cas-attributes.spec.ts
org.apereo.portal.security.cas.assertion.copyAttributesToUserAttributes=true
org.apereo.portal.security.oauth.IdTokenFactory.customClaims=badge,eduPersonAffiliation,employeeType
P

# The SmartLDAP group service, only when a mode is given, so the CAS specs are unaffected.
if [ -n "$groupsFrom" ]; then
    # Turn on the SmartLDAP group service, which uPortal ships commented out. Removes the one
    # comment wrapping the <service> whose name is smartldap, idempotently.
    python3 - "$webapp/properties/groups/compositeGroupServices.xml" <<'PY'
import re, sys
path = sys.argv[1]
text = open(path, encoding="utf-8").read()
pattern = re.compile(r"<!--\s*(\n\s*<service>\s*\n\s*<name>smartldap</name>.*?</service>\s*)\n-->", re.S)
new, count = pattern.subn(r"\1", text)
if count:
    open(path, "w", encoding="utf-8").write(new)
PY

    # How SmartLDAP reads a person's groups, rewritten on every call so the mode can change.
    sed -i '/^ldap.smartLdap.personGroupsFrom=/d' "$properties"
    echo "ldap.smartLdap.personGroupsFrom=$groupsFrom" >> "$properties"

    sed -i '/^ldap.smartLdap.groupsTreeRefreshIntervalSeconds=/d' "$properties"
    echo "ldap.smartLdap.groupsTreeRefreshIntervalSeconds=$refresh" >> "$properties"

    # An open page shows a change only when these caches have expired. The .incomplete ones hold the
    # answers from the time when the directory was away, and are short in each test.
    for region in org.apereo.portal.groups.GroupMemberImpl.parentGroups \
        org.apereo.portal.groups.EntityGroupImpl.children \
        org.apereo.portal.layout.dlm.LAYOUT_CACHE \
        org.apereo.services.persondir.USER_INFO.merged; do
        sed -i "/^org.apereo.portal.cache.region.$region\(.incomplete\)\?=/d" "$properties"
        echo "org.apereo.portal.cache.region.$region=ttl=$refresh" >> "$properties"
        echo "org.apereo.portal.cache.region.$region.incomplete=ttl=5" >> "$properties"
    done

    grep -q '^ldap.smartLdap.baseGroupDn=' "$properties" ||
        cat >> "$properties" <<'P'

# SmartLDAP groups come from the test directory's ou=groups (groupOfNames entries).
ldap.smartLdap.baseGroupDn=ou=groups
ldap.smartLdap.filter=(objectClass=groupOfNames)
# personGroupsFrom=members finds a person by this filter and base, then the groups whose member
# is that person. (memberOf mode reads the person's memberOf attribute instead and ignores these.)
ldap.smartLdap.personFilter=(uid={0})
ldap.smartLdap.personBaseDn=ou=people

# smartldap-groups.spec.ts signs a person in through the portal's own LDAP.
org.apereo.portal.security.provider.SimpleLdapSecurityContextFactory.enabled=true
org.apereo.portal.security.provider.SimpleLdapSecurityContextFactory.principalToken=userName
org.apereo.portal.security.provider.SimpleLdapSecurityContextFactory.credentialToken=password
P
fi
