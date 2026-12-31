# Cliente HTML5 sobre Flask

`/html5` y `/play.html` abren el mismo cliente: Canvas 2D y módulos ES nativos, sin Flash, sin Ruffle y sin paso de compilación. Usa las cuentas, la base de datos y el formato de partida que ya tenía el servidor.

> No confundir con la edición v2 (`client/` + `backend/`, FastAPI), que es independiente y no comparte partidas con esta.

## Diagnóstico

Servidor y cliente parcial original:

| Síntoma | Causa | Arreglo |
|---|---|---|
| 404 en `/assets/images_new/CESPED.jpg` y `/assets/buildingthumbs/arbol1.jpg` | No existía ninguna ruta `/assets/`; los archivos sí estaban en disco | Ruta `GET /assets/<ruta>` en `server.py` |
| Se pide iniciar sesión una y otra vez | `app.secret_key` se generaba al azar en cada proceso: al reiniciar, o con varios workers, la sesión dejaba de valer | Clave persistente (`SECRET_KEY` o `saves/.secret_key`) |
| `/html5` muestra otro login | En el servidor, Caddy manda `/html5*` a la edición v2 y `/api/*` a FastAPI, no a Flask | Rutas en `oci/Caddyfile.socialempires` |
| `canvas is not defined`, carga infinita | Cliente parcial que nunca se subió a GitHub | Cliente nuevo completo |
| `/play.html` dependía de Ruffle | Cargaba el SWF original | Ahora sirve el cliente HTML5; el antiguo queda en `/ruffle.html`, sin enlaces |

`CESPED.jpg` es solo una miniatura; el terreno real está en `terreno*.swf`.

Primera versión HTML5 completa, que este rediseño sustituye:

| Problema | Ahora |
|---|---|
| `main.js` de 1036 líneas con todo dentro | Escenas, motor, reglas, red e interfaz separados |
| Las reglas tocaban el DOM y no se podían probar solas | `engine/world.js`, `engine/camera.js` y `game/` se prueban en Node |
| `getImageData` en cada movimiento del ratón: lento en Safari y Firefox | Máscara de clics calculada una vez por atlas y consultada una vez por fotograma |
| La caché contaba atlas, no memoria: hasta 880 MB en un iPhone | Presupuesto en píxeles: unos 180 MB en móvil y 400 MB en escritorio |
| La tienda tapaba el mapa | Hoja lateral (inferior en móvil) con buscador |
| Sin aliados, tema, tutorial, partículas ni transiciones | Incluidos |
| Probado solo en Chromium | Chrome, Edge, Firefox, WebKit y Safari en cada push |

## Arquitectura

| Carpeta o archivo | Función |
|---|---|
| `static/js/main.js` | Arranque: crea el motor y conecta la barra de herramientas |
| `static/js/core/` | Escenas y transición (`app.js`), ajustes y tema, sonido, formato de cifras |
| `static/js/engine/` | Bucle y dibujo, cámara, ratón y táctil, partículas, recursos con caché, mundo y rutas |
| `static/js/game/` | Producción y precios (`economy.js`), movimiento y combate (`combat.js`) |
| `static/js/scenes/` | Acceso, imperio, visita y batalla. Cada una tiene `enter`, `ready` y `leave` |
| `static/js/ui/` | Barra superior, ficha, tienda, aliados, ajustes, tutorial, diálogos e iconos |
| `static/js/net/api.js` | Cola de órdenes con reintentos seguros |
| `templates/html5.html`, `static/css/html5.css` | Página y estilos, con los colores en variables |
| `html5_api.py` | Rutas: página, sesión, registro, catálogo, partida, órdenes y batallas |
| `html5_game.py`, `html5_names.py` | Reglas que valida el servidor y nombres en español |
| `assets/html5/sprites/` | 1591 atlas WebP generados desde los SWF originales con `tools/build_html5_sprites.py` |
| `assets/html5/fonts/` | Inter y Bricolage Grotesque (licencia OFL), servidas desde aquí |

El motor no conoce las reglas: cada escena le pasa sus manejadores con `engine.bind({tap, update, overlay…})` y desaparecen al salir. Así no se acumulan al ir y volver.

