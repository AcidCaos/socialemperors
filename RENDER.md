# Render + Neon: cuentas y partidas persistentes

## Activar en el servicio existente

1. En Neon, copia la conexión PostgreSQL con **Connection pooling**, conservando
   sus parámetros SSL (`sslmode=require` y otros que Neon incluya).
2. En Render → Environment, configura `DATABASE_URL` con esa conexión. No la
   guardes en GitHub. Conserva `SECRET_KEY`: cambiarla cierra las sesiones.
3. Build: `pip install -r requirements.txt`. Start: `sh render-start.sh`.
4. Despliega el último commit. El arranque ejecuta `python init_storage.py` y crea
   `accounts`, `game_saves` y `auth_attempts` si aún no existen. No borra tablas.
5. Abre `/register`, crea una cuenta, juega, cierra sesión y vuelve a entrar.
   En Neon puedes comprobar, sin mostrar contraseñas:

   ```sql
   SELECT COUNT(*) FROM accounts;
   SELECT COUNT(*) FROM game_saves;
   ```

Cada cuenta utiliza un usuario único (3–32 letras, números o guiones bajos) y una
contraseña de 10–128 caracteres. Las contraseñas se guardan como hashes PBKDF2 con
sal, no como texto. Los formularios tienen CSRF; las peticiones del juego verifican
sesión, propietario de la partida y origen. Los límites de acceso/registro se
comparten mediante la base de datos y responden 429 por 15 minutos.

## Navegador

`/play.html` y `/ruffle.html` muestran Ruffle con ancho adaptable, relación de
aspecto conservada y botón de pantalla completa cuando el navegador lo permite.
El cliente SWF sigue siendo el original: esto no reescribe sus controles ni
asegura compatibilidad completa con dispositivos táctiles o con Ruffle.

## Capacidad y concurrencia

No hay un límite de cuentas fijado en el código. Las búsquedas usan claves e
índices; cada petición carga solo su partida. Los vecinos incluidos son los NPC
estáticos del proyecto; las cuentas registradas no se enumeran como vecinos.

Cada comando se ejecuta dentro de una transacción con `SELECT ... FOR UPDATE`
sobre la partida. Esto serializa cambios de un mismo jugador incluso entre
workers, sin mantener todas las partidas en memoria. Un comando fallido se
revierte. Cada worker usa un pool de hasta cinco conexiones; usa el endpoint
pooled de Neon.

Por defecto: un worker, cuatro threads. Puedes ajustar `WEB_CONCURRENCY` y
`GUNICORN_THREADS` según RAM/CPU y límites de conexiones. El plan gratuito de
Render se suspende por inactividad. Poder almacenar miles de cuentas no garantiza
miles de jugadores simultáneos: hace falta medir tráfico, comandos, CPU y
transferencia de SWF antes de dimensionar un plan de producción.

## Desarrollo y pruebas

Sin `DATABASE_URL`, solo fuera de Render, se utiliza SQLite en
`saves/accounts.sqlite3` (o `LOCAL_DATABASE_PATH`). Ejecuta:

```sh
pip install -r requirements.txt
python init_storage.py
python server.py
```

Para las pruebas instala `pytest` y Node.js y ejecuta `python -m pytest -q`.
`TEST_DATABASE_URL` permite repetir las pruebas con PostgreSQL. **Debe ser una
base exclusiva de pruebas**: la suite limpia sus tres tablas en cada caso.
Las pruebas cubren registro, duplicados, contraseñas, CSRF, aislamiento de cuentas,
rollback, límites de acceso, persistencia, comandos concurrentes y un conjunto
sembrado de 2.001 cuentas. Ese conjunto comprueba el acceso acotado a datos; no es
una prueba de carga con 2.001 jugadores simultáneos.

## Partidas anteriores y límites actuales

Los JSON antiguos no se eliminan, pero no se adjudican automáticamente a una
cuenta: el selector público anterior no probaba su propiedad. Si necesitas
recuperarlos, conserva una copia antes de reiniciar el servicio y migra cada
partida a su dueño después de verificarla. Las sesiones antiguas se cerrarán al
no encontrar una partida asociada en la base.

