#!/usr/bin/env bash
set -euo pipefail

group=$(jq -er .group <<< "$DEPLOYMENT")
name="$APP_NAME-$TARGET"
registry=$(jq -er .registry <<< "$DEPLOYMENT")
wait_for_revision() {
  local app=$1 revision
  for _ in {1..36}; do
    if revision=$(az containerapp show -n "$app" -g "$group" -o json |
      jq -er --arg backend "$registry/backend@$BACKEND_DIGEST" --arg web "$registry/web@${WEB_DIGEST:-}" --arg auth "${AUTH_IMAGE:-}" '
        .properties |
        select(.latestReadyRevisionName and .latestReadyRevisionName == .latestRevisionName) |
        (.template.containers | map({key:.name,value:.image}) | from_entries) as $images |
        select(if $auth != "" then $images == {api: $backend}
               elif ($images | has("worker")) then $images.worker == $backend
               else $images.api == $backend and $images.web == $web end) |
        .latestReadyRevisionName'); then
      if [[ "$app" != *-worker ]] || az containerapp revision show -n "$app" -g "$group" --revision "$revision" -o json |
        jq -e '.properties | .active and .replicas > 0 and (.runningState | startswith("Running"))' >/dev/null; then
        echo "Ready: $revision"
        return 0
      fi
    fi
    sleep 5
  done
  echo "Expected revision unavailable for $app" >&2
  return 1
}

wait_for_revision "$name"
if jq -e '.worker_enabled' <<< "$DEPLOYMENT" >/dev/null; then
  wait_for_revision "$name-worker"
fi
