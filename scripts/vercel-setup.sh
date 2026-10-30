#!/usr/bin/env bash
# Copies the app's settings from .env.local to the linked Vercel project (Preview and Production),
# then migrates and seeds the Neon database. Values are piped, never printed.
# Usage: bash scripts/vercel-setup.sh <file with the pulled Neon env>
set -euo pipefail
cd "$(dirname "$0")/.."
neon_env="${1:?pass the file from: vercel env pull <file> --environment production}"

vars=(FEE_PAYER_SECRET SETTLEMENT_SECRET ANCHORING_SECRET TREASURY_SECRET TREASURY_PUBKEY USDC_MINT
  VAULT_ENCRYPTION_KEY SESSION_SECRET GROQ_API_KEY META_API_KEY AI_MODEL AI_FALLBACK_MODEL
  AI_VISION_MODEL AI_VISION_FALLBACK_MODEL SAM_MODEL)

value() { grep "^$1=" "$2" | head -1 | cut -d= -f2- | sed 's/^"//; s/"$//' | tr -d '\n'; }

for e in preview production; do
  [ "$e" = production ] && printf devnet | vercel env add SOLANA_CLUSTER "$e" >/dev/null 2>&1 || true
  for name in "${vars[@]}"; do
    vercel env rm "$name" "$e" --yes >/dev/null 2>&1 || true
    value "$name" .env.local | vercel env add "$name" "$e" >/dev/null
    echo "set $name ($e)"
  done
done

neon_url="$(value DATABASE_URL_UNPOOLED "$neon_env")"
DATABASE_URL="$neon_url" npx drizzle-kit migrate
DATABASE_URL="$neon_url" BLOB_READ_WRITE_TOKEN="$(value BLOB_READ_WRITE_TOKEN "$neon_env")" \
  APP_URL="https://verichainx-shop.vercel.app" npx tsx scripts/seed.mts
