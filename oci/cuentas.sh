#!/usr/bin/env bash
# Revisa todas las cuentas contra la copia previa al primer despliegue.
#
#   bash oci/cuentas.sh                               solo mira
#   bash oci/cuentas.sh --recuperar [--cuenta NOMBRE] devuelve lo que falta al almacén
#
# Usa el mismo Python y la misma base de datos que el servicio en marcha.
set -Eeuo pipefail
APP_DIR="${APP_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
PORT="${PORT:-5050}"
cd "$APP_DIR"
pid=$(sudo ss -ltnpH "sport = :$PORT" | grep -oE 'pid=[0-9]+' | head -1 | cut -d= -f2 || true)
[[ -n "$pid" ]] || { echo "No hay ningún servidor escuchando en el puerto $PORT; prueba con PORT=…" >&2; exit 1; }
folder=$(sudo readlink "/proc/$pid/cwd")
[[ "$folder" == "$(readlink -f "$APP_DIR")" ]] || { echo "El servidor del puerto $PORT se ejecuta en $folder, no en $APP_DIR. No toco nada." >&2; exit 1; }
python=$(sudo cat "/proc/$pid/cmdline" | tr '\0' '\n' | head -1)
[[ -x "$python" ]] || python=.venv/bin/python
unset DATABASE_URL LOCAL_DATABASE_PATH
while IFS= read -r -d '' entry; do
    case "$entry" in DATABASE_URL=*|LOCAL_DATABASE_PATH=*) export "${entry?}" ;; esac
done < <(sudo cat "/proc/$pid/environ")
exec "$python" tools/revisar_cuentas.py "$@"
