# Desplegar en Oracle Cloud (Flask + Gunicorn + Nginx)

Para el servidor en `/home/ubuntu/socialempires`. Ejecuta todo como `ubuntu`, sin `sudo`.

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

## 2. Nginx

Todo debe ir a Flask. Busca reglas antiguas:

```bash
sudo nginx -T 2>/dev/null | grep -nE 'server_name|location|proxy_pass|alias|root'
```

Si `/html5`, `/api/` o `/assets/` van a otro puerto (por ejemplo `:8000`) o a una carpeta, borra esos bloques y deja los `location` de [`nginx-socialempires.conf`](nginx-socialempires.conf). No uses `nginx/socialempires.conf` de la raíz: es para la edición FastAPI.

```bash
sudo nginx -t && sudo systemctl reload nginx
```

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
- **403 al registrarse:** Nginx no envía `Host`; falta `proxy_set_header Host $http_host;`.
