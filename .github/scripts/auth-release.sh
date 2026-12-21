#!/usr/bin/env bash
set -euo pipefail

cloud=${1:?Specify aws or azure}
: "${DEPLOYMENT:?Missing deployment target}"
: "${BACKEND_DIGEST:?Missing backend digest}"
[[ "$TARGET" == staging || "$TARGET" == production ]] ||
  { echo "Invalid release environment" >&2; exit 1; }
name="$APP_NAME-$TARGET"
root="infra/$cloud/auth"
[[ "$AUTH_IMAGE" == "ghcr.io/felix-platform/felix-auth@$BACKEND_DIGEST" ]] ||
  { echo "Release digest differs from Felix Auth image" >&2; exit 1; }

export TF_VAR_deployment="$DEPLOYMENT" TF_VAR_backend_digest="$BACKEND_DIGEST"
case "$cloud" in
  aws)
    [[ "$TF_STATE_BUCKET" =~ ^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$ ]] || { echo "Invalid Auth state location" >&2; exit 1; }
    [[ "$(jq -er .cluster <<< "$DEPLOYMENT")" == "$name" ]] ||
      { echo "Unexpected deployment target" >&2; exit 1; }
    backend=(-backend-config="bucket=$TF_STATE_BUCKET" -backend-config="region=$AWS_REGION"
      -backend-config="key=release/$APP_NAME/$TARGET/apps.tfstate")
    ;;
  azure)
    [[ "$TF_STATE_STORAGE" =~ ^[a-z0-9]{3,24}$ ]] || { echo "Invalid Auth state location" >&2; exit 1; }
    [[ "$(jq -er .group <<< "$DEPLOYMENT")" == "rg-$name" ]] ||
      { echo "Unexpected deployment target" >&2; exit 1; }
    backend=(-backend-config="storage_account_name=$TF_STATE_STORAGE" -backend-config="container_name=felix-release-$TARGET"
      -backend-config="key=$APP_NAME/$TARGET/apps.tfstate")
    ;;
  *) exit 2 ;;
esac

export TF_VAR_release_id="${GITHUB_RUN_ID:?}-${GITHUB_RUN_ATTEMPT:?}"
terraform -chdir="$root" init -input=false -lockfile=readonly -reconfigure "${backend[@]}"
terraform -chdir="$root" plan -lock-timeout=5m -out=release.tfplan
terraform -chdir="$root" show -json release.tfplan |
  jq -e --arg cloud "$cloud" --arg name "$name" --arg release "$TF_VAR_release_id" --arg digest "$BACKEND_DIGEST" '
    [.resource_changes[]? | select(.mode == "managed")] as $all |
    ($all | map(select(.deposed == null))) as $resources |
    # A failed ECS rollout can leave deposed objects. Only forget a prior
    # migration marker or a retained task revision with a live successor.
    all($all[] | select(.deposed != null);
      . as $old |
      $cloud == "aws" and .change.actions == ["delete"] and
      any($resources[];
        .address == $old.address and .type == $old.type and
        ((.type == "terraform_data" and .name == "run_migration") or
         (.type == "aws_ecs_task_definition" and $old.change.before.skip_destroy == true and
          .change.after.family == $old.change.before.family)))) and
    (if $cloud == "aws" then
      any($resources[]; .type == "aws_ecs_task_definition" and .change.after.family == ($name + "-migrate")) and
      any($resources[]; .type == "aws_ecs_service" and .change.after.name == ($name + "-api"))
    else
      any($resources[]; .type == "azurerm_container_app_job" and .change.after.name == ($name + "-migrate")) and
      any($resources[]; .type == "azurerm_container_app" and .change.after.name == $name)
    end) and
    ([$resources[] | select(.type == "terraform_data")] | length == 1) and
    all($resources[];
      if .type == "terraform_data" then
        .name == "run_migration" and .change.after.input == {release: $release, digest: $digest} and
        (.change.actions | index("create") != null)
      elif $cloud == "aws" and .type == "aws_ecs_task_definition" then
        (.change.actions | index("delete")) == null or
        (.change.actions == ["create","delete"] and .change.before.family == .change.after.family)
      elif $cloud == "aws" then
        .type == "aws_ecs_service" and (.change.actions | index("delete")) == null
      else
        (.type == "azurerm_container_app_job" or .type == "azurerm_container_app") and
        (.change.actions | index("delete")) == null
      end)' >/dev/null ||
  { echo "Expected one migration and a non-destructive Auth release. Review this plan separately." >&2; exit 1; }

# Auth waits for its database provisioning task before updating the service.
terraform -chdir="$root" apply -lock-timeout=5m release.tfplan
origin=$(terraform -chdir="$root" output -raw origin)
[[ "$origin" == "$(jq -er .origin <<< "$DEPLOYMENT")" ]] ||
  { echo "Release origin differs from deployment target" >&2; exit 1; }
if [[ "$cloud" == aws ]]; then
  EXPECTED_SERVICES=$(terraform -chdir="$root" output -json services)
  export EXPECTED_SERVICES
fi
bash "$(dirname "$0")/$cloud/verify.sh"
echo "Deployed $TARGET to $origin"
