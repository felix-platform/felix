#!/usr/bin/env bash
set -euo pipefail

: "${TF_VAR_deployment:?Set AZURE_DEPLOYMENT for this environment}"
registry=$(jq -er .registry <<< "$TF_VAR_deployment")
issuer=$(jq -r '.felix_idp_issuer // empty' <<< "$TF_VAR_deployment")
tag="$GITHUB_SHA-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
[[ "$TARGET" == staging || "$TARGET" == production ]]

az acr login --name "${registry%%.*}"

for image in backend web; do
  args=(--target "$image")
  if [[ "$image" == web && -n "$issuer" ]]; then
    args+=(--build-arg "VITE_FELIX_IDP_CLIENT_ID=${TF_VAR_felix_idp_client_id:?}"
           --build-arg "VITE_FELIX_IDP_ISSUER=$issuer")
  fi
  docker build --platform linux/amd64 --provenance=false "${args[@]}" -t "$registry/$image:$tag" .
  docker push "$registry/$image:$tag"
  digest=$(az acr repository show --name "${registry%%.*}" --image "$image:$tag" --query digest -o tsv)
  [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]]
  docker image inspect "$registry/$image:$tag" --format '{{json .RepoDigests}}' |
    jq -e --arg ref "$registry/$image@$digest" 'index($ref) != null' >/dev/null ||
    { echo "Digest mismatch for $image" >&2; exit 1; }
  echo "$image=$digest" >> "$GITHUB_OUTPUT"
done
