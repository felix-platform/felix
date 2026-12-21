#!/usr/bin/env bash
set -euo pipefail
: "${APP_TARGET:?}" "${RELEASE_DIR:?}" "${SCRIPTS:?}"

export CLUSTER="$APP_TARGET" RELEASE_ID="$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
account=$(jq -er .account <<< "$DEPLOYMENT")
prefix="arn:aws:ecs:$AWS_REGION:$account"
workloads=(api)
if jq -e '.worker_enabled' <<< "$DEPLOYMENT" >/dev/null; then workloads+=(worker); fi

# Read the serving revision for each service, never an arbitrary latest API task.
service_task() {
  aws ecs describe-services --cluster "$CLUSTER" --services "$APP_TARGET-$1" |
    jq -er --arg service "$APP_TARGET-$1" --arg cluster "$prefix:cluster/$APP_TARGET" '
      select(.failures == [] and (.services | length) == 1) | .services[0] |
      select(.serviceName == $service and .clusterArn == $cluster and .status == "ACTIVE" and
        (.deployments | length) == 1 and .deployments[0].rolloutState == "COMPLETED") |
      .taskDefinition'
}

prepare() {
  local role=$1 revision
  revision=$(jq -er --arg role "$role" --arg fallback "$2" '.task_templates[$role] // $fallback' <<< "$DEPLOYMENT")
  aws ecs describe-task-definition --task-definition "$revision" --include TAGS |
    jq -e -L "$SCRIPTS" --argjson target "$DEPLOYMENT" --arg role "$role" \
      --arg family "$APP_TARGET-$role" --arg revision "$revision" --arg prefix "$prefix" '
      include "images";
      .tags as $tags | .taskDefinition |
      select(.family == $family and .status == "ACTIVE" and .networkMode == "awsvpc" and
        (.taskDefinitionArn | startswith($prefix + ":task-definition/" + $family + ":")) and
        ($revision == $family or .taskDefinitionArn == $revision) and
        .executionRoleArn == $target.tasks[$role].execution_role and
        .taskRoleArn == (if $role == "worker" then $target.storage.task_role_arn else null end)) |
      select(any(.containerDefinitions[];
        .name == $role and
        ([.secrets[] | {key:.name, value:.valueFrom}] | from_entries) == $target.tasks[$role].secrets and
        ($role != "migrate" or (.command | length) > 0))) |
      .containerDefinitions |= release_images($role; "environment") |
      {family, taskRoleArn, executionRoleArn, networkMode, containerDefinitions, volumes,
       placementConstraints, requiresCompatibilities, cpu, memory, pidMode, ipcMode,
       proxyConfiguration, inferenceAccelerators, ephemeralStorage, runtimePlatform, enableFaultInjection,
       tags: [$tags[]? | select(.key | startswith("aws:") | not)]} |
      with_entries(select(.value != null))
    ' > "$RELEASE_DIR/$role.json" ||
    { echo "Check the $role task definition and deployment settings" >&2; return 1; }
}

register() {
  local role=$1
  aws ecs register-task-definition --cli-input-json "file://$RELEASE_DIR/$role.json" |
    jq -er --slurpfile desired "$RELEASE_DIR/$role.json" --arg prefix "$prefix:task-definition/$APP_TARGET-$role:" '
      def images: [.containerDefinitions[] | {key:.name,value:.image}] | from_entries;
      .taskDefinition | select(.status == "ACTIVE" and (images == ($desired[0] | images))) |
      .taskDefinitionArn | select(startswith($prefix))'
}

# Validate every template before starting the database migration.
prepare migrate "$APP_TARGET-migrate"
for role in "${workloads[@]}"; do
  current=$(service_task "$role")
  echo "$current" > "$RELEASE_DIR/$role.arn"
  prepare "$role" "$current"
done
TASK_DEFINITION=$(register migrate)
NETWORK=$(jq -ec '{awsvpcConfiguration:{subnets,securityGroups:[.tasks.migrate.security_group],assignPublicIp:"DISABLED"}}' <<< "$DEPLOYMENT")
export TASK_DEFINITION NETWORK
bash "$SCRIPTS/../../infra/aws/modules/ecs-task/migrate.sh"

expected='{}'
for role in "${workloads[@]}"; do
  arn=$(register "$role")
  expected=$(jq -c --arg service "$APP_TARGET-$role" --arg arn "$arn" '.[$service]=$arn' <<< "$expected")
done
for role in "${workloads[@]}"; do
  current=$(service_task "$role")
  [[ "$current" == "$(< "$RELEASE_DIR/$role.arn")" ]] ||
    { echo "Service $role changed during migration" >&2; exit 1; }
done
for role in "${workloads[@]}"; do
  arn=$(jq -er --arg service "$APP_TARGET-$role" '.[$service]' <<< "$expected")
  aws ecs update-service --cluster "$CLUSTER" --service "$APP_TARGET-$role" --task-definition "$arn" \
    --output json | jq -e --arg arn "$arn" '.service.taskDefinition == $arn' >/dev/null
done
EXPECTED_SERVICES="$expected" bash "$SCRIPTS/aws/verify.sh"
