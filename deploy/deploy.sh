#!/bin/bash
# Runs on the server (via SSM). Usage: deploy.sh ghcr.io/adminleo/audit-clue:vX.Y.Z
set -euo pipefail
IMAGE="$1"
cd /opt/audit-clue
case "$IMAGE" in ghcr.io/adminleo/audit-clue:v*) ;; *) echo "refusing image $IMAGE"; exit 1;; esac
echo "APP_IMAGE=$IMAGE" > image.env
docker compose --env-file image.env pull app
docker compose --env-file image.env up -d
docker image prune -f >/dev/null
docker compose ps
