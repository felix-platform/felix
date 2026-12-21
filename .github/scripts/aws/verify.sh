#!/usr/bin/env bash
set -euo pipefail

root=${1:?Missing release root}
cluster=$(jq -er .cluster <<< "$TF_VAR_deployment")
expected=$(terraform -chdir="$root" output -json services)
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
