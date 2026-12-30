# Despliegue en Oracle Cloud Infrastructure (OCI)

Dominio objetivo: `https://socialempires.duckdns.org`
Cliente HTML5: `https://socialempires.duckdns.org/html5/`

## Estructura en `/opt/socialempires/`
- `backend/` — FastAPI + Uvicorn (systemd `socialempires-api.service` en `127.0.0.1:8000`)
- `client/dist/` — build estático de Vite con `base: '/html5/'`
- `assets/buildingthumbs/` y `assets/music/` — servidos directamente por Nginx
- `nginx/socialempires.conf` — configuración TLS HTTP/2
- `scripts/` — `setup-instance.sh`, `setup-tls.sh`, `duckdns-update.sh`, `backup-db.sh`, `deploy.sh`

## Orden de ejecución (Ubuntu 22.04/24.04 ARM `VM.Standard.A1.Flex`)

1. **Bootstrap inicial:**
   ```bash
   sudo bash scripts/setup-instance.sh
   ```
2. **DuckDNS cada 5 min:**
   ```bash
   sudo tee /etc/default/duckdns >/dev/null <<< 'DUCKDNS_TOKEN=TU_TOKEN'
   sudo chmod 600 /etc/default/duckdns
   sudo install -m 755 scripts/duckdns-update.sh /usr/local/bin/duckdns-update.sh
   # Configurar duckdns-update.service + duckdns-update.timer y habilitar con systemctl enable --now
   ```
3. **Certificado TLS (Let's Encrypt):**
   ```bash
   LETSENCRYPT_EMAIL=tu@correo.com sudo -E bash scripts/setup-tls.sh
   ```
4. **Nginx completo:**
   ```bash
   sudo cp nginx/socialempires.conf /etc/nginx/sites-available/socialempires
   sudo ln -sf /etc/nginx/sites-available/socialempires /etc/nginx/sites-enabled/socialempires
   sudo nginx -t && sudo systemctl reload nginx
   ```
5. **Configurar `.env` del backend:**
   ```bash
   cp backend/.env.example backend/.env
   # Cambiar POSTGRES password y JWT_SECRET (openssl rand -hex 32)
   ```
6. **Deploy idempotente (backend venv + alembic + Vite build + restart):**
   ```bash
   sudo cp deploy/systemd/socialempires-api.service /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable socialempires-api
   sudo bash scripts/deploy.sh main
   ```
7. **Backups diarios a OCI Object Storage:**
   Instalar `scripts/backup-db.sh` en `/usr/local/bin/backup-db.sh`, definir `OCI_NAMESPACE` en `/etc/default/socialempires-backup` y programar `0 3 * * *` en cron.
8. **CI/CD en GitHub Actions:**
   Configurar los secrets `OCI_HOST`, `OCI_USER` y `OCI_SSH_KEY` para activar `.github/workflows/deploy-oci.yml`.

## Checklist de verificación
```bash
dig +short socialempires.duckdns.org
curl -I https://socialempires.duckdns.org/html5/
curl -s https://socialempires.duckdns.org/api/health
sudo systemctl status socialempires-api nginx postgresql redis-server --no-pager
sudo ufw status verbose
```
