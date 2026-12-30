#!/usr/bin/env bash
# Emite el certificado TLS con Let's Encrypt una vez que el DNS propaga.
set -euo pipefail

DOMAIN="socialempires.duckdns.org"
EMAIL="${LETSENCRYPT_EMAIL:?Define LETSENCRYPT_EMAIL}"

echo "==> Verificar DNS"
RESOLVED=$(dig +short "$DOMAIN" | tail -n1)
PUBLIC_IP=$(curl -fsS https://ifconfig.me)
if [ "$RESOLVED" != "$PUBLIC_IP" ]; then
  echo "DNS no coincide: $DOMAIN resuelve a $RESOLVED, IP pública $PUBLIC_IP"
  exit 1
fi

echo "==> Nginx: config HTTP-only temporal"
sudo tee /etc/nginx/sites-available/socialempires >/dev/null <<'EOF'
server {
    listen 80;
    server_name socialempires.duckdns.org;
    location / {
        return 200 "ok\n";
        add_header Content-Type text/plain;
    }
}
EOF
sudo ln -sf /etc/nginx/sites-available/socialempires /etc/nginx/sites-enabled/socialempires
sudo nginx -t && sudo systemctl reload nginx

echo "==> Certbot"
sudo certbot --nginx \
  -d "$DOMAIN" \
  --non-interactive \
  --agree-tos \
  -m "$EMAIL" \
  --redirect

echo "==> Timer de renovación"
sudo systemctl enable --now certbot.timer
sudo systemctl status certbot.timer --no-pager

echo "TLS OK. Ahora copia nginx/socialempires.conf y recarga."
