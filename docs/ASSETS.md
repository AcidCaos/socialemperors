# Inventario de Assets — Social Empires HTML5

Generado automáticamente por [`tools/build_html5_catalog.py`](../tools/build_html5_catalog.py) y almacenado en [`extracted-assets/inventory.json`](../extracted-assets/inventory.json).

## 1. Activos originales del repositorio

- **Total de archivos analizados:** 4,497
- **Peso total:** 1,263.06 MB
- **Miniaturas originales (`assets/buildingthumbs/`):** 2,103 archivos (~39 MB: 2,092 JPG + 11 PNG)
- **Sprites animados SWF (`assets/buildingsprites/`):** 1,592 SWFs (~878 MB)
- **Efectos/proyectiles SWF (`assets/fx/`):** 231 SWFs (~13 MB)
- **Imágenes UI/mapas (`assets/images_new/`):** 401 archivos (~25 MB)
- **Música MP3 (`assets/music/`):** 7 pistas (~6.5 MB):
  - `ASSAULTS.mp3`
  - `BARCO.mp3`
  - `BATALLA.mp3`
  - `QUESTS.mp3`
  - `Spirit of Eternity.mp3`
  - `SURVIVAL.mp3`
  - `trollcamp_v2.mp3`

## 2. Catálogo compilado para el cliente HTML5

Archivo: `client/public/assets/catalog.json` (**752.2 KB** sin comprimir)

- **Ítems totales:** 1,587 (`1,008` edificios + `579` unidades)
- **Miniaturas emparejadas:** 1,448 / 1,587 (**91.2%**)
- **Misiones incluidas:** 80 (de las 228 del JSON original)
- **Magias incluidas:** 15
- **Niveles incluidos:** 100
- **Aldeas de misiones (`quests.json`):** 35 exportadas para asaltos PvE

## 3. Estrategia de servicio en producción (sin duplicar binarios)

- Nginx y FastAPI montan directamente `assets/buildingthumbs/` en `/html5/assets/buildingthumbs/` y `assets/music/` en `/html5/assets/music/`.
- Esto evita duplicar 45+ MB dentro de `client/dist/` y permite cabeceras `Cache-Control: public, immutable` + caché en **IndexedDB** (`AssetCache.ts`) + **Service Worker** (`/html5/sw.js`).
- Los archivos SWF se conservan únicamente para referencia de preservación y posible exportación futura a WebP spritesheets vía JPEXS FFDec.
