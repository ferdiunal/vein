#!/bin/sh
# Makes the certificates for the tests, with the openssl program. They last a hundred years, so nobody has
# to run this again.
#
# TEST ONLY. The private keys are public, so no program may ever trust these certificates.
set -eu
cd "$(dirname "$0")"

key() { openssl genpkey -quiet -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out "$1.key"; }

# sign NAME SUBJECT ISSUER EXTENSIONS NOT_BEFORE NOT_AFTER
sign() {
  openssl req -new -key "$1.key" -subj "/O=Vein TEST ONLY/CN=$2" -out request.tmp
  printf '%s\n' "$4" > extensions.tmp
  if [ "$3" = "$1" ]; then with="-key $1.key"; else with="-CA $3.crt -CAkey $3.key"; fi
  openssl x509 -req -in request.tmp $with -extfile extensions.tmp -not_before "$5" -not_after "$6" -out "$1.crt" 2>/dev/null
}

long="20250101000000Z 21250101000000Z"
authority="basicConstraints=critical,CA:TRUE
keyUsage=critical,keyCertSign,cRLSign"
names="subjectAltName=DNS:good.test,DNS:*.wild.test,DNS:localhost,IP:127.0.0.1,IP:::1
extendedKeyUsage=serverAuth"

for name in ca middle good expired stranger nameless; do key "$name"; done
openssl genpkey -quiet -algorithm RSA -pkeyopt rsa_keygen_bits:1024 -out weak.key
sign ca "Root" ca "$authority" $long
sign middle "Middle" ca "$authority" $long
sign good "good.test" middle "$names" $long
sign expired "good.test" middle "$names" 20200101000000Z 20210101000000Z
sign weak "good.test" middle "$names" $long
sign nameless "good.test" middle "extendedKeyUsage=serverAuth" $long
sign stranger "good.test" stranger "$names" $long

# What a server needs in one file: its key, its certificate, and the one in the middle.
for name in good expired weak nameless; do cat "$name.key" "$name.crt" middle.crt > "$name.pem"; done
cat stranger.key stranger.crt > stranger.pem
openssl x509 -in ca.crt -outform DER -out ca.der
mv ca.crt ca.pem
rm -f ./*.key ./*.crt ./*.tmp
