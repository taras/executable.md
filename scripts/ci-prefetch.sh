#!/usr/bin/env bash
set -e -o pipefail

# Deno may fetch npm packages before it starts a task's script. Repeat only
# this frozen, no-op task so an interrupted download cannot skip preparation.
deno task --frozen --eval true || deno task --frozen --eval true
