#!/usr/bin/env bash
# Muestra cómo está montado el servidor: qué proceso atiende cada puerto y qué
# proxy hay delante. Solo lee y no imprime contraseñas ni archivos .env.
echo "== Sistema";        . /etc/os-release; echo "$PRETTY_NAME, $(python3 --version)"; df -h --output=avail,target "$HOME" | tail -1
echo "== Puertos";        sudo ss -ltnp | awk 'NR>1 {print $4, $6}' | sort -u
echo "== Contenedores";   command -v docker >/dev/null && sudo docker ps --format '{{.Names}} | {{.Image}} | {{.Ports}}' || echo "sin Docker"
echo "== Servicios";      systemctl list-units --type=service --state=running --no-legend | awk '{print $1}' | grep -iE 'social|gunicorn|uvicorn|nginx|caddy|docker'
echo "== Gunicorn";       pgrep -af 'gunicorn|uvicorn' | cut -c1-160 | sort -u -k2 | head
echo "== Caddyfile";      for file in /etc/caddy/Caddyfile $(sudo find /home /opt /srv -name 'Caddyfile*' -not -path '*/oci/*' 2>/dev/null); do
    sudo test -f "$file" && { echo "-- $file"; sudo grep -nE '^[^#]*(\{|\}|handle|route|reverse_proxy|root|order|try_files|file_server)' "$file" | grep -viE 'auth|password|token|secret'; }
done
echo "== Compose";        sudo find /home /opt /srv -maxdepth 4 \( -name 'docker-compose*.yml' -o -name 'compose*.y*ml' \) 2>/dev/null
exit 0
