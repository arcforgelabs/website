#!/usr/bin/env bash
set -euo pipefail
: "${AWS_ACCESS_KEY_ID:?Missing upload configuration}" "${AWS_SECRET_ACCESS_KEY:?Missing upload configuration}" "${ENDPOINT:?Missing upload configuration}"
export AWS_DEFAULT_REGION=auto AWS_REQUEST_CHECKSUM_CALCULATION=when_required AWS_RESPONSE_CHECKSUM_VALIDATION=when_required
case "${1:-}" in
  test) [[ "$ENDPOINT" == http://127.0.0.1:5000 ]] || exit 2 ;;
  production) [[ "$ENDPOINT" =~ ^https://[a-z0-9]+[.]r2[.]cloudflarestorage[.]com/?$ ]] || exit 2 ;;
  *) exit 2 ;;
esac
bucket=s3://arcforge-website
test -s dist/index.html && test -s dist/_redirects || exit 1
if find dist -type l | grep -q .; then echo 'Unexpected symlink'; exit 1; fi
upload() { aws --endpoint-url "$ENDPOINT" s3 cp dist/ "$bucket/" --recursive --only-show-errors --no-follow-symlinks "$@"; }
upload --exclude '*.html' --exclude '_redirects'
upload --exclude '*' --include '*.html' --exclude 'index.html'
aws --endpoint-url "$ENDPOINT" s3 cp dist/_redirects "$bucket/_redirects" --only-show-errors
aws --endpoint-url "$ENDPOINT" s3 cp dist/index.html "$bucket/index.html" --only-show-errors
proof=$(mktemp -d)
trap 'rm -rf "$proof"' EXIT
(cd dist && find . -type f -print0 | sort -z | xargs -0 sha256sum) > "$proof/checksums"
mkdir "$proof/readback"
aws --endpoint-url "$ENDPOINT" s3 cp "$bucket/" "$proof/readback/" --recursive --only-show-errors
(cd "$proof/readback" && sha256sum --check --quiet ../checksums)
echo "Verified $(wc -l < "$proof/checksums") files in $1 for ${GITHUB_SHA:-local}."
