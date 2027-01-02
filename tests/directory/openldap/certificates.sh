#!/usr/bin/env bash
# Makes the certificates for secure-ldap.spec.ts:
#   certificates.sh <directory>
# good, expired and wrong-host come from the CA in trust.p12, which the portal trusts (password
# changeit). unknown comes from another CA. Needs openssl and a JDK.
set -euo pipefail
mkdir -p "$1"; cd "$1"

# OpenSSL 3.0 can't make a certificate that has expired, and keytool can
certificate() { # <name> <ca> <host> <start>
    openssl req -newkey rsa:2048 -nodes -keyout "$1.key" -out "$1.csr" -subj "/CN=$3" 2>/dev/null
    keytool -gencert -keystore "$2.p12" -storepass changeit -alias ca -infile "$1.csr" -outfile "$1.crt" \
        -rfc -startdate "$4" -validity 365 -ext "san=dns:$3" -ext ku=digitalSignature,keyEncipherment
}
for ca in ca other; do
    keytool -genkeypair -keystore "$ca.p12" -storepass changeit -alias ca -keyalg RSA -keysize 2048 \
        -dname "CN=Test $ca" -validity 3650 -ext bc:c=ca:true -ext ku:c=keyCertSign,cRLSign
done
keytool -exportcert -keystore ca.p12 -storepass changeit -alias ca -rfc -file ca.crt
keytool -importcert -noprompt -keystore trust.p12 -storepass changeit -alias ca -file ca.crt
certificate good ca localhost -1d
certificate unknown other localhost -1d
certificate wrong-host ca directory.example.edu -1d
certificate expired ca localhost -2y
