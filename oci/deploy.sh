#!/usr/bin/env bash
# Actualiza Social Empires en el servidor de Oracle Cloud.
#
#   bash oci/deploy.sh [rama]        despliega la rama (por defecto, la actual)
#   bash oci/deploy.sh --rollback    vuelve a la versión anterior al último despliegue
#
# Antes de tocar nada guarda una copia de la base de datos, del .env y de los
# cambios locales sin publicar. Si la comprobación final falla, vuelve atrás solo.
# Variables: APP_DIR, SERVICE, PORT, BACKUP_DIR.
set -Eeuo pipefail

main() {
APP_DIR="${APP_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
BACKUP_DIR="${BACKUP_DIR:-$HOME/socialempires-backups}"
cd "$APP_DIR"
say() { printf '\n==> %s\n' "$*"; }
die() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

[[ $EUID -ne 0 ]] || die "Ejecútalo como el usuario ubuntu, sin sudo; lo pedirá cuando haga falta."
[[ -d .git ]] || die "$APP_DIR no es un repositorio git."

# Servicio que ya sirve esta carpeta, si existe.
if [[ -z "${SERVICE:-}" ]]; then
    SERVICE=$(grep -lsE "^(WorkingDirectory|ExecStart)=.*$APP_DIR(/|\$| )" /etc/systemd/system/*.service 2>/dev/null \
        | xargs -r grep -LsE 'uvicorn|backup|duckdns' | head -1 | xargs -r basename || true)
fi

# El puerto es el que abre ese servicio: otro programa puede estar usando el 5050.
if [[ -z "${PORT:-}" && -n "$SERVICE" ]]; then
    group=$(systemctl show -p ControlGroup --value "$SERVICE")
    pids=$(cat "/sys/fs/cgroup$group/cgroup.procs" 2>/dev/null | paste -sd'|' || true)
    [[ -n "$group" && -n "$pids" ]] || die "$SERVICE no está en marcha; arráncalo o indica el puerto con PORT=…"
    PORT=$(sudo ss -ltnpH | grep -E "pid=($pids)," | awk '{print $4}' | sed 's/.*://' | sort -un | head -1 || true)
    [[ -n "$PORT" ]] || die "$SERVICE no abre ningún puerto TCP; indica cuál responde al juego con PORT=…"
    say "$SERVICE atiende el puerto $PORT"
fi
PORT="${PORT:-5050}"

restart() {
    if [[ -n "$SERVICE" ]]; then
        sudo systemctl daemon-reload
        sudo systemctl restart "$SERVICE"
    fi
}
healthy() {
    for _ in $(seq 30); do
        curl -fs -o /dev/null --max-time 5 "http://127.0.0.1:$PORT/api/html5/session" && break
        sleep 1
    done
    bash oci/check.sh "http://127.0.0.1:$PORT"
}

if [[ "${1:-}" == --rollback ]]; then
    [[ -f "$BACKUP_DIR/previous" ]] || die "No hay un despliegue anterior registrado."
    previous=$(<"$BACKUP_DIR/previous")
    say "Volviendo a $previous"
    git switch --detach "$previous"
    [[ -n "$SERVICE" ]] || die "No encuentro el servicio; reinicia Gunicorn a mano."
    restart
    say "Hecho. La base de datos no se ha tocado; las copias están en $BACKUP_DIR"
    exit 0
fi

BRANCH="${1:-$(git branch --show-current)}"
[[ -n "$BRANCH" ]] || die "Indica la rama: bash oci/deploy.sh <rama>"
stamp=$(date +%Y%m%d-%H%M%S)
copy="$BACKUP_DIR/$stamp"
umask 077
mkdir -p "$copy"

if [[ -z "$SERVICE" ]] && ss -ltnH "sport = :$PORT" | grep -q .; then
    die "El puerto $PORT está ocupado por un proceso que no es un servicio de $APP_DIR.
Averigua cuál es con:  sudo ss -ltnp 'sport = :$PORT'
Si es Gunicorn lanzado a mano, páralo y repite; si es otro servicio, usa SERVICE=nombre.service."
fi

if [[ -z "$SERVICE" ]] && pgrep -f 'gunicorn.*server:app' >/dev/null; then
    die "El juego ya se ejecuta, pero no como servicio de $APP_DIR (¿Docker?). No toco nada.
Mira cómo con:  bash oci/diagnose.sh   y sigue el apartado Docker de oci/README.md"
fi
if [[ -z "$SERVICE" && -e /etc/systemd/system/socialempires.service ]]; then
    die "Ya existe socialempires.service para otra carpeta; revísalo o usa SERVICE=nombre.service."
fi

say "Copia de seguridad en $copy"
[[ ! -f .env ]] || cp -p .env "$copy/"
python3 - "$copy" <<'PY'
import pathlib, sqlite3, sys
target = pathlib.Path(sys.argv[1])
for path in pathlib.Path('saves').glob('*.sqlite3'):
    with sqlite3.connect(f'file:{path}?mode=ro', uri=True) as source, sqlite3.connect(target / path.name) as copy:
        source.backup(copy)
    print('  base de datos:', path)
PY
[[ ! -d saves ]] || tar --exclude='*.sqlite3*' -czf "$copy/saves.tar.gz" saves
previous=$(git rev-parse HEAD)
if [[ -n "$(git status --porcelain)" ]]; then
    git diff --binary HEAD > "$copy/cambios-locales.patch"
    git ls-files --others --exclude-standard -z | tar --null -T - -czf "$copy/archivos-sin-publicar.tar.gz"
    git stash push --include-untracked -m "antes de desplegar $stamp"
    echo "  cambios locales guardados en $copy y en 'git stash list'"
fi

say "Descargando $BRANCH"
if ! git fetch origin "+refs/heads/$BRANCH:refs/remotes/origin/$BRANCH"; then
    die "No se pudo descargar. Tus cambios locales siguen en 'git stash'."
fi
git merge-base --is-ancestor HEAD "origin/$BRANCH" || git branch "respaldo-$stamp"
echo "$previous" > "$BACKUP_DIR/previous"
git switch -C "$BRANCH" "origin/$BRANCH"

undo() {
    trap - ERR
    echo; echo "ERROR: el despliegue falló; vuelvo a $previous" >&2
    git switch --detach "$previous"
    restart || true
    [[ -z "$SERVICE" ]] || sudo journalctl -u "$SERVICE" -n 40 --no-pager || true
    exit 1
}
trap undo ERR

say "Dependencias"
python=.venv/bin/python
if [[ -n "$SERVICE" ]]; then   # el mismo entorno que ya usa el servicio
    used=$(systemctl cat "$SERVICE" | sed -nE 's/^ExecStart=[-@:+!]*([^ ]+)\/(gunicorn|python3?)( .*)?$/\1/p' | tail -1)
    [[ -z "$used" || ! -x "$used/python" ]] || python="$used/python"
fi
if [[ ! -x "$python" ]]; then
    python3 -m venv .venv || { sudo apt-get update && sudo apt-get install -y python3-venv && python3 -m venv .venv; }
    python=.venv/bin/python
fi
"$python" -m pip install -q -r requirements.txt
"$python" tools/prepare_web_assets.py

if [[ -z "$SERVICE" ]]; then
    say "Instalando el servicio socialempires.service"
    SERVICE=socialempires.service
    sed -e "s#/home/ubuntu/socialempires#$APP_DIR#g" -e "s/^\(User\|Group\)=ubuntu/\1=$(id -un)/" -e "s/:5050/:$PORT/" \
        oci/socialempires.service | sudo tee "/etc/systemd/system/$SERVICE" >/dev/null
    sudo systemctl enable "$SERVICE"
fi

say "Reiniciando $SERVICE"
restart
healthy || undo
# Las partes nuevas también deben responder, no solo la portada.
[[ ! -f html5_menu.py ]] || curl -fsS -o /dev/null --max-time 15 "http://127.0.0.1:$PORT/api/html5/site" || undo
trap - ERR
say "Desplegado $(git log -1 --format='%h %s')"
echo "Comprueba ahora la web pública:  bash oci/check.sh https://socialempires.duckdns.org"
echo "Para deshacer:                   bash oci/deploy.sh --rollback"
exit 0
}
# Dentro de una función: git puede cambiar este archivo mientras se ejecuta.
main "$@"
