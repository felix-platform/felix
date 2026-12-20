#!/usr/bin/env bash
set -euo pipefail

: "${TF_VAR_deployment:?Set AWS_DEPLOYMENT for this environment}"
registry=$(jq -er .registry <<< "$TF_VAR_deployment")
tag="$GITHUB_SHA-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"

login_ecr() {
  aws ecr get-login-password | docker login --username AWS --password-stdin "${1%%/*}"
}

login_ecr "$registry"
case "$TARGET" in
  staging)
    metadata=$(mktemp)
    trap 'rm -f "$metadata"' EXIT
    ;;
  production)
    [[ "$STAGING_BACKEND" =~ ^sha256:[0-9a-f]{64}$ && "$STAGING_WEB" =~ ^sha256:[0-9a-f]{64}$ ]]
    account=${STAGING_AWS_ACCOUNT_ID:-$(jq -er .account <<< "$TF_VAR_deployment")}
    [[ "$account" =~ ^[0-9]{12}$ ]]
    source_registry="$account.dkr.ecr.$AWS_REGION.amazonaws.com/$APP_NAME-staging"
    if [[ "${source_registry%%/*}" != "${registry%%/*}" ]]; then login_ecr "$source_registry"; fi
    ;;
  *) exit 1 ;;
esac

for image in backend web; do
  if [[ "$TARGET" == staging ]]; then
    build_target=$image
    if [[ "$image" == backend ]]; then build_target=aws-backend; fi
    docker buildx build --platform linux/amd64 --provenance=false --sbom=false \
      --target "$build_target" --tag "$registry/$image:$tag" --metadata-file "$metadata" --push .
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
