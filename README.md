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

* **Frontend:** HTML5, CSS3, Vanilla JavaScript (`ES6+`), Leaflet.js (con rotación táctil y brújula dinámica), teselas satelitales Esri World Imagery.
* **Backend / API:** Python (FastAPI / SQLite) para persistencia de reportes vecinales y sincronización de estado.
* **Procesamiento Geoespacial (`scripts/`):** Python puro (`urllib`, `math`, `json`) para el cálculo de elevaciones DEM (`Open-Meteo Elevation` con respaldo automático en `Open-Elevation`) e índice de posición topográfica urbana (TPI).

---

## 📂 Estructura del proyecto

```text
SendaVerde/
├── backend/                  # API REST para reportes colaborativos y estado del mapa
├── scripts/
│   └── calcular_dem_anegamientos.py  # Cálculo de cotas SRTM y riesgo hídrico por arista
├── web/
│   ├── index.html            # Interfaz principal HUD y controles de mapa
│   ├── style.css             # Estilos responsivos y modo nocturno
│   ├── app.js                # Motor solar, Dijkstra multicriterio, GPS y comparador térmico
│   ├── grafo_america.json    # Grafo vial de América (791 nodos, 2.194 aristas con DEM y sombra)
│   ├── refugios.json         # Puntos de refresco públicos y horarios
│   └── comercios.json        # Comercios y espacios locales geolocalizados
├── .gitignore
└── README.md