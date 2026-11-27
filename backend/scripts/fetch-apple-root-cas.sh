#!/usr/bin/env bash
# Downloads Apple's root certificates used to verify StoreKit 2 signed transactions
# and App Store Server Notifications. Run once before starting the server.
set -euo pipefail
dir="${1:-$(dirname "$0")/../certs}"
mkdir -p "$dir"
for cert in AppleRootCA-G3.cer AppleRootCA-G2.cer AppleIncRootCertificate.cer; do
  curl -fsSL "https://www.apple.com/certificateauthority/${cert}" -o "${dir}/${cert}"
  echo "saved ${dir}/${cert}"
done
