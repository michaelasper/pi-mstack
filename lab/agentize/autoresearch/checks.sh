#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
git diff --check HEAD
node --test lab/agentize/*.test.mjs
node --test --test-name-pattern='real RPC packed' tests/packed.test.mjs
