#!/usr/bin/env bash
set -euo pipefail

[[ "$CLOUD" == aws || "$CLOUD" == azure ]] || exit 2
[[ "$BACKEND_DIGEST" =~ ^sha256:[a-f0-9]{64}$ && "$WEB_DIGEST" =~ ^sha256:[a-f0-9]{64}$ ]] ||
  { echo "Both images must be pinned by digest" >&2; exit 1; }
[[ "$APP_NAME" =~ ^[a-z][a-z0-9]{1,9}$ && ("$TARGET" == staging || "$TARGET" == production) ]] || exit 1
name="$APP_NAME-$TARGET"
jq -e --arg name "$name" --arg target "$TARGET" '
  .name == $name and .environment == $target and (.felix_auth // false) == false and
  (.worker_enabled | type == "boolean") and (.registry | length > 0) and
  (.felix_idp_issuer == null or (env.FELIX_IDP_CLIENT_ID | test("^[a-zA-Z0-9_-]{8,128}$")))
' <<< "$DEPLOYMENT" >/dev/null || { echo "Unexpected application target" >&2; exit 1; }

# Keep live task definitions and job templates private to this release.
umask 077
work=$(mktemp -d "$RUNNER_TEMP/felix.XXXXXXXX")
trap 'rm -rf "${work:?}"' EXIT
scripts=$(cd "$(dirname "$0")" && pwd)
export RELEASE_DIR="$work" SCRIPTS="$scripts" APP_TARGET="$name"
bash "$scripts/$CLOUD/deploy.sh"

origin=$(jq -er .origin <<< "$DEPLOYMENT")
path=$(jq -r 'if .felix_idp_issuer then "/auth/health" else "/auth/me" end' <<< "$DEPLOYMENT")
status=$(curl --silent --show-error --max-time 15 --retry 6 --retry-delay 5 --retry-connrefused \
  --output /dev/null --write-out '%{http_code}' "$origin$path")
[[ "$status" == 200 ]] || { echo "Health check failed ($status)" >&2; exit 1; }
echo "Deployed $TARGET to $origin"
