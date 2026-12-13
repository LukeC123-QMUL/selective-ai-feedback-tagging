#!/usr/bin/env bash
# Builds and starts the Decider server on http://127.0.0.1:8000 (loopback only, no auth).
set -euo pipefail
cd "$(dirname "$0")"
docker build -q -t strands-decider-cpu .
docker volume create decider-models >/dev/null
docker rm -f strands-decider 2>/dev/null || true
docker run -d --name strands-decider -p 127.0.0.1:8000:8000 -v decider-models:/models strands-decider-cpu
echo "Started. First run downloads the model (about 16 GB). Follow with: docker logs -f strands-decider"
