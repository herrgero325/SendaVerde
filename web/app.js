function dibujarCapaAnegamientos() {
  if (!grafo) return;
  capaAnegamientosGroup.clearLayers();
  const ahora = Date.now();

  for (const a of grafo.aristas) {
    const vecesReportada = historialAnegamientos[a.id] || 0;
    const riesgoTopografico = a.riesgo_agua || 0;
    if (vecesReportada > 0 || riesgoTopografico >= 0.65) {
      const intensidad = Math.min(0.88, 0.32 + vecesReportada * 0.14 + riesgoTopografico * 0.35);
      const grosor = Math.min(9, 4 + vecesReportada * 1.2 + (riesgoTopografico >= 0.65 ? 1.5 : 0));
      const cotaTxt = a.elev_m ? ` - Cota DEM: ${a.elev_m} m` : "";
      const estadoZona =
        vecesReportada >= 3
          ? `<br><span style="color:#0369a1;font-weight:800;">Zona propensa a anegamientos (confirmada por vecinos)</span>`
          : "";

      L.polyline(a.c, {
        color: "#0284c7",
        weight: grosor,
        opacity: intensidad,
        dashArray: "6, 6",
        lineCap: "round"
      })
        .addTo(capaAnegamientosGroup)
        .bindPopup(
          `<strong>${escapeHTML(a.n)}</strong>${estadoZona}<br>` +
          `Riesgo topografico bajo: <strong>${Math.round(riesgoTopografico * 100)}%</strong>${cotaTxt}<br>` +
          `Reportes vecinales historicos: <strong>${vecesReportada}</strong>`
        );
    }
  }

  reportesAnegamientosActivos
    .filter((r) => r.expira > ahora)
    .forEach((r) => {
      const veces = historialAnegamientos[r.aristaId] || 1;
      const mins = Math.max(1, Math.round((r.expira - ahora) / 60000));

      L.polyline(r.coordsArista, {
        color: "#38bdf8",
        weight: 8,
        opacity: 0.95,
        lineCap: "round"
      }).addTo(capaAnegamientosGroup);

      const iconAgua = L.divIcon({
        className: "pin-refugio-wrap",
        html: `<div class="pin-refugio-head" style="background:#0369a1;">AGUA</div><span class="pin-refugio-tag" style="opacity:1;visibility:visible;">Anegado (${mins}m - ${veces}x)</span>`,
        iconSize: [210, 30],
        iconAnchor: [14, 28]
      });

      L.marker([r.lat, r.lon], { icon: iconAgua, zIndexOffset: 950 })
        .addTo(capaAnegamientosGroup)
        .bindPopup(`<strong>${escapeHTML(r.direccion)}</strong><br>Anegamiento activo (${mins} min restantes)<br>Historial: ${veces}x`);
    });
}