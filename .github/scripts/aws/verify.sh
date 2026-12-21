#!/usr/bin/env bash
set -euo pipefail

cluster=$(jq -er .cluster <<< "$DEPLOYMENT")
expected=${EXPECTED_SERVICES:?Missing task definition ARNs}
services=("$cluster-api")
if jq -e '.worker_enabled' <<< "$DEPLOYMENT" >/dev/null; then
  services+=("$cluster-worker")
fi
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
