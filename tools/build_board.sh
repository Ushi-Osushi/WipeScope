#!/bin/sh
# Build the gimmick-sharing board (board/, React + Vite) into docs/board/ for GitHub Pages.
# Supabase settings come from board/.env.production.local if it exists (not committed);
# without them the board runs in demo mode (sync only between tabs of the same browser).
set -e
cd "$(dirname "$0")/../board"
[ -d node_modules ] || npm ci
BOARD_BASE=/WipeScope/board/ npm run build -- --outDir ../docs/board --emptyOutDir
rm -f ../docs/board/_redirects   # Cloudflare Pages only; GitHub Pages uses docs/404.html
echo "built docs/board"
