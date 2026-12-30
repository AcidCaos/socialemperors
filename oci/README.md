# Desplegar en Oracle Cloud

Ejecuta todo como `ubuntu`, sin `sudo`, en `/home/ubuntu/socialempires`.

Visto desde fuera el 30-12-2026, `socialempires.duckdns.org` funciona así:

| Ruta | La atiende |
|---|---|
| `/play.html`, `/html5*` | Caddy, con archivos fijos de la edición v2 |
| `/api/*`, `/ws/*` | Caddy → FastAPI (v2) |
| Todo lo demás | Caddy → Nginx → Flask |

Por eso hacen falta dos cosas: actualizar Flask **y** decirle a Caddy que le mande las rutas del juego. Las cuentas de la v2 son de otra base de datos; en el juego nuevo valen las cuentas de Flask.

## 0. Ver cómo está montado

No cambia nada:

```bash
cd /home/ubuntu/socialempires && git fetch origin claude/awesome-archimedes-y5nefp && git show FETCH_HEAD:oci/diagnose.sh | bash
```

Si Flask corre como servicio de systemd, sigue el paso 1. Si corre en un contenedor, ve a «Docker».

## 1. Primera vez

El script todavía no está en el servidor, así que se extrae de la rama sin tocar tus archivos:

```bash
cd /home/ubuntu/socialempires && git fetch origin claude/awesome-archimedes-y5nefp
```

```bash
git show FETCH_HEAD:oci/deploy.sh > ~/deploy-socialempires.sh
```

```bash
APP_DIR=/home/ubuntu/socialempires bash ~/deploy-socialempires.sh claude/awesome-archimedes-y5nefp
```

El script:

1. Copia la base de datos, `saves/` y `.env` en `~/socialempires-backups/<fecha>/`.
2. Guarda allí y en `git stash` los archivos del servidor que no estaban en GitHub.
3. Descarga la rama, instala dependencias y comprime los recursos.
4. Reinicia tu servicio. Si no encuentra ninguno, instala `socialempires.service` en el puerto 5050.
5. Comprueba páginas e imágenes. Si algo falla, vuelve solo a la versión anterior.

Necesita unos 700 MB libres. Si tu servicio usa otro puerto, añade `PORT=8001` delante; si tiene un nombre que no detecta, `SERVICE=nombre.service`.

**Si usas PostgreSQL** (`DATABASE_URL`), el script no copia esa base: haz antes un `pg_dump`.

### Docker

`deploy.sh` no toca contenedores: si detecta el juego en uno, se detiene. Haz una copia de la base de datos, cambia a la rama y reconstruye el servicio de Flask con tu propio archivo compose (`SERVICIO` es su nombre):

```bash
git stash push --include-untracked && git switch claude/awesome-archimedes-y5nefp
```

```bash
sudo docker compose up -d --build SERVICIO
```

Define `SECRET_KEY` en `.env` y comprueba que la base de datos está en un volumen o en PostgreSQL. Si no, se borra al recrear el contenedor.

## 2. Caddy

Guarda una copia, aplica los dos cambios de [`Caddyfile.socialempires`](Caddyfile.socialempires) y recarga:

```bash
sudo cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.bak
```

```bash
sudo nano /etc/caddy/Caddyfile
```

```bash
sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy
```

Si Caddy está en Docker, edita el archivo que monta su contenedor y reinícialo. En un servidor sin Caddy, con Nginx delante, usa [`nginx-socialempires.conf`](nginx-socialempires.conf).

## 3. Comprobar

```bash
bash oci/check.sh https://socialempires.duckdns.org
```

Después abre `/play.html` en una ventana de incógnito, crea una cuenta y juega.

## Actualizar y deshacer

```bash
bash oci/deploy.sh
```

```bash
bash oci/deploy.sh --rollback
```

## Problemas

```bash
sudo journalctl -u socialempires -n 80 --no-pager
```

- **«Tu sesión terminó» tras cada reinicio:** el usuario del servicio debe poder escribir en `saves/`, o define `SECRET_KEY` en `.env`.
- **403 al registrarse:** el proxy cambia la cabecera `Host`. En Nginx: `proxy_set_header Host $http_host;`.
- **Sigue saliendo el cliente antiguo:** Caddy aún no manda `/html5` a Flask; repite el paso 2.
