#!/usr/bin/env bash
# Downloads the pinned Effect UI tarballs into .mirror/ and checks each sha256 against the pin.
# @effect/ui is not on the npm registry. Run this before `bun install`.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p .mirror
gh release download effect-ui-9a74c82 -R Codecaine-AI/stack-port -D .mirror --skip-existing \
  -p 'effect-ui-0.0.0-9a74c82.tgz' -p 'effect-ui-devtools-0.0.0-9a74c82.tgz' -p 'effect-ui-kit-0.0.0-9a74c82.tgz'
if command -v sha256sum > /dev/null; then
  (cd .mirror && sha256sum -c ../mirror.sha256)
else
  (cd .mirror && shasum -a 256 -c ../mirror.sha256)
fi
