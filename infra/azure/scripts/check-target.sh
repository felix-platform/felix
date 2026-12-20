#!/usr/bin/env bash
set -euo pipefail

: "${TF_VAR_deployment:?Set AZURE_DEPLOYMENT for this environment}"
if jq -e '.felix_idp_issuer != null' <<< "$TF_VAR_deployment" >/dev/null; then
  jq -e '.felix_idp_issuer | test("^https://[a-z0-9.-]+(:[0-9]+)?$")' <<< "$TF_VAR_deployment" >/dev/null ||
    { echo "Set a valid HTTPS felix_idp_issuer in the deployment output" >&2; exit 1; }
  [[ "${TF_VAR_felix_idp_client_id:-}" =~ ^[a-zA-Z0-9_-]{8,128}$ ]] ||
    { echo "Set FELIX_IDP_CLIENT_ID in the target GitHub Environment" >&2; exit 1; }
fi
[[ "$APP_NAME" =~ ^[a-z][a-z0-9]{1,9}$ ]]
[[ "$TARGET" == staging || "$TARGET" == production ]]
[[ "$TF_STATE_STORAGE" =~ ^[a-z0-9]{3,24}$ ]]
[[ "$(az account show --query id -o tsv)" == "$ARM_SUBSCRIPTION_ID" ]]

name="$APP_NAME-$TARGET"
jq -e --arg name "$name" --arg target "$TARGET" --arg sub "$ARM_SUBSCRIPTION_ID" --arg image "${AUTH_IMAGE:-}" '
  ("/subscriptions/" + $sub + "/resourceGroups/" + .group + "/providers/") as $base |
  ((.felix_auth // false) == ($image != "")) and
  (if .felix_auth then .worker_enabled == false else true end) and
  .environment == $target and
  .subscription == $sub and
  .name == $name and
  .group == ("rg-" + .name) and
  ((.environment_id | ascii_downcase) == (($base + "Microsoft.App/managedEnvironments/cae-" + .name) | ascii_downcase)) and
  (if .worker_enabled == true then
    (.identities | keys == ["api", "migrate", "worker"]) and
    (.storage_name | type == "string" and length > 0)
  else
    .worker_enabled == false and (.identities | keys == ["api", "migrate"]) and .storage_name == null
  end) and
  all(.identities[]; (ascii_downcase | startswith(($base + "Microsoft.ManagedIdentity/userAssignedIdentities/") | ascii_downcase))) and
  (.registry | test("^[a-z0-9]+[.]azurecr[.]io$")) and
  (.origin | startswith("https://" + $name + ".")) and
  (.origin | endswith(".azurecontainerapps.io"))
' <<< "$TF_VAR_deployment" >/dev/null

registry=$(jq -r .registry <<< "$TF_VAR_deployment")
group=$(jq -r .group <<< "$TF_VAR_deployment")
[[ "$(az acr show -n "${registry%%.*}" -g "$group" --query loginServer -o tsv)" == "$registry" ]]
domain=$(az containerapp env show -n "cae-$name" -g "$group" --query properties.defaultDomain -o tsv)
[[ "$(jq -r .origin <<< "$TF_VAR_deployment")" == "https://$name.$domain" ]]
