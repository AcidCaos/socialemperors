# Despliegue en Azure App Service

La aplicación se puede ejecutar como contenedor Linux y conservar Neon como base de datos.

## Crear el servicio desde Azure CLI

```bash
az login
az group create --name socialempires-rg --location brazilsouth
az acr create --resource-group socialempires-rg --name socialempiresacr --location brazilsouth --sku Basic
az acr build --registry socialempiresacr --image socialempires:latest .
az appservice plan create --name socialempires-plan --resource-group socialempires-rg --location brazilsouth --is-linux --sku B1
az webapp create --resource-group socialempires-rg --plan socialempires-plan \
  --name NOMBRE_UNICO_SOCIALEMPIRES --deployment-container-image-name \
  socialempiresacr.azurecr.io/socialempires:latest
ACR_USER=$(az acr credential show --name socialempiresacr --query username -o tsv)
ACR_PASS=$(az acr credential show --name socialempiresacr --query passwords[0].value -o tsv)
az webapp config appsettings set --resource-group socialempires-rg \
  --name NOMBRE_UNICO_SOCIALEMPIRES --settings \
  WEBSITES_PORT=8000 SECRET_KEY='CAMBIAR_POR_UN_SECRETO_LARGO' \
  ADMIN_USERNAME='admin@admin.com' ADMIN_PASSWORD='CAMBIAR_POR_UNA_CONTRASENA' \
  DATABASE_URL='PEGAR_LA_URL_DE_NEON'
az webapp config container set --resource-group socialempires-rg \
  --name NOMBRE_UNICO_SOCIALEMPIRES \
  --docker-custom-image-name socialempiresacr.azurecr.io/socialempires:latest \
  --docker-registry-server-url https://socialempiresacr.azurecr.io \
  --docker-registry-server-user "$ACR_USER" \
  --docker-registry-server-password "$ACR_PASS"
```

No guardes las contraseñas ni `DATABASE_URL` en GitHub. Configúralas en Azure App Settings. El endpoint `/healthz` comprueba también la conexión con Neon.

## Neon en Brasil

Crea el proyecto Neon en la región brasileña disponible en tu cuenta (normalmente AWS São Paulo / `sa-east-1`) y copia su cadena `DATABASE_URL` completa en Azure App Settings. Neon no cambia de región automáticamente: si la base actual está en otra región, crea una nueva en Brasil y migra los datos antes de cambiar la variable.
