# Rendimiento de Social Empires

## Ruffle en el navegador

`templates/ruffle.html` elige WebGPU si el navegador lo anuncia en un contexto
seguro, y WebGL en los demás casos. Se puede comparar el inicio con
`/play.html?renderer=webgl` y `/play.html?renderer=webgpu`. La preferencia decide
el orden entre los backends y este comando de consola identifica cuál arrancó.

```js
document.querySelector('#ruffle ruffle-player')?.dataset.renderer
```

El parche reproducible de `tools/patch_ruffle_gpu.py` aplica `requireGpuRenderer`
y `maxDevicePixelRatio` al runtime 0.8.0 incluido. El navegador muestra un
mensaje si no consigue iniciar un backend GPU. La resolución interna se limita
a una densidad de píxeles de 2. Ruffle 0.8.0 carece de un límite de memoria
configurable desde la página. El modo `letterbox: 'fullscreen'`, con
`scale: 'showAll'`, conserva el encuadre en pantalla completa.

La página solicita Ruffle solo al entrar a jugar. El SWF solicita sus recursos
a medida que los necesita. El servidor entrega esas imágenes y SWF desde las
rutas con revisión del build. Chrome y Edge muestran los tiempos de cuadros en
**DevTools → Performance**. Compara diez segundos en la misma aldea, con el
mismo zoom, backend y tamaño de ventana. Para sostener 30 FPS, cada cuadro
tiene cerca de 33 ms. Cruza los picos de tiempo de cuadro con las descargas del
panel **Network** y el tiempo de las tareas WASM.

## Render

Para un servicio Python existente, revisa **Settings → Build & Deploy**. El
Blueprint `render.yaml` ya contiene estos valores para un servicio nuevo.

```text
Build Command: pip install -r requirements.txt && python tools/prepare_web_assets.py
Start Command: sh render-start.sh
Health Check Path: /healthz
```

Después de desplegar, comprueba el endpoint que usará el monitor externo.

```bash
curl -i --max-time 90 https://socialempires-wdxn.onrender.com/livez
```

Debe responder `204` y `Cache-Control: no-store`. `/livez` mide si Gunicorn
puede responder. `/healthz` también ejecuta `SELECT 1` en la base de datos.

El Worker de `monitoring/render-keepalive/` hace un GET a `/livez` cada diez
minutos. Publícalo desde la raíz del repositorio con tu cuenta de Cloudflare.

```bash
npx wrangler login
npx wrangler deploy --config monitoring/render-keepalive/wrangler.toml
```

