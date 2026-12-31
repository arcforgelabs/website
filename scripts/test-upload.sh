#!/usr/bin/env bash
set -euo pipefail
export AWS_ACCESS_KEY_ID=testing AWS_SECRET_ACCESS_KEY=testing AWS_DEFAULT_REGION=us-east-1
export ENDPOINT=http://127.0.0.1:5000
python3 -m venv "$RUNNER_TEMP/website-mock"
"$RUNNER_TEMP/website-mock/bin/pip" -q install "moto[server]==5.1.17"
"$RUNNER_TEMP/website-mock/bin/moto_server" -H 127.0.0.1 -p 5000 >"$RUNNER_TEMP/moto.log" 2>&1 &
pid=$!
trap 'kill "$pid" || true' EXIT
curl -fsS --retry 10 --retry-connrefused --retry-delay 1 "$ENDPOINT/" >/dev/null
aws --endpoint-url "$ENDPOINT" s3 mb s3://arcforge-website
bash scripts/upload.sh test
