# 🌿 SendaVerde América

Plataforma web y motor de ruteo peatonal multicriterio diseñado para la ciudad de **América (Partido de Rivadavia, Provincia de Buenos Aires, Argentina)**. Optimiza los desplazamientos a pie combinando geometría solar en tiempo real, cobertura arbórea por cuadra, microclima urbano, modelado topográfico DEM de zonas inundables y reportes colaborativos de vecinos.

---

## ✨ Funcionalidades principales

* **☀️ Geometría solar en tiempo real:** Calcula la elevación y el azimut solar exactos para las coordenadas de América (`-35.4889, -62.9764`) según la fecha y hora del día, proyectando la sombra real de las copas sobre cada traza de calle.
* **🧭 Ruteo peatonal multicriterio (Dijkstra):**
  * **🌳 Más sombra:** Prioriza cuadras con mayor densidad arbórea y proyección de sombra activa.
  * **❄️ Más fresca:** Combina sombra arbórea con menor carga térmica del pavimento y dirige hacia puntos de refresco o comercios climatizados abiertos.
  * **⚡ Más directa:** Trayecto más corto respetando alertas hídricas activas.
* **📊 Comparador de ahorro térmico:** Contrasta automáticamente cada recorrido frente a la ruta directa tradicional, mostrando los **°C promedio ahorrados** y los **metros de exposición al sol directo evitados**.
* **🌊 Modelado topográfico DEM y alerta de anegamientos:**
  * Evalúa la depresión topográfica local (`riesgo_agua`) sobre las 2.194 aristas del grafo urbano a partir de datos de elevación SRTM (`elev_m`).
  * Integra alertas meteorológicas regionales (SMN / Open-Meteo) y reportes vecinales en vivo con expiración y validación comunitaria cada 30 minutos.
* **🤝 Red colaborativa de vecinos:** Permite reportar poda o incremento de arbolado por cuadra, calles anegadas y disponibilidad de aire acondicionado en comercios locales, además de compartir recorridos por WhatsApp.

---

## 🛠️ Arquitectura y stack técnico

* **Frontend (`web/`):** HTML5, CSS3 y JavaScript puro (ES6+) sin build. Leaflet 1.9.4 y `leaflet-rotate` se sirven **localmente** desde `web/vendor/` (sin CDN). Teselas satelitales Esri World Imagery. Instalable como PWA, con soporte offline mediante service worker. Se publica como sitio estático (usa `web/_headers` para la CSP).
* **Backend / API (`api/main.py`):** Python, FastAPI + PostgreSQL en Neon (SQLite en local): reportes vecinales, cuentas con OTP por email (Brevo) y alertas. Desplegado en Render. Lee el catálogo de calles desde `web/grafo_america.json`, por lo que el despliegue necesita la carpeta `web/`.
* **Procesamiento geoespacial (`scripts/`):** Python para descargar la red vial, calcular sombra y elevaciones DEM (Open-Meteo Elevation con respaldo en Open-Elevation).

## 📂 Estructura del proyecto

```text
SendaVerde/
├── api/                      # API FastAPI (auth, reportes de agua/sombra/clima, alertas, admin)
├── scripts/
│   ├── bump_version.py       # Sube/chequea la versión de caché del frontend en todos los archivos
│   └── ...                   # Descarga de red vial, sombra, DEM
├── web/
│   ├── index.html            # Interfaz HUD y controles
│   ├── style.css
│   ├── js/                   # Código del frontend, en orden de carga (ver abajo)
│   ├── vendor/               # Leaflet y leaflet-rotate (locales)
│   ├── icons/ manifest.json  # PWA
│   ├── sw.js                 # Service worker (precaché offline)
│   ├── _headers              # CSP y cabeceras de seguridad
│   └── *.json                # Grafo vial, refugios, comercios
├── tests/                    # Tests de la API y prueba de humo en navegador
├── data/ cache/              # Datos geoespaciales de trabajo
└── DECISIONES_Y_BACKEND.md   # Decisiones tomadas y pendientes (producto y backend)
```

### Código del frontend (`web/js/`)

Son scripts clásicos que comparten el mismo ámbito global y **se cargan en el orden numérico** (el orden está en `index.html` y en `sw.js`).

