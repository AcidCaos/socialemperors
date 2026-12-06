# Render + Neon

## Despliegue

1. En Render configura `DATABASE_URL` con la conexión **pooled** de Neon y sus
   parámetros SSL. Conserva una `SECRET_KEY` aleatoria y estable.
2. Build: `pip install -r requirements.txt && python tools/prepare_web_assets.py`. Start: `sh render-start.sh`.
3. Despliega el último commit. `init_storage.py` crea/migra las tablas de cuentas,
   partidas y diagnósticos sin borrar cuentas ni partidas existentes.
4. Abre `/register`, crea una cuenta y comprueba que puedes volver a entrar.

El registro requiere usuario, correo y contraseña. El correo se valida, normaliza
y tiene un índice único; se puede iniciar sesión con correo o usuario. Las
cuentas anteriores conservan su acceso y pueden asociar un correo desde
**Mi cuenta** (`/account`), confirmando su contraseña actual. Esta versión no envía
correos de verificación ni de recuperación.

Los formularios utilizan CSRF. Las peticiones del juego verifican sesión,
propietario y origen. Los hashes de contraseña usan PBKDF2 y sal. Los límites de
intentos se guardan en la base y se comparten entre workers.

## Crear el administrador principal

En Render → Environment añade:

- `ADMIN_USERNAME`: `PedroNarvaez`.
- `ADMIN_PASSWORD`: una contraseña privada de 10–128 caracteres.

Despliega. El arranque crea la cuenta y su partida con modo de pruebas si no
existen. Si la cuenta ya existe, la contraseña debe coincidir: no se cambia ni
adjudica una cuenta sin esa comprobación. Tras crearla puedes quitar
`ADMIN_PASSWORD` y volver a desplegar; conserva `ADMIN_USERNAME` para reservar el
nombre. No guardes contraseñas o conexiones en GitHub.

## Panel de administración

En `/admin` se muestran estadísticas reales de cuentas, filtros, búsqueda por
usuario/correo y páginas de hasta 50 cuentas. Abre **Gestionar** en una fila para
habilitar pruebas o bloquear/desbloquear jugadores. El administrador principal
puede conceder o retirar administración a otras cuentas. Los delegados no pueden
asignar roles ni quitar al administrador principal.

En **Nivel y recursos**, un administrador puede subir todas las ciudades de una
cuenta al nivel máximo configurado, establecer cash, oro, piedra, madera o comida,
o fijar todos los recursos al máximo seguro de 2.000.000.000. Los campos vacíos
no cambian ese recurso. La cuenta debe recargar el juego para recibir los cambios.

**Guardado y sincronización** muestra el cash almacenado, la versión de guardado,
la fecha y el tamaño del último lote confirmado. **Copiar diagnóstico de mi
cuenta** copia esos datos y la versión del despliegue, sin contraseñas, cookies,
CSRF ni cadenas de conexión. Las fechas se muestran en la zona del navegador.

Las incidencias recientes muestran errores de guardado, avisos de comandos no
implementados y errores de sincronización reportados por el cliente. Se conservan
como máximo 30 incidencias por cuenta y no se almacenan argumentos completos de
comandos ni la descripción cruda del cliente. Las incidencias previas a esta
versión no se reconstruyen.

## Sincronización con el cliente Flash

Ruffle utiliza el canal `ExternalInterface` del SWF incluido en el proyecto.
`GameSyncController` observa confirmaciones reales de las peticiones del juego:

1. El botón de sincronización espera la confirmación del primer lote inicial.
2. Una compra de prueba confirmada solicita `forceReloadInfo`, el callback del
   juego original. Este callback vacía la cola de comandos del cliente y vuelve
   a cargar su partida desde el servidor, sin reiniciar la página.
3. La interfaz solo confirma la sincronización cuando recibe de nuevo los datos
   de la partida. En una batalla puede ser necesario volver al imperio.
4. Si falla un comando se revierte la transacción y se muestra el error. Puedes
   esperar el reintento de conexión o usar **Recuperar último guardado**: pide
   confirmación antes de recargar y descartar acciones no guardadas.

La opción original `forceSyncError` está desactivada. El reloj del cliente se
actualiza con las respuestas actuales del servidor. Las peticiones de ciudades
propias respetan el mapa solicitado y no se confunden con visitas a vecinos.

