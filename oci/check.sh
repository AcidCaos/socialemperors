#!/usr/bin/env bash
# Comprueba que el servidor entrega el cliente HTML5. Solo lee: no crea cuentas.
#   oci/check.sh [URL]      (por defecto http://127.0.0.1:5050)
set -uo pipefail
base="${1:-http://127.0.0.1:5050}"
failed=0
check() {   # ruta, código esperado, tipo esperado
    local got
    got=$(curl -s -o /dev/null --max-time 20 -w '%{http_code} %{content_type}' "$base$1")
    if [[ "$got" =~ ^$2\ $3 ]]; then echo "  ok    $1"; else echo "  FALLO $1 -> $got (se esperaba $2 $3)"; failed=1; fi
}
check /html5 200 text/html
check /play.html 302 text/html   # en la v2 antigua respondía 200
check /api/html5/session 200 application/json
check /api/html5/catalog 200 application/json
check /assets/images_new/CESPED.jpg 200 image/jpeg
check /assets/buildingthumbs/arbol1.jpg 200 image/jpeg
check /assets/html5/sprites/terreno.webp 200 image/webp
check /static/css/html5.css 200 text/css
check /assets/html5/fonts/inter-latin-wght-normal.woff2 200 font/woff2
check /assets/html5/ui/cover.webp 200 image/webp
page=$(curl -s --max-time 20 "$base/html5")
script=$(grep -o '/html5-client/[^"]*main.js' <<<"$page" | head -1)
if [[ -n "$script" ]]; then
    check "$script" 200 "(text|application)/javascript"
    check "${script%main.js}scenes/home.js" 200 "(text|application)/javascript"
else echo "  FALLO /html5 no es el cliente nuevo"; failed=1
fi
if grep -qi 'ruffle' <<<"$page"; then echo "  FALLO /html5 menciona Ruffle"; failed=1; fi
exit $failed
