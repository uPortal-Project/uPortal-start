#!/usr/bin/env bash
# Starts a real OpenLDAP (slapd) for smartldap-groups.spec.ts and person-attributes.spec.ts, with the
# memberof overlay so that a person's memberOf is computed by the server, not written into the LDIF.
#   start.sh <work directory> [port] [password]
# Needs slapd and ldap-utils (apt-get install slapd ldap-utils). Loads base.ldif and attributes.ldif
# offline, then groups.ldif online so the overlay fills memberOf. Prints the slapd PID. Fails loudly if it can't
# start. Stop it with: kill "$(cat <work directory>/slapd.pid)".
# With LDAP_LDIF it loads that file offline instead, such as the one from large-ldif.mjs. The overlay
# then fills no memberOf, so the portal needs personGroupsFrom=members.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
work="${1:?usage: start.sh <work directory> [port] [password]}"
port="${2:-1390}"
password="${3:-portal}"
binddn="cn=portal,dc=example,dc=edu"

modulepath=$(for d in /usr/lib/ldap /usr/lib/openldap /usr/libexec/openldap; do [ -d "$d" ] && echo "$d" && break; done)
schemadir=$(for d in /etc/ldap/schema /etc/openldap/schema; do [ -d "$d" ] && echo "$d" && break; done)
: "${modulepath:?slapd modules not found}" "${schemadir:?slapd schema not found}"

rm -rf "$work"; mkdir -p "$work/data"
touch "$work/tls.conf" # control.mjs fills it for secure-ldap.spec.ts
cat > "$work/slapd.conf" <<CONF
include $schemadir/core.schema
include $schemadir/cosine.schema
include $schemadir/inetorgperson.schema
include $schemadir/nis.schema
include $here/ad.schema
pidfile $work/slapd.pid
argsfile $work/slapd.args
include $work/tls.conf
modulepath $modulepath
moduleload back_mdb
moduleload memberof
database mdb
suffix "dc=example,dc=edu"
rootdn "$binddn"
rootpw $password
directory $work/data
maxsize 1073741824
index objectClass,uid,member eq
# As docs/UPGRADING-6.0.md of uPortal says. The rootdn has no limits.
limits dn.exact="cn=reader,dc=example,dc=edu" size=unlimited size.prtotal=unlimited
limits dn.exact="cn=limited,dc=example,dc=edu" size=1000 size.prtotal=1000
overlay memberof
memberof-group-oc groupOfNames
memberof-member-ad member
# The rootdn may read it all the same, so this value shows that the portal signed in to slapd
access to attrs=employeeNumber by * none
access to * by * read
CONF

ldif="${LDAP_LDIF:-$work/people.ldif}"
[ -n "${LDAP_LDIF:-}" ] || { cat "$here/base.ldif"; echo; cat "$here/attributes.ldif"; } > "$ldif"
slapadd -q -f "$work/slapd.conf" -l "$ldif" >/dev/null 2>"$work/slapadd.err" || {
    echo "slapadd failed:" >&2; cat "$work/slapadd.err" >&2; exit 1; }

/usr/sbin/slapd -f "$work/slapd.conf" -h "ldap://127.0.0.1:$port/" 2>"$work/slapd.err" || {
    echo "slapd did not start:" >&2; cat "$work/slapd.err" >&2; exit 1; }

ready=
for _ in $(seq 1 60); do
    if ldapsearch -x -H "ldap://127.0.0.1:$port" -b "" -s base -LLL >/dev/null 2>&1; then ready=1; break; fi
    sleep 0.5
done
[ "$ready" = 1 ] || { echo "slapd not answering on port $port:" >&2; cat "$work/slapd.err" >&2; exit 1; }

[ -n "${LDAP_LDIF:-}" ] || ldapadd -x -H "ldap://127.0.0.1:$port" -D "$binddn" -w "$password" -f "$here/groups.ldif" >/dev/null 2>"$work/ldapadd.err" || {
    echo "loading groups failed:" >&2; cat "$work/ldapadd.err" >&2; exit 1; }

echo "slapd ready on ldap://127.0.0.1:$port (pid $(cat "$work/slapd.pid")), $([ -n "${LDAP_LDIF:-}" ] && echo "without memberOf" || echo "memberof overlay on")"
