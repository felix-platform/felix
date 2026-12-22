#!/usr/bin/env bash
# Run inside the caller's initialized Terraform release root.
set -euo pipefail
operation=${1:?Usage: release.sh plan|apply|verify}
: "${APP_NAME:?}" "${TARGET:?}" "${ARM_SUBSCRIPTION_ID:?}" "${AUTH_IMAGE:?}"
[[ "$TARGET" == staging || "$TARGET" == production ]] || exit 1
[[ "$AUTH_IMAGE" =~ ^ghcr\.io/felix-platform/felix-auth@sha256:[0-9a-f]{64}$ ]] || exit 1
app="$APP_NAME-$TARGET"
digest=${AUTH_IMAGE#*@}
manifest="felix-auth@$digest"

case "$operation" in
  plan) terraform plan -lock-timeout=2m -out=release.tfplan ;;
  apply|verify) ;;
  *) exit 2 ;;
esac

if [[ "$operation" == verify ]]; then
  release=$(terraform output -json release)
else
  # Refuse a different subscription, replacement, unrelated resources, or a stale plan for another release.
  release=$(terraform show -json release.tfplan | jq -ec --arg sub "$ARM_SUBSCRIPTION_ID" '
    .output_changes.release.after as $release |
    [.resource_changes[]? | select(.mode == "managed")] |
    select(length == 1 and .[0].address == "module.felix_auth.azapi_resource_action.release") |
    .[0].change | select(.actions == ["create"] or .actions == ["update"] or .actions == ["no-op"]) |
    ("/subscriptions/" + $sub + "/resourceGroups/" + $release.resource_group +
      "/providers/Microsoft.App/containerApps/" + $release.app_name) as $id |
    select((.after.resource_id | ascii_downcase) == ($id | ascii_downcase)) |
    .after | select(.method == "PATCH" and .when == "apply" and (.action // "") == "") |
    .body | select(keys == ["properties"]) |
    .properties | select(keys == ["template"]) |
    .template | select(keys == ["containers"]) |
    .containers | select(length == 1 and .[0].name == $release.app_name and .[0].image == $release.image) |
    $release') ||
    { echo "Expected a plan for one existing Felix Auth container" >&2; exit 1; }
fi

jq -e --arg name "$app" --arg source "$AUTH_IMAGE" '
  .app_name == $name and .source_image == $source and
  (.origin | test("^https://[a-z0-9.-]+$")) and
  (.image | test("^[a-z0-9]+[.]azurecr[.]io/felix-auth@sha256:[0-9a-f]{64}$"))
' <<< "$release" >/dev/null
image=$(jq -er .image <<< "$release")
registry=${image%%.*}
group=$(jq -er .resource_group <<< "$release")
origin=$(jq -er .origin <<< "$release")
[[ "$image" == "$registry.azurecr.io/$manifest" ]] || exit 1
if [[ "$operation" == plan ]]; then exit 0; fi

ready_image() {
  local resource_group=$1 name=$2 url=$3 revision
  revision=$(az containerapp show -g "$resource_group" -n "$name" --only-show-errors \
    --query 'properties.{ready:latestReadyRevisionName,latest:latestRevisionName,host:configuration.ingress.fqdn}' -o json |
    jq -er --arg url "$url" 'select(.ready and .ready == .latest and ("https://" + .host) == $url) | .ready') || return 1
  az containerapp revision show -g "$resource_group" -n "$name" --revision "$revision" --only-show-errors \
    --query 'properties.{active:active,weight:trafficWeight,image:template.containers[0].image}' -o json |
    jq -er 'select(.active and .weight == 100) | .image'
}

check_endpoints() {
  [[ "$(curl -fsS --max-time 15 --retry 3 "$1/health")" == ok ]] || return 1
  curl -fsS --max-time 15 --retry 3 "$1/.well-known/openid-configuration" |
    jq -e --arg expected "$1" '.issuer == $expected' >/dev/null
}

present() {
  [[ "$(az acr repository show -n "$registry" --image "$manifest" --query digest -o tsv --only-show-errors)" == "$digest" ]]
}

promote() {
  local source_group source_origin serving source_registry source_id
  source_group=$(jq -er .staging_group <<< "$release")
  source_origin=$(jq -er .staging_origin <<< "$release")
  serving=$(ready_image "$source_group" "$APP_NAME-staging" "$source_origin")
  source_registry=${serving%%.*}
  [[ "$source_registry" =~ ^[a-z0-9]+$ && "$serving" == "$source_registry.azurecr.io/$manifest" ]] ||
    { echo "Staging must serve the requested digest before production" >&2; exit 1; }
  check_endpoints "$source_origin"
  if present 2>/dev/null; then return; fi
  source_id=$(az acr show -g "$source_group" -n "$source_registry" --query id -o tsv --only-show-errors)
  az acr import --name "$registry" --registry "$source_id" --source "$manifest" \
    --image "felix-auth:${digest/:/-}" --only-show-errors
}

mirror() (
  # A verified OCI artifact can also be supplied locally without a GitHub package token.
  if present 2>/dev/null; then return; fi
  if [[ -n "${OCI_LAYOUT:-}" ]]; then
    jq -e --arg d "$digest" '.manifests | length == 1 and .[0].digest == $d' "$OCI_LAYOUT/index.json" >/dev/null
  else
    : "${GHCR_USER:?Set a GHCR reader or OCI_LAYOUT}" "${GHCR_TOKEN:?Missing GHCR read permission}"
  fi
  umask 077
  DOCKER_CONFIG=$(mktemp -d)
  export DOCKER_CONFIG
  trap 'rm -f "$DOCKER_CONFIG/config.json"' EXIT
  az acr login -n "$registry" --expose-token --query accessToken -o tsv --only-show-errors |
    crane auth login "$registry.azurecr.io" -u 00000000-0000-0000-0000-000000000000 --password-stdin
  destination="$registry.azurecr.io/felix-auth:${digest/:/-}"
  if [[ -n "${OCI_LAYOUT:-}" ]]; then
    crane push "$OCI_LAYOUT" "$destination"
  else
    printf '%s' "$GHCR_TOKEN" | crane auth login ghcr.io -u "$GHCR_USER" --password-stdin
    crane copy "$AUTH_IMAGE" "$destination"
  fi
)

if [[ "$operation" == apply ]]; then
  if [[ "$TARGET" == production ]]; then promote; else mirror; fi
  unset GHCR_TOKEN
  present || { echo "ACR failed digest verification" >&2; exit 1; }
  terraform apply -lock-timeout=2m release.tfplan
fi

for _ in {1..60}; do
  if [[ "$(ready_image "$group" "$app" "$origin")" == "$image" ]]; then
    check_endpoints "$origin"
    echo "Verified $app with $image"
    exit 0
  fi
  sleep 5
done
echo "Timed out waiting for $app to serve $image" >&2
exit 1
