#!/usr/bin/env bash
# Revisa todas las cuentas contra la copia previa al primer despliegue.
#
#   bash oci/cuentas.sh                               solo mira
#   bash oci/cuentas.sh --recuperar [--cuenta NOMBRE] devuelve lo que falta al almacén
#
# Usa el mismo Python y la misma base de datos que el servicio en marcha.
set -Eeuo pipefail
APP_DIR="${APP_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
cd "$APP_DIR"
SERVICE="${SERVICE:-$(grep -lsE "^(WorkingDirectory|ExecStart)=.*$APP_DIR(/|\$| )" /etc/systemd/system/*.service 2>/dev/null \
    | xargs -r grep -LsE 'uvicorn|backup|duckdns' | head -1 | xargs -r basename || true)}"
pid=$([[ -z "$SERVICE" ]] || systemctl show -p MainPID --value "$SERVICE")
[[ "${pid:-0}" != 0 ]] || { echo "No encuentro en marcha el servicio de $APP_DIR; indica SERVICE=nombre.service" >&2; exit 1; }
python=$(sudo cat "/proc/$pid/cmdline" | tr '\0' '\n' | head -1)
[[ -x "$python" ]] || python=.venv/bin/python
unset DATABASE_URL LOCAL_DATABASE_PATH
while IFS= read -r -d '' entry; do
    case "$entry" in DATABASE_URL=*|LOCAL_DATABASE_PATH=*) export "${entry?}" ;; esac
done < <(sudo cat "/proc/$pid/environ")
exec "$python" tools/revisar_cuentas.py "$@"
