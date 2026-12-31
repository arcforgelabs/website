#!/bin/bash

# Ensure the standalone Tailwind CSS v4 CLI used by the static build is current.
#
# Release maintenance: update TAILWIND_VERSION below when adopting a new
# Tailwind release. The release owner must run the CSS build, smoke tests, and
# the Start application Preview check documented in replit.md.
set -euo pipefail

TAILWINDCSS="${1:-${HOME}/.local/bin/tailwindcss}"
TAILWIND_VERSION="${TAILWIND_VERSION:-v4.1.13}"
TAILWIND_VERSION_FILE="${TAILWINDCSS}.version"

platform="$(uname -s)"
architecture="$(uname -m)"
if [ "$platform" != "Linux" ]; then
    echo "Error: unsupported platform for Tailwind CLI: ${platform} (${architecture}); Linux is required" >&2
    exit 1
fi

case "$architecture" in
    x86_64) asset="tailwindcss-linux-x64" ;;
    aarch64|arm64) asset="tailwindcss-linux-arm64" ;;
    *)
        echo "Error: unsupported architecture for Tailwind CLI: ${architecture}" >&2
        echo "Supported Linux architectures: x86_64, aarch64, and arm64." >&2
        echo "Run the build on a supported Linux machine or install a compatible Tailwind CLI manually." >&2
        exit 1
        ;;
esac

if [ -x "$TAILWINDCSS" ] && [ -f "$TAILWIND_VERSION_FILE" ] &&
    [ "$(cat "$TAILWIND_VERSION_FILE")" = "$TAILWIND_VERSION" ]; then
    if "$TAILWINDCSS" --help >/dev/null 2>&1; then
        exit 0
    fi
    echo "Existing Tailwind CLI cannot execute on Linux ${architecture}; refreshing it." >&2
fi

mkdir -p "$(dirname "$TAILWINDCSS")"
temporary="${TAILWINDCSS}.tmp.$$"
temporary_version="${TAILWIND_VERSION_FILE}.tmp.$$"
trap 'rm -f "$temporary" "$temporary_version"' EXIT

echo "Installing Tailwind CSS ${TAILWIND_VERSION} (${asset} for ${architecture})..."
if ! curl --fail --location --silent --show-error --retry 3 --connect-timeout 20 --max-time 900 \
    "https://github.com/tailwindlabs/tailwindcss/releases/download/${TAILWIND_VERSION}/${asset}" \
    -o "$temporary"; then
    echo "Error: Tailwind CLI download failed for ${TAILWIND_VERSION} (${asset})." >&2
    echo "Check network access or set TAILWIND_VERSION to an available release." >&2
    exit 1
fi
chmod +x "$temporary"
if ! "$temporary" --help >/dev/null 2>&1; then
    echo "Error: downloaded Tailwind CLI ${asset} is not executable on Linux ${architecture}." >&2
    echo "Check the runner architecture and use a release that publishes a compatible asset." >&2
    exit 1
fi
printf '%s\n' "$TAILWIND_VERSION" > "$temporary_version"
mv "$temporary" "$TAILWINDCSS"
mv "$temporary_version" "$TAILWIND_VERSION_FILE"
trap - EXIT