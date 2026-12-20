#!/usr/bin/env bash
set -euo pipefail

: "${TF_VAR_deployment:?Set AZURE_DEPLOYMENT for this environment}"
registry=$(jq -er .registry <<< "$TF_VAR_deployment")
issuer=$(jq -r '.felix_idp_issuer // empty' <<< "$TF_VAR_deployment")
tag="$GITHUB_SHA-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
case "$TARGET" in
  staging) ;;
  production)
    [[ "$STAGING_REGISTRY_ID" == /subscriptions/*/resourceGroups/rg-"$APP_NAME"-staging/providers/Microsoft.ContainerRegistry/registries/* ]]
    [[ "$STAGING_BACKEND" =~ ^sha256:[0-9a-f]{64}$ ]]
    [[ -n "$issuer" || "$STAGING_WEB" =~ ^sha256:[0-9a-f]{64}$ ]]
    ;;
  *) exit 1 ;;
esac

if [[ "$TARGET" == staging || -n "$issuer" ]]; then
  az acr login --name "${registry%%.*}"
fi

for image in backend web; do
  # Only legacy web images can be promoted unchanged between environments.
  expected=""
  if [[ "$TARGET" == staging || ( "$image" == web && -n "$issuer" ) ]]; then
    args=(--target "$image")
    if [[ "$image" == web && -n "$issuer" ]]; then
      args+=(--build-arg "VITE_FELIX_IDP_CLIENT_ID=${TF_VAR_felix_idp_client_id:?}"
             --build-arg "VITE_FELIX_IDP_ISSUER=$issuer")
    fi
    docker build --platform linux/amd64 --provenance=false "${args[@]}" -t "$registry/$image:$tag" .
    docker push "$registry/$image:$tag"
  else
    expected=$STAGING_BACKEND
    if [[ "$image" == web ]]; then expected=$STAGING_WEB; fi
    az acr import --name "${registry%%.*}" --registry "$STAGING_REGISTRY_ID" \
      --source "$image@$expected" --image "$image:$tag"
  fi
  digest=$(az acr repository show --name "${registry%%.*}" --image "$image:$tag" --query digest -o tsv)
  [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]]
  if [[ -n "$expected" ]]; then
    [[ "$digest" == "$expected" ]] || { echo "Digest mismatch for $image" >&2; exit 1; }
  else
    docker image inspect "$registry/$image:$tag" --format '{{json .RepoDigests}}' |
      jq -e --arg ref "$registry/$image@$digest" 'index($ref) != null' >/dev/null
  fi
  echo "$image=$digest" >> "$GITHUB_OUTPUT"
done
