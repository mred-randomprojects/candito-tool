#!/bin/sh
# Claude's connector to the gym log (cli/mcp.ts). Bundles the checked-out code
# first (some 50 ms), so it always runs the app's current rules. stdout is the
# protocol's channel.
#
#   claude mcp add --scope user candito -- /path/to/candito-tool/scripts/mcp.sh
#   scripts/mcp.sh call candito_status '{}'      one call from a terminal
#
# Needs .env.connector (ignored by git) with CANDITO_DOC=users/<uid>/data/appData.
set -e
cd "$(dirname "$0")/.."
# Claude Code may start servers without the login shell's PATH.
export PATH="$HOME/google-cloud-sdk/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null 2>&1 && [ -s "$HOME/.nvm/nvm.sh" ]; then
  . "$HOME/.nvm/nvm.sh" >&2
fi
if [ -z "$CANDITO_DOC" ] && [ -f .env.connector ]; then
  set -a; . ./.env.connector; set +a
fi
# One file per process: two sessions starting at once never run a half-written bundle.
OUT=".tmp/mcp-$$.mjs"
node_modules/.bin/esbuild cli/mcp.ts --bundle --platform=node --format=esm --target=node20 --log-level=warning --outfile="$OUT" >&2
CANDITO_BUNDLE="$OUT" exec node "$OUT" "$@"
