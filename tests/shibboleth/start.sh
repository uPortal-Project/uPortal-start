#!/usr/bin/env bash
# Starts Shibboleth's service provider and identity provider for the specs of this directory:
#   start.sh [<directory>]      build/shibboleth unless given
# It writes new keys, certificates, metadata and passwords to the directory each time, and waits until
# both answer. configure.sh connects the portal. stop.sh stops the containers. Run it after portalInit,
# which deletes build/.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "${1:-$here/../../build/shibboleth}"
out=$(cd "${1:-$here/../../build/shibboleth}" && pwd)
export SHIBBOLETH_OUT="$out"

docker compose --file "$here/compose.yaml" down --volumes > /dev/null 2>&1 || true
mkdir -p "$out"/{idp,sp,tls,metadata}

# key_pair <path without extension> <common name>
key_pair() {
    openssl req -x509 -newkey rsa:3072 -nodes -days 30 -subj "/CN=$2" \
        -keyout "$1.key" -out "$1.crt" 2> /dev/null
}
key_pair "$out/idp/idp-signing" idp.example.org
key_pair "$out/idp/idp-encryption" idp.example.org
key_pair "$out/sp/sp-signing" portal.example.org
key_pair "$out/sp/sp-encryption" portal.example.org

# The certificate of https://localhost, for the portal and the identity provider, from a CA of its own
key_pair "$out/tls/ca" "uPortal test CA"
openssl req -newkey rsa:2048 -nodes -subj /CN=localhost \
    -keyout "$out/tls/localhost.key" -out "$out/tls/localhost.csr" 2> /dev/null
openssl x509 -req -in "$out/tls/localhost.csr" -days 30 -CA "$out/tls/ca.crt" -CAkey "$out/tls/ca.key" \
    -CAcreateserial -extfile <(printf 'subjectAltName=DNS:localhost\nbasicConstraints=CA:FALSE\n') \
    -out "$out/tls/localhost.crt" 2> /dev/null

# metadata <template> <key pairs> <target>: puts the certificates into the metadata
metadata() {
    local signing encryption
    signing=$(grep -v -- ----- "$2-signing.crt" | tr -d '\n')
    encryption=$(grep -v -- ----- "$2-encryption.crt" | tr -d '\n')
    sed -e "s|@SIGNING@|$signing|" -e "s|@ENCRYPTION@|$encryption|" "$1" > "$3"
}
metadata "$here/idp/idp-metadata.xml" "$out/idp/idp" "$out/metadata/idp-metadata.xml"
metadata "$here/sp/sp-metadata.xml" "$out/sp/sp" "$out/metadata/sp-metadata.xml"

# The people. idp/attribute-resolver.xml has their attributes. The portal's database has another password
# for the first two. shibboleth.spec.ts adds people that the portal has never seen.
secret=$(openssl passwd -apr1 at-the-idp)
for person in admin student shib-chemist shib-names shib-bare; do
    echo "$person:$secret"
done > "$out/idp/people.htpasswd"

# What httpd and Tomcat's AJP connector know, and nobody else
openssl rand -hex 24 > "$out/ajp-secret"
echo "Define AJP_SECRET $(cat "$out/ajp-secret")" > "$out/sp/ajp-secret.conf"

# The containers' users read these files. They are worth nothing after the run.
chmod -R a+rX "$out"

docker compose --file "$here/compose.yaml" up --detach
for _ in $(seq 1 90); do
    if curl -sf -o /dev/null --cacert "$out/tls/ca.crt" https://localhost:9443/idp/shibboleth &&
        curl -sf -o /dev/null --cacert "$out/tls/ca.crt" https://localhost:8443/Shibboleth.sso/Status; then
        exit 0
    fi
    sleep 1
done
echo "Shibboleth did not answer" >&2
docker compose --file "$here/compose.yaml" logs --no-color --tail 100 >&2
exit 1
