#!/usr/bin/env bash
set -euo pipefail

: "${TF_VAR_deployment:?Set AZURE_DEPLOYMENT for this environment}"
: "${TF_VAR_backend_digest:?Missing backend digest}"
[[ "$TARGET" == staging || "$TARGET" == production ]]
if [[ -n "${AUTH_IMAGE:-}" ]]; then
  [[ "$AUTH_IMAGE" == "ghcr.io/felix-platform/felix-auth@$TF_VAR_backend_digest" ]] ||
    { echo "Release digest differs from Felix Auth image" >&2; exit 1; }
else
  : "${TF_VAR_web_digest:?Missing web digest}"
fi
group=$(jq -er .group <<< "$TF_VAR_deployment")
name="$APP_NAME-$TARGET"
[[ "$group" == "rg-$name" ]]

# Auth uses the same Terraform root for both states. Applications own their two roots.
stage_terraform() {
  local stage=$1
  shift
  if [[ -n "${AUTH_IMAGE:-}" ]]; then
    TF_VAR_stage="$stage" terraform -chdir=infra/azure/auth "$@"
  else
    terraform -chdir="infra/azure/$stage" "$@"
  fi
}

apply_stage() {
  local stage=$1
  stage_terraform "$stage" init -input=false -lockfile=readonly -reconfigure \
    -backend-config="storage_account_name=$TF_STATE_STORAGE" \
    -backend-config="container_name=felix-release-$TARGET" \
    -backend-config="key=$APP_NAME/$TARGET/$stage.tfstate"
  stage_terraform "$stage" plan -lock-timeout=5m -out=release.tfplan
  stage_terraform "$stage" show -json release.tfplan |
    jq -e 'all(.resource_changes[]?; (.change.actions | index("delete")) == null)' >/dev/null ||
    { echo "Review destructive changes separately" >&2; exit 1; }
  stage_terraform "$stage" apply -lock-timeout=5m release.tfplan
}

apply_stage migration
job=$(stage_terraform migration output -raw job_name)
execution=$(az containerapp job start -g "$group" -n "$job" --query name -o tsv)
[[ -n "$execution" ]]
echo "Waiting for migration $execution"
for _ in {1..100}; do
  status=$(az containerapp job execution show -g "$group" -n "$job" \
    --job-execution-name "$execution" --query properties.status -o tsv)
  case "$status" in
    Succeeded) break ;;
    Failed|Stopped|Canceled|Cancelled) echo "Migration $status" >&2; exit 1 ;;
  esac
  sleep 10
done
[[ "$status" == Succeeded ]] || { echo "Migration timed out" >&2; exit 1; }

apply_stage apps
origin=$(stage_terraform apps output -raw origin)
[[ "$origin" == "$(jq -er .origin <<< "$TF_VAR_deployment")" ]]
registry=$(jq -er .registry <<< "$TF_VAR_deployment")
wait_for_revision() {
  local app=$1 revision
  for _ in {1..36}; do
    if revision=$(az containerapp show -n "$app" -g "$group" -o json |
      jq -er --arg backend "$registry/backend@$TF_VAR_backend_digest" --arg web "$registry/web@${TF_VAR_web_digest:-}" --arg auth "${AUTH_IMAGE:-}" '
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
if jq -e '.worker_enabled' <<< "$TF_VAR_deployment" >/dev/null; then
  wait_for_revision "$name-worker"
fi
echo "Deployed $TARGET to $origin"
