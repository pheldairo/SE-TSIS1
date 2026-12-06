#!/usr/bin/env bash
# Build the site and mirror it to InfinityFree over FTPS (explicit TLS).
# Credentials come from the environment and are never stored in the repo:
#   FTP_USER=if0_XXXXXXX FTP_PASS=... SITE_URL=https://yourname.free.nf/ ./scripts/deploy.sh
# Optional:
#   FTP_HOST            default ftpupload.net (InfinityFree's upload host)
#   FTP_TLS_FINGERPRINT pin the server certificate (sha256 fingerprint) if it does not validate
#                       against the system CA store; certificate checks are never switched off.
set -euo pipefail
cd "$(dirname "$0")/.."

: "${FTP_USER:?set FTP_USER (InfinityFree FTP username)}"
: "${FTP_PASS:?set FTP_PASS (InfinityFree FTP password)}"
: "${SITE_URL:?set SITE_URL (public HTTPS URL, with trailing slash)}"
FTP_HOST="${FTP_HOST:-ftpupload.net}"

rm -rf public
hugo --minify --baseURL "$SITE_URL"

verify="set ssl:verify-certificate true"
if [[ -n "${FTP_TLS_FINGERPRINT:-}" ]]; then
  verify="set ssl:verify-certificate/${FTP_TLS_FINGERPRINT} no"
fi

# The password reaches lftp through the environment (LFTP_PASSWORD + --env-password),
# so it never appears in the process list. TLS is mandatory for login and data.
# --delete removes remote files that no longer exist locally; htdocs/ is the web root.
export LFTP_PASSWORD="$FTP_PASS"
lftp <<LFTP
set ftp:ssl-force true
set ftp:ssl-protect-data true
$verify
open --env-password -u "$FTP_USER" "$FTP_HOST"
mirror --reverse --delete --verbose --exclude-glob .DS_Store public/ htdocs/
bye
LFTP

echo "Deployed to $SITE_URL"
