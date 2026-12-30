#!/usr/bin/env bash
# Deploy idempotente en la instancia OCI.
set -euo pipefail

REPO_DIR="/opt/socialempires"
BRANCH="${1:-main}"

echo "==> Pull ${BRANCH}"
cd "$REPO_DIR"
git fetch origin "$BRANCH"
git checkout "$BRANCH"
git reset --hard "origin/$BRANCH"

echo "==> Backend: venv + deps"
cd "$REPO_DIR/backend"
python3 -m venv .venv --upgrade-deps
.venv/bin/pip install --upgrade pip wheel
.venv/bin/pip install -r requirements.txt

echo "==> Backend: migraciones"
.venv/bin/alembic upgrade head

echo "==> Client: build"
cd "$REPO_DIR/client"
npm ci --no-audit --no-fund
npm run build

echo "==> Permisos"
sudo chown -R socialempires:socialempires "$REPO_DIR/backend" "$REPO_DIR/client/dist"

echo "==> Restart API"
sudo systemctl restart socialempires-api
sleep 2
sudo systemctl is-active --quiet socialempires-api

echo "==> Reload Nginx"
sudo nginx -t
sudo systemctl reload nginx

echo "==> Health check"
curl -fsS https://socialempires.duckdns.org/health
echo
echo "Deploy OK"