| Archivo | Contenido |
|---|---|
| `01-estado` | Variables globales y constantes |
| `02-utilidades` | Escape de HTML, helpers de texto/geo, toasts, delegación de eventos (`data-accion`) |
| `03-api-y-sesion` | `fetchAutenticado`, cola de aportes offline, aviso de servidor despertando |
| `04-mapa-paneles-dem` | Mapa, barra de estado, resumen semanal, riesgo por relieve |
| `05-geometria-y-urls` | Proyección sobre calles, numeración por altura, deep linking |
| `06-alertas-clima` | Alertas SMN y noticias |
| `07-auth-y-feedback` | Registro, login, OTP, feedback |
| `08-clima-y-sol` | Clima real, geometría solar, sombra y frescura |
| `09-datos-y-capas` | Carga del grafo, capas y GPS |
| `10-anegamientos` | Reportes de agua, expiración, confirmaciones |
| `11-lugares-y-busqueda` | Refugios, comercios, autocompletado |
| `12-inspector-y-gps` | Inspector de cuadra, origen/destino, GPS en vivo |
| `13-eventos` | Cableado de eventos de la interfaz |
| `14-ruteo` | Dijkstra multicriterio y tarjeta comparativa |
| `15-accesibilidad` | Roles de diálogo, foco y tecla Escape |
| `16-arranque` | Registro del SW y arranque (`DOMContentLoaded`) |

**Convención de eventos:** no se usan `onclick="..."` inline. Los botones llevan `data-accion="nombreDeFuncionGlobal"` y, si hace falta, `data-args='["id", 1]'`. Para sumar una acción nueva, agregá el nombre a `ACCIONES_PERMITIDAS` en `02-utilidades.js`. Esto permite una CSP sin `'unsafe-inline'` para scripts.

## ⚙️ La API: variables de entorno y administración

| Variable | Uso |
|---|---|
| `DATABASE_URL` | PostgreSQL (Neon). Si falta, usa SQLite local. |
| `SENDAVERDE_SECRET_KEY` | Firma de tokens y códigos OTP. **Obligatoria en producción**: si falta, cada deploy invalida todas las sesiones. |
| `SENDAVERDE_ADMIN_KEY` | Clave de los endpoints `/api/admin/*`. |
| `BREVO_API_KEY`, `BREVO_SENDER_EMAIL` | Envío del código de verificación por correo. |
| `TRUSTED_PROXY_HOPS` | Cuántos proxies de confianza hay delante de la API (en Render: `2`, Cloudflare + balanceador). Hace que el límite de tasa use la IP real del vecino y no se pueda falsear con `X-Forwarded-For`. Con `LOG_PROXY_IPS=true` se imprime en los logs la cadena de IPs para verificarlo. |
| `VERIFY_SMN_SSL` | Verificación SSL al consultar el SMN (por defecto `true`). |
| `SMN_RSS_ALERTAS_URL`, `SMN_RSS_TEMPERATURAS_URL` | Feeds RSS oficiales del SMN. Ya traen valores por defecto; solo se cambian si el SMN modifica las direcciones (la de alertas lleva el año en el nombre). |

La clave de admin viaja **en un header**, nunca en la URL (las URLs quedan en los logs de acceso):

```powershell
Invoke-RestMethod -Uri "https://sendaverde-api.onrender.com/api/admin/estado" -Headers @{ "X-Admin-Key" = "TU_CLAVE" }
Invoke-RestMethod -Uri "https://sendaverde-api.onrender.com/api/admin/logs?limit=50" -Headers @{ "X-Admin-Key" = "TU_CLAVE" }
```

**Reglas de los reportes de agua** (las hace cumplir el servidor, no la app): hace falta GPS y estar a **200 m o menos** de la cuadra para reportar, confirmar o dar de baja; un reporte nuevo nunca baja la gravedad ya publicada en una cuadra; el vocabulario de niveles de agua es único (`cubre_el_cordon`, `pasa_el_tobillo`, `no_pasa_un_auto`, `no_se_cruza_a_pie`) y un test verifica que la app y la API coincidan.

## 🧪 Desarrollo y pruebas

```bash
# Tests de la API (validación, radio de 200 m, permisos, contrato con el frontend)
pip install -r api/requirements.txt pytest httpx
python -m pytest tests -q

# Prueba de humo en navegador (aplica la CSP real de web/_headers)
pip install playwright && playwright install chromium
python tests/smoke_browser.py
```

El CI (`.github/workflows/ci.yml`) corre todo esto en cada push y pull request.

Para ver el mapa localmente alcanza con un servidor estático sobre `web/` (por ejemplo `python -m http.server -d web 8080`). En `localhost` la app pide la API al mismo origen (`API_BASE` vacío en `js/01-estado.js`); para probar login y reportes con la API real hace falta que `/api` responda en ese origen o ajustar `API_BASE`.

## 🚀 Publicar una versión nueva

Si cambiás cualquier archivo de `web/` que el navegador pueda tener cacheado:

```bash
python scripts/bump_version.py      # sube la versión en index.html, sw.js y js/*
git add -A && git commit -m "..." && git push
```

`python scripts/bump_version.py --check` falla si quedaron versiones mezcladas (lo ejecuta el CI).
