#!/usr/bin/env bash
set -euo pipefail

[[ "$APP_NAME" =~ ^[a-z][a-z0-9]{1,9}$ ]] ||
  { echo "Invalid application name" >&2; exit 1; }
[[ "$TARGET" == staging || "$TARGET" == production ]] ||
  { echo "Invalid release environment" >&2; exit 1; }
case "$CLOUD" in
  aws)
    : "${TF_INFRA_BUCKET:?Set a dedicated foundation state bucket}" "${AWS_REGION:?}"
    [[ "$AWS_ACCOUNT_ID" =~ ^[0-9]{12}$ ]] ||
      { echo "Invalid AWS account ID" >&2; exit 1; }
    [[ "$(aws sts get-caller-identity --query Account --output text)" == "$AWS_ACCOUNT_ID" ]] ||
      { echo "AWS account mismatch" >&2; exit 1; }
    export TF_VAR_account_id="$AWS_ACCOUNT_ID"
    backend=(-backend-config="bucket=$TF_INFRA_BUCKET" -backend-config="region=$AWS_REGION"
      -backend-config="key=foundation/$APP_NAME/$TARGET/terraform.tfstate")
    ;;
  azure)
    : "${TF_INFRA_STORAGE:?Set the foundation state storage account}" "${ARM_SUBSCRIPTION_ID:?}"
    [[ "$(az account show --query id -o tsv)" == "$ARM_SUBSCRIPTION_ID" ]] ||
      { echo "Azure subscription mismatch" >&2; exit 1; }
    backend=(-backend-config="storage_account_name=$TF_INFRA_STORAGE" -backend-config="container_name=felix-infra-$TARGET"
      -backend-config="key=$APP_NAME/$TARGET/foundation.tfstate")
    ;;
  *) exit 2 ;;
esac

root="infra/$CLOUD/$TARGET"
umask 077
work=$(mktemp -d "$RUNNER_TEMP/foundation.XXXXXXXX")
trap 'rm -f "$work/settings.tfvars.json" "$work/foundation.tfplan"; rmdir "$work"' EXIT
settings=${TF_INFRA_VARS_JSON:-'{}'}
jq -ce 'select(type == "object")' <<< "$settings" > "$work/settings.tfvars.json"

terraform -chdir="$root" init -input=false -lockfile=readonly -reconfigure "${backend[@]}"
terraform -chdir="$root" validate
terraform -chdir="$root" plan -lock-timeout=5m -var-file="$work/settings.tfvars.json" -out="$work/foundation.tfplan"
terraform -chdir="$root" show -json "$work/foundation.tfplan" |
  jq -e --arg cloud "$CLOUD" --arg name "$APP_NAME-$TARGET" --arg target "$TARGET" \
    --arg account "${AWS_ACCOUNT_ID:-}" --arg region "${AWS_REGION:-}" --arg subscription "${ARM_SUBSCRIPTION_ID:-}" '
    .output_changes.deployment.after as $deployment |
    $deployment.name == $name and $deployment.environment == $target and $deployment.felix_auth == false and
    (if $cloud == "aws" then $deployment.account == $account and $deployment.region == $region
     else $deployment.subscription == $subscription end) and
    all(.resource_changes[]? | select(.mode == "managed");
      (.change.actions | index("delete")) == null and
      (.type != "aws_ecs_task_definition" and .type != "aws_ecs_service" and
       .type != "azurerm_container_app_job" and .type != "azurerm_container_app" and .type != "terraform_data"))' >/dev/null ||
  { echo "Unexpected foundation target, workload or destructive plan. Review separately." >&2; exit 1; }

terraform -chdir="$root" apply -lock-timeout=5m "$work/foundation.tfplan"
