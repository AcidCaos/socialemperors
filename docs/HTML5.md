# Cliente HTML5 sobre Flask

`/html5` y `/play.html` abren el mismo cliente: Canvas 2D y módulos ES nativos, sin Flash, sin Ruffle y sin paso de compilación. Usa las cuentas, la base de datos y el formato de partida que ya tenía el servidor.

> No confundir con la edición v2 (`client/` + `backend/`, FastAPI), que es independiente y no comparte partidas con esta.

## Diagnóstico inicial

| Síntoma | Causa | Arreglo |
|---|---|---|
| 404 en `/assets/images_new/CESPED.jpg` y `/assets/buildingthumbs/arbol1.jpg` | No existía ninguna ruta `/assets/`; los archivos sí estaban en disco | Ruta `GET /assets/<ruta>` en `server.py` |
| Se pide iniciar sesión una y otra vez | `app.secret_key` se generaba al azar en cada proceso: al reiniciar, o con varios workers, la sesión dejaba de valer | Clave persistente (`SECRET_KEY` o `saves/.secret_key`) |
| `/html5` muestra otro login | En el servidor, Caddy manda `/html5*` a la edición v2 y `/api/*` a FastAPI, no a Flask | Rutas en `oci/Caddyfile.socialempires` |
| `canvas is not defined`, carga infinita | Cliente parcial que nunca se subió a GitHub | Cliente nuevo completo |
| `/play.html` dependía de Ruffle | Cargaba el SWF original | Ahora sirve el cliente HTML5; el antiguo queda en `/ruffle.html`, sin enlaces |

`CESPED.jpg` es solo una miniatura; el terreno real está en `terreno*.swf`.

## Piezas

| Archivo | Función |
|---|---|
| `html5_api.py` | Rutas: página, sesión, registro, catálogo, partida, órdenes y batallas |
| `html5_game.py` | Reglas. El servidor valida costes, tiempos, casillas, población y recompensas |
| `html5_names.py` | Nombres en español |
| `static/js/engine.js` | Mapa isométrico, cámara, ratón y táctil |
| `static/js/combat.js` | Movimiento, trabajo y combate |
| `static/js/{main,shop,economy,ui,api,animator}.js` | Flujo, tienda, producción, diálogos, red y sprites |
| `assets/html5/sprites/` | 1591 atlas WebP generados desde los SWF originales |
| `tools/build_html5_sprites.py` | Los genera (necesita las formas exportadas con FFDec) |

Todas las órdenes van a `POST /api/html5/command` con `{cmd, args, request}` y la cabecera `X-CSRF-Token`. `request` evita que un reintento de red cobre dos veces.

El combate se simula en el navegador. El servidor comprueba qué enemigos había, qué tropas salieron y el tiempo mínimo transcurrido, pero no repite la batalla: alguien que modifique el cliente podría declarar una victoria falsa y cobrar esa recompensa.

## Pruebas

Reglas, API, cuentas y recursos:

```bash
python -m pytest -q tests/test_html5.py
```

Chromium real contra un servidor de pruebas (crea cuentas nuevas, no usar en producción):

```bash
node tests/e2e/html5.js http://127.0.0.1:5050 /tmp/capturas
```

Recorre registro, construcción, entrenamiento, tala, granja, objetivos, recarga, cierre de sesión, batalla, patrullas, visita a un vecino, todas las pestañas de la tienda y un móvil táctil. Falla si hay cualquier error de consola, respuesta 4xx/5xx o petición de Ruffle o SWF. En la batalla refuerza las tropas dentro del navegador, porque prueba el flujo y no el equilibrio.

## Despliegue en Oracle Cloud

La guía está en [`oci/README.md`](../oci/README.md).
