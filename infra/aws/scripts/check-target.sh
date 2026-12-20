#!/usr/bin/env bash
set -euo pipefail

: "${TF_VAR_deployment:?Set AWS_DEPLOYMENT for this environment}"
if jq -e '.felix_idp_issuer != null' <<< "$TF_VAR_deployment" >/dev/null; then
  jq -e '.felix_idp_issuer | test("^https://[a-z0-9.-]+(:[0-9]+)?$")' <<< "$TF_VAR_deployment" >/dev/null ||
    { echo "Set a valid HTTPS felix_idp_issuer in the deployment output" >&2; exit 1; }
  [[ "${TF_VAR_felix_idp_client_id:-}" =~ ^[a-zA-Z0-9_-]{8,128}$ ]] ||
    { echo "Set FELIX_IDP_CLIENT_ID in the target GitHub Environment" >&2; exit 1; }
fi
[[ "$APP_NAME" =~ ^[a-z][a-z0-9]{1,9}$ ]]
[[ "$TARGET" == staging || "$TARGET" == production ]]
[[ "$TF_STATE_BUCKET" =~ ^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$ ]]
account=$(aws sts get-caller-identity --query Account --output text)
name="$APP_NAME-$TARGET"

jq -e --arg name "$name" --arg target "$TARGET" --arg acct "$account" --arg region "$AWS_REGION" --arg image "${AUTH_IMAGE:-}" '
  ((.felix_auth // false) == ($image != "")) and
  (if .felix_auth then .worker_enabled == false else true end) and
  .environment == $target and .account == $acct and .region == $region and
  .name == $name and .cluster == $name and
  .registry == ($acct + ".dkr.ecr." + $region + ".amazonaws.com/" + $name) and
  (.origin | test("^https://[a-z0-9.-]+$")) and
  (.subnets | length == 2) and
  (.target_group | startswith("arn:aws:elasticloadbalancing:" + $region + ":" + $acct + ":targetgroup/" + $name + "/")) and
  (if .worker_enabled == true then
    (.tasks | keys == ["api","migrate","worker"]) and .storage != null
  else
    .worker_enabled == false and (.tasks | keys == ["api","migrate"]) and .storage == null
  end) and
  all(.tasks | to_entries[];
      .value.execution_role == ("arn:aws:iam::" + $acct + ":role/" + $name + "-" + .key + "-execution") and
      all(.value.secrets[]; startswith("arn:aws:secretsmanager:" + $region + ":" + $acct + ":secret:" + $name + "/")))
' <<< "$TF_VAR_deployment" >/dev/null

aws ecs describe-clusters --clusters "$name" |
  jq -e --arg name "$name" '(.clusters | length == 1) and .clusters[0].clusterName == $name and .clusters[0].status == "ACTIVE"' >/dev/null
repositories=("$name/backend")
if [[ -z "${AUTH_IMAGE:-}" ]]; then repositories+=("$name/web"); fi
aws ecr describe-repositories --repository-names "${repositories[@]}" |
  jq -e --argjson n "${#repositories[@]}" '(.repositories | length == $n) and all(.repositories[]; .imageTagMutability == "IMMUTABLE")' >/dev/null
