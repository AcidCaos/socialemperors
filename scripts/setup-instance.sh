#!/usr/bin/env bash
# Bootstrap inicial de la instancia OCI (ejecutar una sola vez con sudo).
set -euo pipefail

echo "==> Update"
sudo apt-get update -y
sudo apt-get upgrade -y

echo "==> Paquetes base"
sudo apt-get install -y \
  nginx certbot python3-certbot-nginx \
  postgresql postgresql-contrib redis-server \
  curl cron git ufw python3-venv python3-pip build-essential \
  ca-certificates gnupg lsb-release dnsutils

echo "==> Node.js 20 (NodeSource)"
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs

echo "==> Usuario socialempires"
id -u socialempires >/dev/null 2>&1 || sudo useradd --system --create-home --shell /bin/bash socialempires
sudo mkdir -p /opt/socialempires /var/log/socialempires
sudo chown -R socialempires:socialempires /opt/socialempires /var/log/socialempires

echo "==> Firewall (ufw)"
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw --force enable

echo "==> PostgreSQL"
sudo -u postgres psql -v ON_ERROR_STOP=1 <<'SQL'
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'socialempires') THEN
    CREATE ROLE socialempires LOGIN PASSWORD 'CAMBIAR_PASSWORD_SEGURA';
  END IF;
END $$;
SQL
sudo -u postgres psql -tc "SELECT 1 FROM pg_database WHERE datname = 'socialempires'" | grep -q 1 || \
  sudo -u postgres createdb -O socialempires socialempires

echo "==> Redis (bind local)"
sudo sed -i 's/^# *bind .*/bind 127.0.0.1 ::1/' /etc/redis/redis.conf || true
sudo sed -i 's/^# *protected-mode .*/protected-mode yes/' /etc/redis/redis.conf || true
sudo systemctl restart redis-server

echo "==> Nginx base"
sudo rm -f /etc/nginx/sites-enabled/default

echo "==> oci-cli (para backups)"
sudo pip3 install oci-cli || true

echo "Bootstrap OK. Siguiente: configurar DuckDNS, TLS y deploy."
