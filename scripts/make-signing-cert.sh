#!/bin/zsh
# Create a self-signed code-signing certificate for local builds, once.
# With a stable signature, macOS remembers Play Room's Local Network permission across
# launches and rebuilds instead of asking again. Nothing leaves this Mac.
set -euo pipefail
name="${PLAYROOM_SIGNING_NAME:-Play Room Local Signing}"
if security find-identity -p codesigning | grep -q "\"$name\""; then echo "Already set up: $name"; exit 0; fi
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
pass=$(LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 24)
cat >"$work/cert.cnf" <<CONF
[req]
distinguished_name=dn
x509_extensions=ext
prompt=no
[dn]
CN=$name
[ext]
basicConstraints=critical,CA:false
keyUsage=critical,digitalSignature
extendedKeyUsage=critical,codeSigning
CONF
/usr/bin/openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -config "$work/cert.cnf" -keyout "$work/key.pem" -out "$work/cert.pem" 2>/dev/null
/usr/bin/openssl pkcs12 -export -inkey "$work/key.pem" -in "$work/cert.pem" -name "$name" -out "$work/id.p12" -passout "pass:$pass" 2>/dev/null
security import "$work/id.p12" -k "$HOME/Library/Keychains/login.keychain-db" -P "$pass" -T /usr/bin/codesign >/dev/null
# Trust it for code signing only (macOS asks for your password once).
security add-trusted-cert -r trustRoot -p codeSign -k "$HOME/Library/Keychains/login.keychain-db" "$work/cert.pem"
echo "Created \"$name\". Run ./install.sh to rebuild Play Room with it."