El tema, las partículas y el tutorial visto se guardan en el navegador. La música, los efectos y el volumen, en la cuenta.

Los aliados usan el servicio que ya existía, `POST /api/social`. El cliente lo consulta cada minuto con la pestaña visible; no necesita WebSocket.

Todas las órdenes van a `POST /api/html5/command` con `{cmd, args, request}` y la cabecera `X-CSRF-Token`. `request` evita que un reintento de red cobre dos veces.

El combate se simula en el navegador. El servidor comprueba qué enemigos había, qué tropas salieron y el tiempo mínimo transcurrido, pero no repite la batalla: alguien que modifique el cliente podría declarar una victoria falsa y cobrar esa recompensa.

## Pruebas

Sin navegador: mapa, rutas, cámara, economía, combate y partículas.

```bash
node --test tests/js/*.test.mjs
```

Reglas, API, cuentas y recursos:

```bash
python -m pytest -q tests/test_html5.py
```

En un navegador, contra un servidor de pruebas (crea cuentas nuevas, no usar en producción):

```bash
node tests/e2e/html5.js http://127.0.0.1:5050 --browser chrome --shots /tmp/capturas
```

`--browser` admite `chromium`, `chrome`, `msedge`, `firefox` y `webkit`. `--only` elige recorridos: `partida`, `batalla`, `vecinos`, `aliados`, `ajustes`, `memoria`, `movil` y `fluidez`. Falla con cualquier error de consola, respuesta 4xx/5xx o petición de Ruffle o SWF. El servidor admite 20 registros por IP cada 15 minutos: para repetir muchas veces, usa una base de datos nueva.

`fluidez` mide los FPS moviendo el mapa y exige 55. En la batalla las tropas se refuerzan dentro del navegador, porque se prueba el flujo y no el equilibrio.

Safari de verdad, en un Mac:

```bash
sudo safaridriver --enable && pip install selenium && python tests/e2e/safari.py http://127.0.0.1:5050
```

`.github/workflows/html5.yml` ejecuta todo en cada push. Sus máquinas no tienen tarjeta gráfica, así que allí el mínimo es de 20 FPS y solo detecta bloqueos.

## Menú

El botón «Menú» reúne sonido, juego, cuenta, ayuda y comunidad (`static/js/ui/settings.js`; servicios en `html5_menu.py`).

- **Clima, ciclo, luces, nieve, sangre, tamaño, calidad, tema e idioma** se guardan en cada dispositivo; el sonido, en la cuenta. El cielo (`engine/sky.js`) sale de la hora: un día dura 16 minutos. La nieve se activa sola del 1 de diciembre al 6 de enero, salvo que el jugador elija.
- **En línea:** jugadores con el juego visible en los últimos 150 segundos.
- **Mis compras:** gasto de cash desde que existe esta versión.
- **Comunidad y reportes:** se gestionan en `/admin`. Las redes sin enlace no se muestran.
- **Recuperar contraseña:** `python3 tools/configurar_correo.py` en el servidor pide los datos SMTP, prueba el envío y los guarda en `saves/correo.json`.
- **Inglés:** `core/english.js`. Las pruebas fallan si queda un texto sin traducir.

## Personajes en alta definición

`assets/html5/hd` contiene una segunda versión, más nítida, de 580 personajes (reposo y marcha). El cliente la carga después de la normal, solo si el zoom la aprovecha y dentro de un límite de memoria (240 MB en escritorio, 56 MB en pantallas táctiles). La genera `tools/build_html5_hd.py`.

## Nada desaparece sin querer

- Las tropas que caen en el propio imperio se levantan a los doce segundos; solo se pierden en las batallas.
- «Almacén» pide confirmación. Lo guardado, y las tropas del almacén del cliente antiguo, se colocan desde Construir → Almacén.
- Los elementos que el catálogo no reconoce se apartan en `unknownItems` y no se borran.
- `bash oci/cuentas.sh` compara todas las cuentas con la copia previa al primer despliegue; con `--recuperar` devuelve lo que falte al almacén.

## Despliegue en Oracle Cloud

La guía está en [`oci/README.md`](../oci/README.md).
