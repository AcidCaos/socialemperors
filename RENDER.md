# Render gratuito (antes de conectar Neon)

1. Abre https://dashboard.render.com/select-repo?type=blueprint y conecta
   `pnarvaez-code/socialempires`.
2. Render leerá `render.yaml`: servicio Python gratuito, sin disco persistente.
3. Crea el servicio y abre su URL HTTPS cuando finalice el despliegue.

Configuración manual equivalente:

- Build: `pip install -r requirements.txt`
- Start: `sh render-start.sh`
- Health check: `/healthz`
- Variables: `PYTHON_VERSION=3.12.8`, `SAVES_DIR=saves`, `SECRET_KEY` aleatoria y estable.

El arranque ejecuta `python init_storage.py`: crea la carpeta de partidas JSON
sin sobrescribir los archivos existentes. En el plan gratuito los archivos son
efímeros: las partidas pueden perderse al reiniciar o desplegar. El servicio puede
suspenderse por inactividad.

Neon todavía no está integrado. Añadir `DATABASE_URL` por sí solo no cambia el
almacenamiento; habrá que adaptar la lectura y escritura de partidas a PostgreSQL.

El juego mantiene estado global: usa una instancia, un worker y un thread.
La selección de partidas original no tiene contraseña; úsalo con usuarios de
confianza hasta añadir autenticación. El cliente necesita Flash; `/ruffle.html`
permite probar Ruffle tras iniciar sesión, sin garantía de compatibilidad completa.
`/healthz` comprueba el servidor HTTP, no la ejecución del juego Flash.
