#!/usr/bin/env bash
# Deploys the latest code on the EC2 machine (docs/deploy.md, step 7): pull, build the server image, apply the
# migrations, then start or replace the containers. Run as ec2-user, after setup.sh and with /opt/nyaai/.env filled in:
#   bash /opt/nyaai/app/infra/aws/deploy.sh
# The old server keeps answering until the new image is built and migrated; the swap takes a few seconds.
# Settings: APP_DIR (default /opt/nyaai/app), ENV_FILE (default /opt/nyaai/.env), NO_PULL=1 to deploy what is there.
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/nyaai/app}"
export ENV_FILE="${ENV_FILE:-/opt/nyaai/.env}"
[ -s "$ENV_FILE" ] || { echo "$ENV_FILE is missing or empty (docs/deploy.md, step 6)" >&2; exit 1; }

cd "$APP_DIR"
if [ "${NO_PULL:-}" != 1 ]; then git pull --ff-only; fi
echo "Deploying $(git log -1 --format='%h %s' | cut -c1-80)"

compose() { docker compose --env-file "$ENV_FILE" -f infra/aws/docker-compose.yml "$@"; }
compose build server
compose run --rm migrate
compose up -d --remove-orphans server caddy
docker image prune -f >/dev/null

for _ in $(seq 1 30); do
  status="$(docker inspect -f '{{.State.Health.Status}}' "$(compose ps -q server)" 2>/dev/null || true)"
  if [ "$status" = healthy ]; then
    compose ps
    echo "The server is up."
    exit 0
  fi
  sleep 2
done
compose logs --tail 50 server
echo "The server did not report healthy within a minute; see the log above." >&2
exit 1
