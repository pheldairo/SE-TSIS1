#!/usr/bin/env bash
# Build the site into a temp dir and run the headless-Chromium test suite.
#
#   nix shell nixpkgs#hugo nixpkgs#nodejs nixpkgs#chromium -c bash tests/run.sh
#
# (If hugo/node/chromium are not on PATH and nix is available, the script
# re-executes itself inside that nix shell.) Exit code is non-zero on any failure.
set -euo pipefail

TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(dirname "$TESTS_DIR")"

need_nix=0
for tool in hugo node; do command -v "$tool" >/dev/null 2>&1 || need_nix=1; done
if [[ -z "${CHROME_PATH:-}" ]] && ! command -v chromium >/dev/null 2>&1; then need_nix=1; fi
if [[ $need_nix == 1 ]]; then
  if [[ -z "${IN_TEST_NIX_SHELL:-}" ]] && command -v nix >/dev/null 2>&1; then
    export IN_TEST_NIX_SHELL=1
    exec nix shell nixpkgs#hugo nixpkgs#nodejs nixpkgs#chromium -c bash "$0" "$@"
  fi
  echo "run.sh: need hugo, node and chromium (or CHROME_PATH) on PATH" >&2
  exit 2
fi

export CHROME_PATH="${CHROME_PATH:-$(command -v chromium)}"

# Install pinned test dependencies on first run.
if [[ ! -d "$TESTS_DIR/node_modules/puppeteer-core" || ! -d "$TESTS_DIR/node_modules/axe-core" ]]; then
  (cd "$TESTS_DIR" && npm ci --no-audit --no-fund)
fi

# Pick a free port up front: the build's absolute permalinks (hreflang) must match the server.
export TEST_PORT="${TEST_PORT:-$(node -e "const s=require('net').createServer().listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})")}"

BUILD_DIR="$(mktemp -d -t tsis-site-build.XXXXXX)"
CACHE_DIR="$(mktemp -d -t tsis-site-cache.XXXXXX)"
trap 'rm -rf "$BUILD_DIR" "$CACHE_DIR"' EXIT

echo "==> hugo build -> $BUILD_DIR (baseURL http://127.0.0.1:$TEST_PORT/)"
(cd "$ROOT" && hugo --minify --noBuildLock \
  --cacheDir "$CACHE_DIR" \
  --baseURL "http://127.0.0.1:$TEST_PORT/" \
  --destination "$BUILD_DIR")

export HUGO_VERSION_STRING="$(hugo version)"
echo "==> running tests ($CHROME_PATH)"
cd "$ROOT"
node --test-reporter=spec "$TESTS_DIR/site.test.mjs" "$BUILD_DIR"
