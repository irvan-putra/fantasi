#!/bin/sh
# Every check, in one command, from a clean checkout.
# The list and its order live in tools/check_groups.json, which the CI jobs read too, so this
# command and the workflow cannot drift apart.
set -e
root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"
[ -d node_modules ] || npm ci
exec node tools/run_group.js all
