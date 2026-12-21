#!/usr/bin/env bash
set -euo pipefail

aws ecs list-tasks --cluster "$CLUSTER" --family "$CLUSTER-migrate" |
  jq -e '.taskArns | length == 0' >/dev/null ||
  { echo "Check the current migration before retrying" >&2; exit 1; }

task=$(aws ecs run-task --cluster "$CLUSTER" --task-definition "$TASK_DEFINITION" \
  --launch-type FARGATE --network-configuration "$NETWORK" --count 1 \
  --started-by "felix-$RELEASE_ID" |
  jq -er 'if (.failures | length) == 0 and (.tasks | length) == 1 then .tasks[0].taskArn
          else error(.failures | tostring) end')
echo "Waiting for migration $task"
aws ecs wait tasks-stopped --cluster "$CLUSTER" --tasks "$task"
aws ecs describe-tasks --cluster "$CLUSTER" --tasks "$task" |
  jq -e --arg arn "$task" --arg revision "$TASK_DEFINITION" '
    .tasks[0] | .taskArn == $arn and .taskDefinitionArn == $revision and
    .stopCode == "EssentialContainerExited" and
    any(.containers[]; .name == "migrate" and .exitCode == 0)' >/dev/null ||
  { echo "Migration failed. Check /ecs/$CLUSTER/migrate in CloudWatch Logs." >&2; exit 1; }
