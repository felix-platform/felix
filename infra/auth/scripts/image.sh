#!/usr/bin/env bash
set -euo pipefail

# Accept only an immutable Felix Auth release. Never build a caller's Dockerfile.
: "${TF_VAR_deployment:?Missing Felix Auth deployment}"
[[ "$CLOUD" == aws || "$CLOUD" == azure ]] || exit 1
[[ "$AUTH_IMAGE" =~ ^ghcr\.io/felix-platform/felix-auth@sha256:[0-9a-f]{64}$ ]] ||
  { echo "Specify felix-auth from GHCR by digest" >&2; exit 1; }
expected=${AUTH_IMAGE#*@}
registry=$(jq -er 'select(.felix_auth == true and .worker_enabled == false) | .registry' <<< "$TF_VAR_deployment")
tag="$GITHUB_SHA-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"

case "$TARGET" in
  staging) source_image=$AUTH_IMAGE ;;
  production)
    [[ "$STAGING_BACKEND" == "$expected" ]] ||
      { echo "The requested digest did not pass staging" >&2; exit 1; }
    if [[ "$CLOUD" == aws ]]; then
      account=${STAGING_AWS_ACCOUNT_ID:-$(jq -er .account <<< "$TF_VAR_deployment")}
      [[ "$account" =~ ^[0-9]{12}$ ]] || exit 1
      source_image="$account.dkr.ecr.$AWS_REGION.amazonaws.com/$APP_NAME-staging/backend@$expected"
    else
      [[ "$STAGING_REGISTRY_ID" == /subscriptions/*/resourceGroups/rg-"$APP_NAME"-staging/providers/Microsoft.ContainerRegistry/registries/* ]] || exit 1
    fi
    ;;
  *) exit 1 ;;
esac

if [[ "$CLOUD" == azure && "$TARGET" == production ]]; then
  az acr import --name "${registry%%.*}" --registry "$STAGING_REGISTRY_ID" \
    --source "backend@$expected" --image "backend:$tag"
else
  if ! command -v skopeo >/dev/null; then
    sudo apt-get update -qq
    sudo apt-get install -y --no-install-recommends skopeo
  fi
  # Keep all registry credentials local to this step.
  DOCKER_CONFIG=$(mktemp -d)
  export DOCKER_CONFIG
  trap 'rm -f "$DOCKER_CONFIG/config.json"' EXIT
  if [[ "$TARGET" == staging ]]; then
    printf '%s' "${GHCR_TOKEN:?Missing GHCR read access}" |
      docker login ghcr.io -u "$GHCR_USER" --password-stdin
  fi
  if [[ "$CLOUD" == aws ]]; then
    aws ecr get-login-password | docker login --username AWS --password-stdin "${registry%%/*}"
    if [[ "$TARGET" == production && "${source_image%%/*}" != "${registry%%/*}" ]]; then
      aws ecr get-login-password | docker login --username AWS --password-stdin "${source_image%%/*}"
    fi
  else
    az acr login --name "${registry%%.*}"
  fi
  skopeo copy --preserve-digests --authfile "$DOCKER_CONFIG/config.json" \
    "docker://$source_image" "docker://$registry/backend:$tag"
fi

if [[ "$CLOUD" == aws ]]; then
  digest=$(aws ecr describe-images --repository-name "${registry#*/}/backend" \
    --image-ids "imageTag=$tag" --query 'imageDetails[0].imageDigest' --output text)
else
  digest=$(az acr repository show --name "${registry%%.*}" --image "backend:$tag" --query digest -o tsv)
fi
[[ "$digest" == "$expected" ]] || { echo "Felix Auth digest mismatch" >&2; exit 1; }
echo "digest=$digest" >> "$GITHUB_OUTPUT"
