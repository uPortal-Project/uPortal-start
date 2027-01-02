#!/usr/bin/env bash
# Makes the certificates for a test server with TLS:  certificates.sh <directory>
# ca.crt signs server (for localhost) and portal, which the portal shows to the server.
set -euo pipefail
mkdir -p "$1"
cd "$1"
new_key=(-newkey ec -pkeyopt ec_paramgen_curve:P-384 -nodes -days 2)
openssl req -x509 "${new_key[@]}" -subj /CN=test-ca -keyout ca.key -out ca.crt 2> /dev/null
sign() {  # sign <name> <subjectAltName>
    openssl req -x509 "${new_key[@]}" -subj "/CN=$1" -addext "subjectAltName=$2" \
        -addext basicConstraints=critical,CA:FALSE -CA ca.crt -CAkey ca.key \
        -keyout "$1.key" -out "$1.crt" 2> /dev/null
}
sign server DNS:localhost,IP:127.0.0.1
sign portal DNS:portal.example.edu
# The server in the container runs as another user. The keys are only for the tests
chmod 644 ./*.key
