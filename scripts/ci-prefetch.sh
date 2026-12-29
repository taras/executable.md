#!/usr/bin/env bash
set -e -o pipefail

# Deno may fetch npm packages before it starts a task's script. Repeat only
# this frozen, no-op task so an interrupted download cannot skip preparation.
if ! deno task --frozen --eval true; then
  echo 'Deno npm prefetch retry'
  deno task --frozen --eval true
fi
echo 'Deno npm prefetch complete'
