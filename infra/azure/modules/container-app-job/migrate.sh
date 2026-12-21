#!/usr/bin/env bash
set -euo pipefail

az containerapp job execution list --subscription "$SUBSCRIPTION" -g "$GROUP" -n "$JOB" -o json |
  jq -e 'type == "array" and all(.[]; .properties.status != "Running" and .properties.status != "Processing")' >/dev/null ||
  { echo "Check the current migration before retrying" >&2; exit 1; }

args=(--subscription "$SUBSCRIPTION" -g "$GROUP" -n "$JOB")
if [[ -n "${JOB_TEMPLATE:-}" ]]; then args+=(--yaml "$JOB_TEMPLATE"); fi
execution=$(az containerapp job start "${args[@]}" --query name -o tsv)
[[ -n "$execution" ]] ||
  { echo "No migration execution ID returned" >&2; exit 1; }
echo "Waiting for migration $execution"
for _ in {1..100}; do
  status=$(az containerapp job execution show --subscription "$SUBSCRIPTION" -g "$GROUP" -n "$JOB" \
    --job-execution-name "$execution" --query properties.status -o tsv)
  case "$status" in
    Succeeded) break ;;
    Failed|Stopped|Degraded|Canceled|Cancelled) echo "Migration $status" >&2; exit 1 ;;
  esac
  sleep 10
done
[[ "$status" == Succeeded ]] || { echo "Migration timed out" >&2; exit 1; }
