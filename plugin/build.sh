#!/usr/bin/env bash
# Rebuild the WhatsAPI Connect WordPress plugin bundle from plugin/src.
# Produces assets/whatsapi-admin.js (single file, React inlined) + css.
set -euo pipefail
cd "$(dirname "$0")"
OUT=whatsapi-connect/assets
mkdir -p "$OUT"

# bun 1.3.x: --outfile is broken ("multiple files share the same output
# path"); use --outdir with explicit naming instead.
bun build src/index.jsx \
  --target=browser \
  --minify \
  --outdir "$OUT" \
  --entry-naming='whatsapi-admin.[ext]' \
  --asset-naming='[name].[ext]'

# styles: ship the authored stylesheet verbatim (not minified)
cp src/styles.css "$OUT/whatsapi-admin.css"

echo "Plugin bundle rebuilt:"
ls -la "$OUT"
