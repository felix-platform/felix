#!/usr/bin/env bash
set -euo pipefail

: "${TF_VAR_deployment:?Set AWS_DEPLOYMENT for this environment}"
registry=$(jq -er .registry <<< "$TF_VAR_deployment")
issuer=$(jq -r '.felix_idp_issuer // empty' <<< "$TF_VAR_deployment")
tag="$GITHUB_SHA-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"

login_ecr() {
  aws ecr get-login-password | docker login --username AWS --password-stdin "${1%%/*}"
}

login_ecr "$registry"
metadata=$(mktemp)
trap 'rm -f "$metadata"' EXIT
case "$TARGET" in
  staging) ;;
  production)
    [[ "$STAGING_BACKEND" =~ ^sha256:[0-9a-f]{64}$ ]]
    [[ -n "$issuer" || "$STAGING_WEB" =~ ^sha256:[0-9a-f]{64}$ ]]
    account=${STAGING_AWS_ACCOUNT_ID:-$(jq -er .account <<< "$TF_VAR_deployment")}
    [[ "$account" =~ ^[0-9]{12}$ ]]
    source_registry="$account.dkr.ecr.$AWS_REGION.amazonaws.com/$APP_NAME-staging"
    if [[ "${source_registry%%/*}" != "${registry%%/*}" ]]; then login_ecr "$source_registry"; fi
    ;;
  *) exit 1 ;;
esac

for image in backend web; do
  # The public Felix client is compiled into the web bundle for this environment.
  if [[ "$TARGET" == staging || ( "$image" == web && -n "$issuer" ) ]]; then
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
  else
    expected=$STAGING_BACKEND
    if [[ "$image" == web ]]; then expected=$STAGING_WEB; fi
    docker buildx imagetools create --prefer-index=false \
      --tag "$registry/$image:$tag" "$source_registry/$image@$expected"
  fi
  digest=$(aws ecr describe-images --repository-name "${registry#*/}/$image" \
    --image-ids "imageTag=$tag" --query 'imageDetails[0].imageDigest' --output text)
  [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ && "$digest" == "$expected" ]] ||
    { echo "Digest mismatch for $image" >&2; exit 1; }
  echo "$image=$digest" >> "$GITHUB_OUTPUT"
done
