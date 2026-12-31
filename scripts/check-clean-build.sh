#!/usr/bin/env bash

# Verify the complete first-run build without using local dependencies or caches.
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/arc-forge-clean-build.XXXXXX")"
PROJECT_DIR="${WORK_DIR}/project"
HOME_DIR="${WORK_DIR}/home"
STEP="initializing clean build"

cleanup() {
    rm -rf "$WORK_DIR"
}

on_error() {
    local status=$?
    echo >&2
    echo "Error: clean build failed during ${STEP}." >&2
    echo "This check starts without a Tailwind CLI in HOME." >&2
    echo "Review the setup command above: Tailwind uses scripts/ensure-tailwind.sh." >&2
    exit "$status"
}

trap on_error ERR
trap cleanup EXIT

mkdir -p "$PROJECT_DIR" "$HOME_DIR"

STEP="creating an isolated workspace"
tar \
    --exclude="./.git" \
    --exclude="./.cache" \
    --exclude="./.playwright-mcp" \
    --exclude="./dist" \
    --exclude="./.build.lock" \
    --exclude="./.build-stamp" \
    -cf - -C "$ROOT_DIR" . | tar -xf - -C "$PROJECT_DIR"

STEP="checking dependency isolation"
if [[ -e "$HOME_DIR/.local/bin/tailwindcss" ]]; then
    echo "Error: clean HOME unexpectedly contains a Tailwind CLI." >&2
    exit 1
fi

STEP="running dependency bootstrap regression tests"
(cd "$PROJECT_DIR" && python3 tests/test_bootstrap_errors.py)

# build.py resolves the Tailwind path through HOME.
export HOME="$HOME_DIR"

STEP="running python3 build.py from the clean workspace"
(cd "$PROJECT_DIR" && python3 build.py)

STEP="checking clean build output"
for output in \
    "$PROJECT_DIR/dist/index.html" \
    "$PROJECT_DIR/dist/assets/styles.css"; do
    if [[ ! -s "$output" ]]; then
        echo "Error: expected non-empty build output is missing: ${output#"$PROJECT_DIR"/}" >&2
        exit 1
    fi
done

TAILWIND_PATH="$HOME_DIR/.local/bin/tailwindcss"
if [[ ! -x "$TAILWIND_PATH" ]]; then
    echo "Error: clean build did not produce an executable Tailwind CLI at ${TAILWIND_PATH}." >&2
    exit 1
fi
if ! "$TAILWIND_PATH" --help >/dev/null 2>&1; then
    echo "Error: bootstrapped Tailwind CLI cannot execute on Linux $(uname -m)." >&2
    echo "The clean build downloaded an incompatible architecture-specific asset." >&2
    exit 1
fi

echo "Clean build passed: Tailwind CLI is executable on $(uname -m); Tailwind bootstrapped in an isolated workspace."