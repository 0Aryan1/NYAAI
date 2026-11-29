#!/usr/bin/env bash
# One-time setup of a fresh AWS EC2 machine for the pilot's API server (docs/deploy.md, step 5).
# For Amazon Linux 2023 on Arm (t4g.small) or x86. Run as ec2-user:
#   curl -fsSL <raw link to this file> -o setup.sh   (or copy it over with scp)
#   bash setup.sh git@github.com:<you>/<repo>.git
# It installs Docker with the compose and buildx plugins, adds 2 GB of swap (the image build needs more than the
# machine's 2 GB at its peak), clones the repo to /opt/nyaai/app and makes an empty /opt/nyaai/.env (owner-only) for
# the settings. Safe to run again.
set -euo pipefail

REPO_URL="${1:?usage: bash setup.sh <git clone url>}"
COMPOSE_VERSION=v2.40.3
BUILDX_VERSION=v0.29.1

sudo dnf install -y docker git
sudo systemctl enable --now docker
sudo usermod -aG docker "$USER"

plugins=/usr/local/lib/docker/cli-plugins
sudo mkdir -p "$plugins"
case "$(uname -m)" in
  aarch64) compose_arch=aarch64 buildx_arch=arm64 ;;
  x86_64) compose_arch=x86_64 buildx_arch=amd64 ;;
  *) echo "unsupported machine: $(uname -m)" >&2; exit 1 ;;
esac
if ! docker compose version 2>/dev/null | grep -q "${COMPOSE_VERSION#v}"; then
  sudo curl -fsSL -o "$plugins/docker-compose" \
    "https://github.com/docker/compose/releases/download/${COMPOSE_VERSION}/docker-compose-linux-${compose_arch}"
  sudo chmod +x "$plugins/docker-compose"
fi
if ! docker buildx version 2>/dev/null | grep -q "${BUILDX_VERSION}"; then
  sudo curl -fsSL -o "$plugins/docker-buildx" \
    "https://github.com/docker/buildx/releases/download/${BUILDX_VERSION}/buildx-${BUILDX_VERSION}.linux-${buildx_arch}"
  sudo chmod +x "$plugins/docker-buildx"
fi

if ! swapon --show | grep -q /swapfile; then
  sudo fallocate -l 2G /swapfile
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile
  sudo swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap defaults 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

sudo mkdir -p /opt/nyaai
sudo chown "$USER:$USER" /opt/nyaai
if [ ! -d /opt/nyaai/app/.git ]; then
  git clone "$REPO_URL" /opt/nyaai/app
fi
if [ ! -f /opt/nyaai/.env ]; then
  install -m 600 /dev/null /opt/nyaai/.env
  echo "Made /opt/nyaai/.env (empty): fill it in from docs/deploy.md, step 6."
fi

echo "Done. Log out and back in (for the docker group), fill in /opt/nyaai/.env, then: bash /opt/nyaai/app/infra/aws/deploy.sh"
