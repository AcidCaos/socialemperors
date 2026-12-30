# Informe de Decompilación y Análisis SWF — Social Empires

> Generado a partir de la inspección binaria real ejecutada con [`tools/analyze_swf.py`](../tools/analyze_swf.py) sobre los **1,935 archivos SWF** del repositorio. Resultados completos en [`extracted-assets/swf_analysis.json`](../extracted-assets/swf_analysis.json).

## 1. Resumen cuantitativo real

| Categoría | Archivos SWF | Tamaño total | Imágenes embebidas | `DefineSprite` | Sonidos | Fuentes | Bloques `DoABC` | Versiones SWF | Errores |
|---|---:|---:|---:|---:|---:|---:|---:|---|---:|
| `assets/buildingsprites` | 1,592 | 873.96 MB | 61,551 | 69,556 | 1 | 2 | 1,591 | 9–17 (mayoría 10) | 1 |
| `assets/flash` | 74 | 238.06 MB | 26,840 | 80,771 | 0 | 330 | 74 | 10 | 0 |
| `assets/swf` | 15 | 58.73 MB | 2,504 | 4,322 | 69 | 8 | 100 | 9–15 | 0 |
| `assets/fx` | 231 | 12.27 MB | 708 | 992 | 0 | 0 | 231 | 11–17 | 0 |
| `assets/externalized` | 7 | 3.18 MB | 154 | 105 | 0 | 2 | 7 | 11–17 | 0 |
| `assets/images_new` | 14 | 2.07 MB | 87 | 549 | 0 | 4 | 4 | 10–11 | 0 |
| `assets/fonts` | 2 | 0.07 MB | 0 | 0 | 0 | 2 | 14 | 10 | 0 |
| **Total** | **1,935** | **1,188.34 MB** | **91,844** | **156,295** | **70** | **348** | **2,021** | **9–17** | **1** |

## 2. SWFs principales analizados en detalle

| Archivo | Versión | Dimensiones | FPS | Imágenes | Sprites | Bloques ABC |
|---|---:|---|---:|---:|---:|---:|
| `assets/flash/SELoader.swf` | 10 | 760×600 | 60.0 | 1 | 4 | 1 |
| `assets/flash/SELoaderSettings.swf` | 10 | 760×600 | 60.0 | 1 | 4 | 1 |
| `assets/flash/SocialEmpires0926bsec-reconnect.swf` | 10 | 760×600 | 60.0 | 365 | 1,397 | 1 |
| `assets/flash/SocialEmpires1.0.14sec-fast.swf` | 10 | 760×600 | 60.0 | 345 | 1,010 | 1 |
| `assets/flash/SocialEmpires1.1.1sec.swf` | 10 | 760×600 | 30.0 | 359 | 1,038 | 1 |

## 3. Arquitectura observada del cliente original (AS3 + backend PHP emulado)

A partir de `client/loader/SELoader.as`, `client/reconnect/command_methods.as`, `constants.py`, `command.py` y `config/game_config_20120826.json`:

1. **Capa de arranque (`SELoader.as`):**
   - Carga el SWF principal del juego (`760×600`) y expone callbacks hacia el navegador (`applyGameSettings`, `readGameSettings`, `applyServerCash`, `flushPendingCommands`, `orderBattleArmy`, `readBattleState`, `resumeTutorialInput`, `selectTutorialVillager`).
2. **Protocolo cliente-servidor legado:**
   - Endpoints PHP emulados en `server.py`: `get_game_config.php`, `get_player_info.php`, `command.php`, `get_continent.php`, `get_continent_ranking.php`, `get_user_world.php`, `get_public_player_info.php`, `pvp/web/app.php/*`.
   - Comandos enviados por lotes vía `command.php` (más de 100 `CMD_*` definidos en `constants.py`: `buy`, `move`, `collect_new`, `upgrade`, `sell`, `expand`, `complete_mission`, `use_magic`, `start_survival`, `win_reward_tournament`, etc.).
3. **Modelo de datos del imperio (`villages/initial.json`):**
   - Estructura raíz: `version`, `playerInfo`, `maps[]`, `privateState`.
   - Cada mapa almacena: `coins`, `xp`, `level`, `stone`, `wood`, `food`, `expansions`, `race`, `skin`, `items[]`.
   - Cada ítem se serializa como tupla `[itemId, x, y, orientation, timestamp, level, units, attrs]`.
4. **Catálogo maestro (`config/game_config_20120826.json`):**
   - **1,587 ítems** (`1,008` edificios + `579` unidades).
   - **228 misiones**, **100 niveles**, **15 magias**, **7 categorías** principales, **1,517 textos de localización**.

## 4. Nota sobre decompilación AS3 con JPEXS FFDec

En este entorno VM no está instalado `ffdec` (`jpexs-decompiler`), `swfdump` ni `swfmill`. Por ello:
- El análisis binario completo de cabeceras, tags, imágenes embebidas, sprites y bloques `DoABC` se ejecutó realmente en Python puro mediante `tools/analyze_swf.py`.
- Para exportar el pseudocódigo AS3 completo o convertir los 1,592 SWFs de `assets/buildingsprites/` a spritesheets PNG/WebP cuando dispongas de JPEXS FFDec:

```bash
# Exportar ActionScript 3 de un SWF principal
java -jar /ruta/a/ffdec.jar -export script extracted-assets/as3/ assets/flash/SocialEmpires1.1.1sec.swf

# Exportar imágenes/frames de un sprite de edificio o unidad
java -jar /ruta/a/ffdec.jar -export image,frame extracted-assets/sprites/1216_angelbarracks2/ assets/buildingsprites/1216_angelbarracks2.swf
```

> **Enfoque adoptado en v2:** En lugar de bloquear el lanzamiento nativo esperando la rasterización masiva de 878 MB de SWFs, el motor HTML5 utiliza desde el primer día las **1,448 miniaturas originales emparejadas** de `assets/buildingthumbs/` + renderizado isométrico Canvas 2D + animaciones procedurales (idle/sway/collect/partículas) + música MP3 real de `assets/music/`.
