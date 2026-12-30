#!/bin/sh
# Use only the development workspace and the built app. No system service changes.
set -eu
cd "$(dirname "$0")/.."
umask 077
export PATH="$PWD/artifacts/tools/node_modules/.bin:$PATH"
export HOST=127.0.0.1 PORT=15055 TZ=Europe/Lisbon NODE_ENV=production
export DB_TYPE=sqlite CONFIG_DIRECTORY="$PWD/artifacts/tracking/config"
export NEXT_TELEMETRY_DISABLED=1 SEERR_TRACKING_PREVIEW=1
if [ ! -f dist/index.js ] || [ ! -f .next/BUILD_ID ]; then
  echo 'Run pnpm build before starting the tracking preview.' >&2
  exit 1
fi
mkdir -p "$CONFIG_DIRECTORY/db" "$CONFIG_DIRECTORY/logs"
exec node dist/index.js
