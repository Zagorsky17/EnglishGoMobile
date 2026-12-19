#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
find app/src/main/assets tools -name '*.js' -print0 | xargs -0 -n 1 node --check
for check in tools/*check.js; do
    node "$check"
done
