# Ejecutar Social Empires con Docker

La carpeta local usada para este proyecto es `/workspace/socialemperors`.

## Ejecutar localmente

```powershell
cd /workspace/socialemperors
Copy-Item .env.example .env
notepad .env
docker compose up --build -d
```

Abre `http://localhost:8000`. Comprueba la base con `http://localhost:8000/healthz`.

```powershell
docker compose logs -f socialempires
docker compose down
```

No publiques `.env`: contiene secretos y está ignorado por Git.

La calidad predeterminada es Ultra. Las optimizaciones de sincronización y de efectos en dispositivos táctiles se mantienen para reducir carga sin bajar la calidad gráfica.

## Publicar una imagen

Después de iniciar sesión en un registro (Docker Hub, Azure Container Registry o GitHub Container Registry), etiqueta y sube la imagen:

```powershell
docker build -t TU_REGISTRO/socialempires:latest .
docker push TU_REGISTRO/socialempires:latest
```

El registro y el nombre final deben sustituirse por los de tu cuenta. Para Azure Container Registry, usa el procedimiento de `AZURE.md`.