El saldo de pruebas es 1.000.000, suficiente para los precios del catálogo y con
margen para las operaciones del cliente. Se repone durante los comandos y al
guardar. No se usa un valor IEEE infinito. Habilitar pruebas no concede acceso al
panel; al deshabilitarlas se restaura el saldo anterior. Los objetos adquiridos
permanecen. **Omitir tutorial** es una opción explícita que cambia el progreso y
no se revierte al quitar las pruebas.

El callback se habilita para los SWF de confianza distribuidos con la aplicación;
no añadas subida/ejecución de SWF de terceros a este dominio. Las antiguas
funciones sociales o de pagos externos no envían publicaciones ni procesan pagos.

## Capacidad y límites del motor

Cada petición carga solo su partida. Los comandos se ejecutan en transacciones
con `SELECT ... FOR UPDATE` por jugador; los errores revierten el lote. Cada
worker tiene un pool de hasta cinco conexiones. Por defecto se usa un worker y
cuatro threads; ajusta `WEB_CONCURRENCY` y `GUNICORN_THREADS` según RAM/CPU y los
límites de Neon. Usa su endpoint pooled.

No hay un límite fijo de cuentas, pero almacenar miles de cuentas no garantiza
miles de jugadores simultáneos. Render gratuito se suspende por inactividad.
Hace falta medir tráfico y uso de CPU, RAM, conexiones y transferencia de SWF.

El motor de preservación contiene acciones originales incompletas: las acciones
no implementadas se notifican y registran, no se ocultan como un guardado completo.
No se garantiza compatibilidad completa con Ruffle, móviles táctiles, todas las
misiones o todas las funciones sociales. Los vecinos incluidos son NPC estáticos;
no se expone el estado privado de otras cuentas.

Los JSON antiguos no se borran ni se adjudican automáticamente a nuevas cuentas.
Conserva una copia y verifica al dueño antes de migrarlos. El proyecto tampoco
incluye recuperación de contraseña, correo verificado ni defensa competitiva
contra trampas del motor original.

## Desarrollo y pruebas

Sin `DATABASE_URL`, fuera de Render, se utiliza SQLite en `saves/accounts.sqlite3`
(o `LOCAL_DATABASE_PATH`). Ejecuta:

```sh
pip install -r requirements.txt
python init_storage.py
python server.py
```

Instala las dependencias de `requirements-dev.txt` y Node.js y ejecuta
`python -m pytest -q`. `TEST_DATABASE_URL` permite usar PostgreSQL. **Debe ser una
base exclusiva de pruebas**: la suite limpia sus tablas en cada caso.

Las pruebas cubren autenticación, correo, CSRF, propiedad, permisos, compras
reales del motor, rollback, diagnósticos, mapas propios y un conjunto de 2.001
cuentas. Ese conjunto comprueba acceso acotado a datos, no carga simultánea.
La integración en Chromium se comprueba con el SWF/Ruffle real: callback activo,
compra confirmada, nueva lectura de la partida sin navegación y panel adaptable.


## Ajustes y recuperación del tutorial

El botón **Ajustes** guarda preferencias por cuenta en PostgreSQL. Música,
efectos, volumen y calidad se aplican al cliente mediante un loader reproducible
(ver `client/README.md`). Pantalla completa usa el navegador. Clima, noche y nieve
son capas visuales; luces de edificios y sangre permanecen deshabilitadas porque
el cliente preservado no implementa esas opciones. Español traduce el tutorial
y textos principales; los textos restantes conservan el idioma original.

El tutorial guarda cada paso y lo recupera al volver a entrar. En la selección
del aldeano hay una ayuda que selecciona una unidad propia existente, también
si la población está llena, sin crear unidades. Los adornos del tutorial no
interceptan clics. La sincronización del cash utiliza el saldo confirmado por
el servidor y conserva la escena activa del tutorial o misión.


## Mantenimiento de cuentas

En **Administración → Usuarios → Gestionar** hay dos acciones con confirmación
del nombre de usuario. **Cambiar contraseña** guarda un hash nuevo y revoca las
sesiones anteriores. El administrador principal puede gestionar administradores;
los delegados solo pueden hacer estas operaciones sobre jugadores normales.
`ADMIN_PASSWORD` pasa a ser una credencial de aprovisionamiento: después de
cambiar la contraseña de un administrador existente no la sobrescribe al arrancar.

**Reiniciar partida** conserva la identidad, el correo, la contraseña y los permisos,
restablece el mapa y el tutorial inicial y apaga los efectos visuales. Conserva
hasta tres copias anteriores por usuario en `save_backups` (sin restauración desde
el panel en esta versión). Las pestañas antiguas no pueden escribir sobre la
partida reiniciada. Se conserva el modo de pruebas, si estaba habilitado.

