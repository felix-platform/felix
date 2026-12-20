#!/usr/bin/env bash
set -euo pipefail

: "${TF_VAR_deployment:?Set AWS_DEPLOYMENT for this environment}"
registry=$(jq -er .registry <<< "$TF_VAR_deployment")
issuer=$(jq -r '.felix_idp_issuer // empty' <<< "$TF_VAR_deployment")
tag="$GITHUB_SHA-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
[[ "$TARGET" == staging || "$TARGET" == production ]]

aws ecr get-login-password | docker login --username AWS --password-stdin "${registry%%/*}"
metadata=$(mktemp)
trap 'rm -f "$metadata"' EXIT

for image in backend web; do
  args=(--target web)
  if [[ "$image" == backend ]]; then
    args=(--target aws-backend)
  elif [[ -n "$issuer" ]]; then
    args+=(--build-arg "VITE_FELIX_IDP_CLIENT_ID=${TF_VAR_felix_idp_client_id:?}"
           --build-arg "VITE_FELIX_IDP_ISSUER=$issuer")
  fi
  docker buildx build --platform linux/amd64 --provenance=false --sbom=false \
    "${args[@]}" --tag "$registry/$image:$tag" --metadata-file "$metadata" --push .
  expected=$(jq -er '."containerimage.digest"' "$metadata")
  digest=$(aws ecr describe-images --repository-name "${registry#*/}/$image" \
    --image-ids "imageTag=$tag" --query 'imageDetails[0].imageDigest' --output text)
  [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ && "$digest" == "$expected" ]] ||
    { echo "Digest mismatch for $image" >&2; exit 1; }
  echo "$image=$digest" >> "$GITHUB_OUTPUT"
done