Este registro inicial no incluye recuperación de contraseña, correo verificado,
moderación avanzada ni defensa contra trampas del motor original. Conserva tu contraseña.
Las instrucciones de comandos del cliente siguen siendo las del proyecto de
preservación; no es una plataforma multijugador competitiva auditada.

## Administrador PedroNarvaez y cash de prueba

En Render → Environment añade:

- `ADMIN_USERNAME`: `PedroNarvaez`
- `ADMIN_PASSWORD`: una contraseña privada de 10–128 caracteres que elijas tú.

Guarda y despliega. El arranque crea la cuenta administradora y su partida si no
existen, con el modo de cash de prueba activo. Si el nombre ya pertenece a una
cuenta, la contraseña debe coincidir con la actual: el arranque se detiene si no
coincide, sin cambiarla ni adjudicarse esa cuenta. El registro público reserva
este nombre y no admite asignar roles mediante el formulario.

Inicia sesión con `PedroNarvaez` y esa contraseña. Entra en **Administración** o
`/admin`: puedes buscar usuarios, ver páginas de 50 cuentas y bloquear/desbloquear
jugadores. Una cuenta bloqueada pierde acceso en su siguiente petición. No se
permite bloquear administradores desde el panel.

El modo de prueba mantiene 1.000.000 de cash (un valor compatible con los
enteros del cliente Flash), reponiéndolo durante los comandos y al guardar. Funciona en administradores o jugadores a los que un administrador habilite
explícitamente las compras de prueba.
Al desactivarlo en el panel se restaura el saldo anterior a la prueba; recarga el
juego para actualizar la pantalla. No es un número IEEE infinito, que rompería
la serialización y algunos cálculos del juego.

Una vez creada la cuenta puedes quitar `ADMIN_PASSWORD` de las variables de
Render y volver a desplegar: la cuenta conserva su contraseña y sus permisos en
Neon. Conserva `ADMIN_USERNAME` para que el nombre siga reservado. No guardes
contraseñas ni conexiones de Neon en archivos del repositorio.


## Correo, permisos y compras de prueba

El registro público requiere usuario, correo y contraseña. El correo se valida y
normaliza y tiene un índice único; se puede iniciar sesión con correo o usuario.
Las cuentas anteriores conservan sus partidas y su acceso por nombre. Desde
**Mi cuenta** (`/account`) pueden asociar un correo proporcionando su contraseña
actual. No se envían correos de confirmación ni recuperación en esta versión.

En `/admin`, busca por nombre o correo y selecciona **Habilitar pruebas** para
la cuenta deseada. El permiso no convierte al jugador en administrador. La
opción explícita **Omitir tutorial** permite probar la tienda sin completar el
tutorial; no se revierte ese progreso al desactivar las pruebas.

El saldo de pruebas ahora es 1.000.000: deja margen a las operaciones numéricas
del cliente Flash. Se repone al leer el estado, durante los comandos y al guardar.
La cuenta autorizada muestra un aviso visible y el botón **Sincronizar cash y
recargar juego**, que guarda el saldo y vuelve a cargar el cliente. El cliente
original puede descontar visualmente el precio de una compra hasta su próxima
recarga; el servidor mantiene el saldo de prueba. Al quitar el permiso desaparece
el botón y se restaura el saldo original, incluso si se habilitó más de una vez.
Los objetos adquiridos durante las pruebas permanecen en la partida.

El administrador principal indicado por `ADMIN_USERNAME` puede usar **Dar
administración** o **Quitar administración** en otras cuentas. Los administradores
delegados pueden gestionar jugadores y sus pruebas, pero no asignar roles. Nadie
puede quitar el rol del administrador principal desde el panel. Los permisos se
comprueban en cada petición y no se confían a campos del formulario o la cookie.

La migración añade la columna `email` sin borrar cuentas ni partidas. Las pruebas
incluyen compras reales de objetos con cash y cambios de cash a monedas a través
del motor del juego, con usuarios delegados y sin sustituir la función de compra.
