#!/bin/sh
set -eu

node scripts/production-preflight.mjs --config-only
exec "$@"
