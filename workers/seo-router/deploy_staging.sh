#!/bin/bash
# Deploy seo-router-staging only. Does not publish or change live seo-router.
set -euo pipefail
cd "$(dirname "$0")"
ENV_FILE="$(dirname "$0")/../../.env"
if [ -f "$ENV_FILE" ]; then
  if [ -z "${CLOUDFLARE_API_TOKEN:-}" ]; then
    CF_TOKEN=$(grep '^CF_WORKERS_TOKEN' "$ENV_FILE" | cut -d'"' -f2)
    if [ -z "$CF_TOKEN" ]; then
      CF_TOKEN=$(grep '^CF_API_TOKEN' "$ENV_FILE" | cut -d'"' -f2)
    fi
    CLOUDFLARE_API_TOKEN="$CF_TOKEN"
  fi
  if [ -z "${CLOUDFLARE_ACCOUNT_ID:-}" ]; then
    CLOUDFLARE_ACCOUNT_ID=$(grep '^CF_ACCOUNT_ID' "$ENV_FILE" | cut -d'"' -f2)
  fi
fi
export CLOUDFLARE_API_TOKEN
export CLOUDFLARE_ACCOUNT_ID
npx wrangler deploy --env staging --keep-vars
