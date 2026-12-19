#!/usr/bin/env bash
set -euo pipefail

: "${TF_VAR_deployment:?Set AZURE_DEPLOYMENT for this environment}"
registry=$(jq -er .registry <<< "$TF_VAR_deployment")
tag="$GITHUB_SHA-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
case "$TARGET" in
  staging)
    for image in backend web; do
      docker build --platform linux/amd64 --provenance=false --target "$image" -t "$registry/$image:$tag" .
    done
    az acr login --name "${registry%%.*}"
    ;;
  production)
    [[ "$STAGING_REGISTRY_ID" == /subscriptions/*/resourceGroups/rg-"$APP_NAME"-staging/providers/Microsoft.ContainerRegistry/registries/* ]]
    [[ "$STAGING_BACKEND" =~ ^sha256:[0-9a-f]{64}$ && "$STAGING_WEB" =~ ^sha256:[0-9a-f]{64}$ ]]
    ;;
  *) exit 1 ;;
esac

for image in backend web; do
  if [[ "$TARGET" == staging ]]; then
    docker push "$registry/$image:$tag"
  else
    expected=$STAGING_BACKEND
    if [[ "$image" == web ]]; then expected=$STAGING_WEB; fi
    az acr import --name "${registry%%.*}" --registry "$STAGING_REGISTRY_ID" \
      --source "$image@$expected" --image "$image:$tag"
  fi
  digest=$(az acr repository show --name "${registry%%.*}" --image "$image:$tag" --query digest -o tsv)
  [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]]
  if [[ "$TARGET" == production ]]; then
    [[ "$digest" == "$expected" ]] || { echo "Digest mismatch for $image" >&2; exit 1; }
  else
    docker image inspect "$registry/$image:$tag" --format '{{json .RepoDigests}}' |
      jq -e --arg ref "$registry/$image@$digest" 'index($ref) != null' >/dev/null
  fi
  echo "$image=$digest" >> "$GITHUB_OUTPUT"
done