El servicio Free de Render entra en reposo tras 15 minutos sin tráfico. El
Worker puede evitar ese reposo por inactividad mientras se ejecuta de forma
regular. Render todavía puede reiniciar el servicio y las instancias Free
comparten su cuota de horas en el workspace. Consulta las [condiciones de Render](https://render.com/docs/free).

## Azure App Service Linux

Ejecuta estos comandos en Azure Cloud Shell en modo Bash, con la suscripción
del juego seleccionada.

```bash
APP=socialempires-2073
RG=$(az webapp list --query "[?name=='$APP'].resourceGroup | [0]" -o tsv)
test -n "$RG" && az webapp config set -g "$RG" -n "$APP" --always-on true --output none
az webapp config show -g "$RG" -n "$APP" --query alwaysOn -o tsv
az webapp config show -g "$RG" -n "$APP" --query linuxFxVersion -o tsv
```

`alwaysOn` debe devolver `true`. Always On está disponible en Basic y
superiores. Azure solicita `/` cada cinco minutos. `web_delivery.py` aplica
compresión y caché. Si `linuxFxVersion` empieza por `PYTHON|`, el workflow
`.github/workflows/main_socialempires-2073.yml` prepara los recursos y los
incluye en el artefacto. Si empieza por `DOCKER|`, `Dockerfile` los prepara al
construir la imagen. Consulta la [configuración de App Service](https://learn.microsoft.com/azure/app-service/configure-common).

### Comprobar compresión y caché

Tras preparar recursos y arrancar el servidor local, usa las revisiones
generadas por el build. Los nombres en el manifiesto coinciden con las rutas
que el juego pide en producción al desplegar el mismo código y los mismos
recursos.

```bash
python tools/prepare_web_assets.py
BASE=http://127.0.0.1:8000
RUFFLE_REV=$(python -c "import json; print(json.load(open('build/web-assets.json'))['ruffle'])")
GAME_REV=$(python -c "import json; print(json.load(open('build/web-assets.json'))['game'])")
RUFFLE_PATH="/static/vendor/ruffle/0.8.0/build/$RUFFLE_REV"
GAME_PATH="/default01.static.socialpointgames.com/static/socialempires/build/$GAME_REV"
curl -fsSI -H 'Accept-Encoding: br, gzip' "$BASE$RUFFLE_PATH/ruffle.js"
curl -fsSI -H 'Accept-Encoding: gzip' "$BASE$RUFFLE_PATH/ruffle_web_bg.QDRSAAAZ.wasm"
curl -fsSI "$BASE$GAME_PATH/flash/SELoaderSettings.swf"
curl -fsSI "$BASE$GAME_PATH/images_new/b_13.png"
```

Arranca o reinicia Gunicorn después de generar el manifiesto si ya estaba en
marcha. Las cuatro rutas con versión sirven `Cache-Control: public,
max-age=31536000, immutable`. JS, WASM y CSS admiten Brotli y gzip según
`Accept-Encoding`. SWF y PNG se entregan en su formato original. Las respuestas
de partidas y sesiones conservan `Cache-Control: no-store`.

### Application Insights opcional

Para `PYTHON|`, puedes activar la instrumentación de Flask del App Service en
**Application Insights → Turn on Application Insights**. El agente integrado
incluye trazas de Flask, con soporte preinstalado para psycopg2. Para capturar
psycopg 3 con la configuración que sigue, usa la imagen `DOCKER|`. Consulta la
[instrumentación de App Service](https://learn.microsoft.com/azure/app-service/monitor-app-service).

Construye con el argumento `WITH_AZURE_TELEMETRY=1`. En el flujo de despliegue
de `AZURE.md` sustituye el paso de compilación por este comando y publica la
imagen nueva usando la etiqueta del commit.

```bash
ACR=NOMBRE_ACR
COMMIT=$(git rev-parse --short HEAD)
az acr build --registry "$ACR" --image "socialempires:$COMMIT" \
  --build-arg WITH_AZURE_TELEMETRY=1 .
```

Cuando esa imagen esté activa, usa el nombre de tu recurso de Application
Insights. Si el recurso está en otro grupo, cambia `AI_RG`.

```bash
AI_RG="$RG"
AI=NOMBRE_DE_APPLICATION_INSIGHTS
AI_CONNECTION=$(az monitor app-insights component show -g "$AI_RG" -a "$AI" \
  --query connectionString -o tsv)
test -n "$AI_CONNECTION" && az webapp config appsettings set -g "$RG" -n "$APP" \
  --settings "APPLICATIONINSIGHTS_CONNECTION_STRING=$AI_CONNECTION" \
  "OTEL_SERVICE_NAME=$APP" --output none
unset AI_CONNECTION
```

Con esa variable, `render-start.sh` selecciona `azure_wsgi.py`. El SDK registra
la duración de las solicitudes Flask y la de las consultas de psycopg 3. El
muestreo predeterminado es del 10 %. El SDK de Microsoft se instala solo en las
imágenes que solicitan esa opción. Consulta la [guía de OpenTelemetry de Azure](https://learn.microsoft.com/azure/azure-monitor/app/opentelemetry-enable?tabs=python).

## Prueba HTTP

Ejecuta desde la raíz del repositorio contra una instancia local o de pruebas.
Usa una base de datos desechable para la instancia si quieres añadir cuentas de
prueba. Sube los límites gradualmente para medir la saturación.

```bash
python tools/benchmark_http.py http://127.0.0.1:8000/livez --requests 60 --concurrency 4 --rate 10
python tools/benchmark_http.py http://127.0.0.1:8000/healthz --requests 60 --concurrency 4 --rate 10
```

`/api/game-state` requiere la cabecera `Cookie` de una sesión de jugador del
mismo host. Pásala mediante una variable de entorno y bórrala al terminar.

```bash
read -rsp 'Cookie de sesión de un jugador de pruebas: ' GAME_BENCH_COOKIE; echo
export GAME_BENCH_COOKIE
python tools/benchmark_http.py http://127.0.0.1:8000/api/game-state \
  --cookie-env GAME_BENCH_COOKIE --requests 30 --concurrency 2 --rate 5
unset GAME_BENCH_COOKIE
```

Para observar una petición fría en Render, pausa el monitor y espera al menos
15 minutos sin tráfico. Ejecuta una sola comparación, con una muestra inicial
separada y dos muestras posteriores.

```bash
python tools/benchmark_http.py https://socialempires-wdxn.onrender.com/healthz \
  --first-request --warmup 0 --requests 2 --concurrency 1 --rate 1 --timeout 90
```

El script reporta p50, p95 y p99, solicitudes exitosas por segundo, estados HTTP,
errores de transporte, codificación y tamaño de respuesta. El tiempo hasta las
cabeceras aproxima el TTFB e incluye DNS, TCP y TLS de cada conexión nueva. La
diferencia con el tiempo total aproxima la descarga del cuerpo. Usa más
muestras en pruebas para comparar p95 o p99 con sentido.

## Métricas para ubicar la demora

| Qué revisar | Azure Monitor → Metrics | Render → Metrics |
| --- | --- | --- |
| CPU y cola | Plan App Service: `CpuPercentage`, `HttpQueueLength`. App: `CpuTime`, `RequestsInApplicationQueue`. | Application Metrics → CPU, comparada con el límite de la instancia. |
| Memoria | Plan: `MemoryPercentage`. App: `MemoryWorkingSet`, `PrivateBytes`. Cruza con reinicios en Log stream. | Application Metrics → Memory. Cruza los picos con Events y Logs. |
| HTTP y transferencia | App: `HttpResponseTime`, `Requests`, `Http5xx`, `BytesSent` y `BytesReceived`. Application Insights: duración p95/p99 y errores por ruta. | Network Metrics → HTTP request volume, response latency y Outbound Bandwidth. Algunos filtros dependen del plan del workspace. |
| PostgreSQL | Application Insights → Dependencies, p95 de PostgreSQL y fallos. Contrasta con `/healthz` y `/livez`. | Mide `/healthz` frente a `/livez` y revisa las métricas de PostgreSQL en su proveedor. |

Usa intervalos de un minuto en Azure y separa por instancia cuando haya varias.
CPU y cola altas al mismo tiempo apuntan a saturación de CPU. Memoria al
límite junto con reinicios apunta a presión de memoria. Un `/livez` rápido y
un `/healthz` lento apuntan a la conexión o la consulta a PostgreSQL. Un p95
interno bajo con TTFB externo alto señala que conviene revisar conexión, proxy o
arranque antes de escalar Gunicorn. Los bytes indican volumen, y el tiempo de
descarga permite distinguir el efecto de una respuesta grande.

En **Log Analytics Workspace → Logs**, ejecuta un bloque cada vez.

```kusto
AppRequests
| where TimeGenerated > ago(1h) and AppRoleName == "socialempires-2073"
| summarize Solicitudes=sum(ItemCount), Errores5xx=sumif(ItemCount, toint(ResultCode) >= 500),
    percentilesw(DurationMs, ItemCount, 50, 95, 99) by Name, bin(TimeGenerated, 5m)
| order by TimeGenerated desc
```

```kusto
AppDependencies
| where TimeGenerated > ago(1h) and AppRoleName == "socialempires-2073"
| summarize Llamadas=sum(ItemCount), Fallos=sumif(ItemCount, Success == false),
    percentilesw(DurationMs, ItemCount, 50, 95, 99) by DependencyType, Target, bin(TimeGenerated, 5m)
| order by TimeGenerated desc
```

Consulta los catálogos de métricas de la [aplicación Azure](https://learn.microsoft.com/azure/azure-monitor/reference/supported-metrics/microsoft-web-sites-metrics),
del [plan Azure](https://learn.microsoft.com/azure/azure-monitor/reference/supported-metrics/microsoft-web-serverfarms-metrics)
y de [Render](https://render.com/docs/service-metrics).
