#!/usr/bin/env bash
set -euo pipefail
: "${APP_TARGET:?}" "${RELEASE_DIR:?}" "${SCRIPTS:?}"

export GROUP="rg-$APP_TARGET" JOB="$APP_TARGET-migrate" SUBSCRIPTION="$ARM_SUBSCRIPTION_ID"
base="/subscriptions/$SUBSCRIPTION/resourceGroups/$GROUP/providers/Microsoft.App"
apps=("$APP_TARGET")
if jq -e '.worker_enabled' <<< "$DEPLOYMENT" >/dev/null; then apps+=("$APP_TARGET-worker"); fi

# Azure replaces the whole execution template on override. Keep the command,
# resources and secret references; never change the stored job for a release.
export JOB_TEMPLATE="$RELEASE_DIR/migration.yaml"
az containerapp job show --subscription "$SUBSCRIPTION" -g "$GROUP" -n "$JOB" -o json |
  jq -e -L "$SCRIPTS" --argjson target "$DEPLOYMENT" --arg id "$base/jobs/$JOB" '
    include "images";
    select((.id | ascii_downcase) == ($id | ascii_downcase)) |
    .properties | select((.environmentId | ascii_downcase) == ($target.environment_id | ascii_downcase)
      and .configuration.triggerType == "Manual") |
    .template | select((.containers[0].command | length) > 0 and
      ([.containers[0].env[] | {key:.name, value:.secretRef}] | from_entries) ==
        {DATABASE_URL:"migration-url", RUNTIME_DATABASE_URL:"runtime-url"}) |
    .containers |= release_images("migration"; "env")
  ' > "$JOB_TEMPLATE" || { echo "Check the migration job template" >&2; exit 1; }

# One PATCH per app keeps Web and API together in a single revision.
app_url() {
  echo "https://management.azure.com$base/containerApps/$1?api-version=2025-07-01"
}

read_app() {
  az rest --method get --url "$1" -o json |
    jq -e --argjson target "$DEPLOYMENT" '
      .properties | select(.configuration.activeRevisionsMode == "Single" and
        ((.environmentId // .managedEnvironmentId) | ascii_downcase) == ($target.environment_id | ascii_downcase)) |
      {revision: .latestRevisionName, containers: .template.containers}'
}

for app in "${apps[@]}"; do
  role=api
  if [[ "$app" == "$APP_TARGET-worker" ]]; then role=worker; fi
  read_app "$(app_url "$app")" > "$RELEASE_DIR/$app.before"
  jq -e -L "$SCRIPTS" --argjson target "$DEPLOYMENT" --arg role "$role" '
    include "images";
    {properties:{template:{containers:(.containers | release_images($role; "env"))}}}
  ' "$RELEASE_DIR/$app.before" > "$RELEASE_DIR/$app.json"
done

bash "$SCRIPTS/../../infra/azure/modules/container-app-job/migrate.sh"

for app in "${apps[@]}"; do
  read_app "$(app_url "$app")" | jq -e --slurpfile before "$RELEASE_DIR/$app.before" '. == $before[0]' >/dev/null ||
    { echo "Container App $app changed during migration" >&2; exit 1; }
done
for app in "${apps[@]}"; do
  az rest --method patch --url "$(app_url "$app")" --body "@$RELEASE_DIR/$app.json" --output none
done
bash "$SCRIPTS/azure/verify.sh"
