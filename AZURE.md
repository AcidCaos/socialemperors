# Despliegue en Azure App Service

La aplicación se ejecuta como contenedor Linux y usa Azure Database for PostgreSQL Flexible Server en Brazil South.

## Crear el servicio desde Azure CLI

```bash
az login
az group create --name socialempires-rg --location brazilsouth
az acr create --resource-group socialempires-rg --name socialempiresacr --location brazilsouth --sku Basic
az acr build --registry socialempiresacr --image socialempires:latest .
az postgres flexible-server create --resource-group socialempires-rg \
  --name NOMBRE_UNICO_DB --location brazilsouth \
  --admin-user socialadmin --admin-password 'CAMBIAR_POR_UNA_CONTRASENA' \
  --sku-name Standard_B1ms --tier Burstable --storage-size 32 \
  --version 16
az postgres flexible-server db create --resource-group socialempires-rg \
  --server-name NOMBRE_UNICO_DB --database-name socialempires
az postgres flexible-server firewall-rule create --resource-group socialempires-rg \
  --name NOMBRE_UNICO_DB --rule-name AllowAzureServices \
  --start-ip-address 0.0.0.0 --end-ip-address 0.0.0.0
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
  DATABASE_URL='postgresql://socialadmin:CONTRASENA@NOMBRE_UNICO_DB.postgres.database.azure.com:5432/socialempires?sslmode=require'
az webapp config container set --resource-group socialempires-rg \
  --name NOMBRE_UNICO_SOCIALEMPIRES \
  --docker-custom-image-name socialempiresacr.azurecr.io/socialempires:latest \
  --docker-registry-server-url https://socialempiresacr.azurecr.io \
  --docker-registry-server-user "$ACR_USER" \
  --docker-registry-server-password "$ACR_PASS"
```

No guardes las contraseñas ni `DATABASE_URL` en GitHub. Configúralas en Azure App Settings. El endpoint `/healthz` comprueba también la conexión con PostgreSQL.

## Base de datos en Brasil

El servidor PostgreSQL se crea dentro de Azure en `brazilsouth`. El plan `Standard_B1ms` es de pago según consumo; comprueba el precio y las cuotas de tu suscripción antes de crearlo. La contraseña de PostgreSQL debe estar URL-encodeada si contiene caracteres especiales.

## Publicar en Azure todas las mejoras de GitHub (PowerShell)

Ejecuta esto desde una copia local del repositorio. La etiqueta basada en el commit evita que Azure conserve una imagen anterior en caché:

```powershell
git fetch origin main
git checkout main
git pull --ff-only origin main
$Commit = (git rev-parse --short HEAD).Trim()
$AcrUser = az acr credential show --name NOMBRE_ACR --query username --output tsv
$AcrPassword = az acr credential show --name NOMBRE_ACR --query "passwords[0].value" --output tsv

az acr build --registry NOMBRE_ACR --image "socialempires:$Commit" .
az webapp config container set `
  --resource-group NOMBRE_GRUPO `
  --name NOMBRE_APP `
  --docker-custom-image-name "NOMBRE_ACR.azurecr.io/socialempires:$Commit" `
  --docker-registry-server-url "https://NOMBRE_ACR.azurecr.io" `
  --docker-registry-server-user $AcrUser `
  --docker-registry-server-password $AcrPassword
az webapp restart --resource-group NOMBRE_GRUPO --name NOMBRE_APP
```

Después comprueba `/healthz`; debe responder `{"status":"ok","database":"ok"}`. Las variables de App Settings (`DATABASE_URL`, `SECRET_KEY` y credenciales del administrador) permanecen intactas al actualizar la imagen.

Para habilitar Always On, verificar Brotli y gzip o conectar Application
Insights en el contenedor Linux, consulta [la guía de rendimiento](PERFORMANCE.md).
