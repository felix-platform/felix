#!/usr/bin/env bash
set -euo pipefail

: "${TF_VAR_deployment:?Set AWS_DEPLOYMENT for this environment}"
: "${TF_VAR_backend_digest:?Missing backend digest}"
[[ "$TARGET" == staging || "$TARGET" == production ]]
if [[ -n "${AUTH_IMAGE:-}" ]]; then
  [[ "$AUTH_IMAGE" == "ghcr.io/felix-platform/felix-auth@$TF_VAR_backend_digest" ]] ||
    { echo "Release digest differs from Felix Auth image" >&2; exit 1; }
else
  : "${TF_VAR_web_digest:?Missing web digest}"
fi
cluster=$(jq -er .cluster <<< "$TF_VAR_deployment")
[[ "$cluster" == "$APP_NAME-$TARGET" ]]

# Auth uses the same Terraform root for both states. Applications own their two roots.
stage_terraform() {
  local stage=$1
  shift
  if [[ -n "${AUTH_IMAGE:-}" ]]; then
    TF_VAR_stage="$stage" terraform -chdir=infra/aws/auth "$@"
  else
    terraform -chdir="infra/aws/$stage" "$@"
  fi
}

apply_stage() {
  local stage=$1
  stage_terraform "$stage" init -input=false -lockfile=readonly -reconfigure \
    -backend-config="bucket=$TF_STATE_BUCKET" -backend-config="region=$AWS_REGION" \
    -backend-config="key=release/$APP_NAME/$TARGET/$stage.tfstate"
  stage_terraform "$stage" plan -lock-timeout=5m -out=release.tfplan
  stage_terraform "$stage" show -json release.tfplan |
    jq -e 'all(.resource_changes[]?;
      (.change.actions | index("delete")) == null or
      (.type == "aws_ecs_task_definition" and .change.actions == ["create","delete"]
        and .change.before.family == .change.after.family))' >/dev/null ||
    { echo "Review destructive changes separately" >&2; exit 1; }
  stage_terraform "$stage" apply -lock-timeout=5m release.tfplan
}

aws ecs list-tasks --cluster "$cluster" --family "$cluster-migrate" |
  jq -e '.taskArns | length == 0' >/dev/null ||
  { echo "Check the current migration before retrying" >&2; exit 1; }

apply_stage migration
definition=$(stage_terraform migration output -raw task_definition)
network=$(jq -c '{awsvpcConfiguration: {subnets,securityGroups:[.tasks.migrate.security_group],assignPublicIp:"DISABLED"}}' <<< "$TF_VAR_deployment")
task=$(aws ecs run-task --cluster "$cluster" --task-definition "$definition" \
  --launch-type FARGATE --network-configuration "$network" --count 1 \
  --started-by "felix-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT" |
  jq -er 'if (.failures | length) == 0 and (.tasks | length) == 1 then .tasks[0].taskArn
          else error(.failures | tostring) end')
echo "Waiting for migration $task"
aws ecs wait tasks-stopped --cluster "$cluster" --tasks "$task"
aws ecs describe-tasks --cluster "$cluster" --tasks "$task" |
  jq -e --arg arn "$task" --arg revision "$definition" '
    .tasks[0] | .taskArn == $arn and .taskDefinitionArn == $revision and
    .stopCode == "EssentialContainerExited" and
    any(.containers[]; .name == "migrate" and .exitCode == 0)' >/dev/null ||
  { echo "Migration failed. Check /ecs/$cluster/migrate in CloudWatch Logs." >&2; exit 1; }

apply_stage apps
origin=$(stage_terraform apps output -raw origin)
[[ "$origin" == "$(jq -er .origin <<< "$TF_VAR_deployment")" ]]
expected=$(stage_terraform apps output -json services)
mapfile -t services < <(jq -r 'keys[]' <<< "$expected")
aws ecs wait services-stable --cluster "$cluster" --services "${services[@]}"
aws ecs describe-services --cluster "$cluster" --services "${services[@]}" |
  jq -e --argjson expected "$expected" '
    (.failures | length) == 0 and (.services | length) == ($expected | length) and
    all(.services[];
      .taskDefinition == $expected[.serviceName] and .desiredCount > 0 and
      .runningCount == .desiredCount and .pendingCount == 0 and
      (.taskDefinition as $revision | any(.deployments[];
        .status == "PRIMARY" and .rolloutState == "COMPLETED" and .taskDefinition == $revision)))' >/dev/null ||
  { echo "The requested revision is not serving traffic" >&2; exit 1; }
echo "Deployed $TARGET to $origin"