Las compras `buy_cash` y `buy_stored_item_cash` guardan las unidades y el inventario.
Los paquetes repetidos por un fallo de red se deduplican por pestaña y número de
paquete. La sincronización del cash usa el puente nativo en todos los modos y
no vuelve a cargar el mapa. Las capas antiguas de lluvia/nieve se desactivan al
abrir la cuenta; se pueden volver a habilitar con una intensidad reducida o
apagar juntas con **Desactivar efectos visuales**.


## Entrega de recursos y rendimiento

Ruffle 0.8.0 se incluye en `static/vendor/ruffle/0.8.0`, con sus licencias y
hashes. No depende de un CDN para arrancar. El paso de compilación genera gzip
para JS/WASM antes del arranque; así el inicio en Render, Azure o Docker no
consume CPU comprimiendo estos archivos en cada reinicio. El navegador recibe
WASM comprimido cuando ofrece Brotli o gzip. Los archivos del reproductor y
los recursos del juego con revisión de contenido se almacenan en caché durante
un año. Las rutas antiguas y los recursos descargados bajo demanda conservan
ETag y un TTL menor. Consulta [la guía de rendimiento](PERFORMANCE.md) para
configurar el keep-alive y comprobar las cabeceras.

La configuración JSON traducida se codifica una vez por idioma y worker y se
transfiere comprimida cuando el navegador acepta gzip. Las respuestas con
partidas, sesiones y administración siguen sin caché compartida. Los recursos
faltantes usan un tiempo de espera de tres segundos, exclusión por ruta y una
caché negativa acotada para evitar descargar repetidamente el mismo archivo.
Los archivos descargados siguen publicándose mediante reemplazo atómico.

`tools/build_missing_fireball.py` reconstruye el efecto `p.miniFireball2` que no
estaba incluido, reutilizando la animación de fuego local con el nombre de clase
correcto. Evita cuatro fallos consecutivos al iniciar; es una sustitución visual.
La calidad predeterminada es Media; puede reducirse a Baja en Ajustes. Las
consultas de estado pasan a una por minuto y se suspenden en pestañas ocultas.
Ruffle conserva el avance del motor al cambiar de foco. El parche reproducible
`tools/patch_ruffle_worker.py` mantiene la URL Blob del worker hasta que carga y
la libera al terminar; evita el fallo de acceso observado en WebKit. El bundle
incluye aviso de modificación y los hashes original y modificado.
Esto reduce trabajo adicional, pero el motor Flash sigue ejecutándose en Ruffle:
no se garantiza el mismo FPS en todos los dispositivos ni la compatibilidad de
cada función del cliente original. Render gratuito también puede tardar en
arrancar tras suspenderse por inactividad.


## Mundo y exploraciones

El servicio de exploraciones devuelve entradas completas (nombre, nivel, raza,
mapa e identificador), en lugar de las filas incompletas del ejemplo original.
Incluye la cuenta actual y el oponente NPC local; no enumera partidas privadas
de otros usuarios ni implementa PvP entre cuentas registradas.

Se guardan equipos de misiones/torneo con validación de unidades disponibles.
Los asaltos al NPC registran inicio, resultado, recursos y bajas no recuperadas.
Los paquetes reenviados se deduplican antes de conceder recompensas. El NPC no
se modifica globalmente al atacarlo, por lo que permanece como rival de práctica.
En el cliente hay que confirmar el punto de entrada, cargar el mapa y pulsar
el botón de inicio de batalla; seleccionar tropas por sí solo no inicia el combate.

El botón **Ordenar ataque al ejército** aparece únicamente en un asalto al NPC.
Se habilita después de cerrar la preparación con Start Battle. Usa `IA_Attack`
del motor sobre unidades combatientes propias y centra el objetivo. No cambia
estadísticas, no crea tropas ni declara victorias. El estado detallado de unidades
solo se recorre si se solicita expresamente para diagnóstico.

El primer lote pendiente se envía cuando el mapa está listo, sin esperar al
intervalo periódico original. No se envía antes de inicializar el mapa. Esto
habilita la sincronización y los controles del navegador tras la confirmación
real del servidor, sin esperar al siguiente envío periódico.

Los NPC antiguos se migran al cargarlos en memoria y reciben una estrategia
defensiva válida (7–10). La ausencia de esa estrategia inicializaba la IA con
estado cero y un temporizador nulo, provocando un error cada frame que detenía
todo el asalto. La normalización no modifica los JSON originales del repositorio.
