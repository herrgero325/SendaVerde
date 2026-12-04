function registrarReporteAnegamiento(direccionTexto, coords, nivelAgua = "cubre_el_cordon", fotoDataUrl = null) {
  if (!dentroDeAmerica(coords[0], coords[1])) {
    mostrarToast("El punto seleccionado esta fuera de America.");
    return;
  }
  exigirVecinoVerificado(async () => {
    const { arista, puntoProyectado } = aristaMasCercana(coords);
    if (!arista) {
      mostrarToast("No se encontro una calle valida cerca del punto marcado.");
      return;
    }

    const gpsActual = await exigirGPSParaReporte();
    if (!gpsActual) return;
    if (distanciaHaversine([gpsActual.lat, gpsActual.lon], puntoProyectado) > RADIO_REPORTE_METROS) {
      mostrarToast(`Estas lejos de esa cuadra (mas de ${RADIO_REPORTE_METROS} m). Acercate para reportar.`);
      return;
    }

    const dirFinal = (direccionTexto || arista.n).slice(0, 80);
    const ahora = Date.now();
    try {
      const res = await fetchAutenticado(`${API_BASE}/api/reportes/agua`, {
        method: "POST",
        body: JSON.stringify({
          arista_id: arista.id,
          direccion: dirFinal,
          lat: puntoProyectado[0],
          lon: puntoProyectado[1],
          nivel_agua: nivelAgua,
          hora_reporte: ahora,
          gps_lat: gpsActual ? gpsActual.lat : null,
          gps_lon: gpsActual ? gpsActual.lon : null,
          tiene_foto: Boolean(fotoDataUrl)
        })
      });
      if (!res.ok) {
        mostrarToast(await extraerDetalleError(res, "No se pudo guardar el reporte."));
        return;
      }
      await sincronizarDesdeServidor();
    } catch (e) {
      mostrarToast(e.message || "Error al publicar el reporte.");
      return;
    }

    reportesAnegamientosActivos = reportesAnegamientosActivos.map((r) =>
      r.aristaId === arista.id
        ? { ...r, nivelAgua: r.nivelAgua || nivelAgua, tsReporte: r.tsReporte || ahora, fotoUrl: fotoDataUrl || r.fotoUrl || null }
        : r
    );
    localStorage.setItem("sendaverde_agua_activos", JSON.stringify(reportesAnegamientosActivos));

    registrarSnapshotTormenta(precip1hMm, precip24hMm, 0, reportesAnegamientosActivos.length);
    mostrarAnegamientos = true;
    document.getElementById("toggle-anegamientos").checked = true;
    map.addLayer(capaAnegamientosGroup);

    dibujarCapaAnegamientos();
    construirGrafoYCapas();
    verificarExpiracionAnegamientos();
    map.setView(puntoProyectado, 16);
    mostrarToast(`Reporte registrado (${NIVELES_AGUA[nivelAgua] || "agua acumulada"}) en ${dirFinal}.`);
  });
}

function verificarExpiracionAnegamientos() {
  const ahora = Date.now();
  const banner = document.getElementById("banner-verificacion-agua");

  reportesAnegamientosActivos = reportesAnegamientosActivos.filter((r) => r.expira + 15 * 60 * 1000 > ahora);
  localStorage.setItem("sendaverde_agua_activos", JSON.stringify(reportesAnegamientosActivos));

  if (reportesAnegamientosActivos.length === 0) {
    banner.classList.add("oculto");
    return;
  }

  const rep = reportesAnegamientosActivos[reportesAnegamientosActivos.length - 1];
  const edadTxt = formatearEdadReporte(rep.tsReporte || rep.creado || rep.expira - DURACION_ANEGAMIENTO_MS);
  const respaldoTxt = formatearRespaldoVecinos(rep);
  const nivelTxt = NIVELES_AGUA[rep.nivelAgua] || "Agua acumulada";
  const idSeguro = idSeguroJs(rep.aristaId);

  banner.classList.remove("oculto");
  banner.innerHTML = `
    <div class="banner-agua-top">
      <span><strong>${escapeHTML(rep.direccion)}</strong> · ${escapeHTML(nivelTxt)} (${escapeHTML(edadTxt)} · ${escapeHTML(respaldoTxt)})</span>
      <button class="btn-close" type="button" data-accion="ocultarElemento" data-args='["banner-verificacion-agua"]'>Cerrar</button>
    </div>
    <div class="banner-agua-btns">
      <button class="btn-agua-ok" type="button" data-accion="confirmarSigueInundada" data-args='["${idSeguro}"]'>Confirmar que sigue</button>
      <button class="btn-agua-no" type="button" data-accion="marcarYaBajoAgua" data-args='["${idSeguro}"]'>Ya bajo el agua</button>
    </div>
  `;
}

window.confirmarSigueInundada = function (aristaId) {
  exigirVecinoVerificado(async () => {
    const gps = await exigirGPSParaReporte();
    if (!gps) return;
    try {
      const res = await fetchAutenticado(`${API_BASE}/api/anegamientos/${encodeURIComponent(aristaId)}/confirmar`, {
        method: "POST",
        body: JSON.stringify({ gps_lat: gps.lat, gps_lon: gps.lon })
      });
      if (!res.ok) {
        mostrarToast(await extraerDetalleError(res, "No se pudo confirmar."));
        return;
      }
      await sincronizarDesdeServidor();
    } catch (e) {
      mostrarToast(e.message);
      return;
    }
    dibujarCapaAnegamientos();
    verificarExpiracionAnegamientos();
    mostrarToast("Confirmacion vecinal registrada.");
  });
};

window.marcarYaBajoAgua = function (aristaId) {
  exigirVecinoVerificado(async () => {
    const gps = await exigirGPSParaReporte();
    if (!gps) return;
    try {
      const res = await fetchAutenticado(`${API_BASE}/api/anegamientos/${encodeURIComponent(aristaId)}/bajo`, {
        method: "POST",
        body: JSON.stringify({ gps_lat: gps.lat, gps_lon: gps.lon })
      });
      if (!res.ok) {
        mostrarToast(await extraerDetalleError(res, "No se pudo actualizar."));
        return;
      }
      await sincronizarDesdeServidor();
    } catch (e) {
      mostrarToast(e.message);
      return;
    }
    dibujarCapaAnegamientos();
    construirGrafoYCapas();
    verificarExpiracionAnegamientos();
    mostrarToast("Reporte de agua dado de baja.");
  });
};

function dibujarCapaAnegamientos() {
  if (!grafo) return;
  capaAnegamientosGroup.clearLayers();
  const ahora = Date.now();

  const activosPorArista = new Map();
  reportesAnegamientosActivos.filter((r) => r.expira > ahora).forEach((r) => activosPorArista.set(r.aristaId, r));

  let predichasCount = 0;

  for (const a of grafo.aristas) {
    const vecesReportada = historialAnegamientos[a.id] || 0;
    const repActivo = activosPorArista.get(a.id) || null;
    const evalTramo = evaluarCategoriaAnegamientoTramo(a, vecesReportada, repActivo);

    if (evalTramo.categoria === "posible" || evalTramo.categoria === "probable") predichasCount++;

    if (vecesReportada > 0 || evalTramo.categoria === "posible") {
      L.polyline(a.c, {
        renderer: renderizadorCanvas,
        color: "#0284c7",
        weight: evalTramo.categoria === "posible" ? 6 : 4,
        opacity: evalTramo.categoria === "posible" ? 0.68 : 0.36,
        dashArray: "6, 6",
        lineCap: "round"
      })
        .addTo(capaAnegamientosGroup)
        .bindPopup(
          `<strong>${escapeHTML(a.n)}</strong><br>` +
          `Estado: <strong>${escapeHTML(evalTramo.categoria)}</strong> (orientativo)<br>` +
          `Motivos: ${evalTramo.razones.map((r) => escapeHTML(r)).join(" · ")}<br>` +
          `Reportes historicos: <strong>${vecesReportada}</strong>`
        );
    }
  }

  registrarSnapshotTormenta(precip1hMm, precip24hMm, predichasCount, activosPorArista.size);

  activosPorArista.forEach((r) => {
    const edadTxt = formatearEdadReporte(r.tsReporte || r.creado || r.expira - DURACION_ANEGAMIENTO_MS);
    const respaldoTxt = formatearRespaldoVecinos(r);
    const nivelTxt = NIVELES_AGUA[r.nivelAgua] || "Agua acumulada";
    const fotoHtml = r.fotoUrl
      ? `<br><img src="${sanitizarUrlExterna(r.fotoUrl)}" alt="Foto del reporte" style="max-width:160px;border-radius:8px;margin-top:6px;" />`
      : "";

    L.polyline(r.coordsArista, {
      renderer: renderizadorCanvas,
      color: "#38bdf8",
      weight: 8,
      opacity: 0.95,
      lineCap: "round"
    }).addTo(capaAnegamientosGroup);

    const iconAgua = L.divIcon({
      className: "pin-refugio-wrap",
      html: `<div class="pin-refugio-head" style="background:#0369a1;">AGUA</div><span class="pin-refugio-tag" style="opacity:1;visibility:visible;">${escapeHTML(edadTxt)} · ${escapeHTML(respaldoTxt)}</span>`,
      iconSize: [230, 30],
      iconAnchor: [14, 28]
    });

    L.marker([r.lat, r.lon], { icon: iconAgua, zIndexOffset: 950 })
      .addTo(capaAnegamientosGroup)
      .bindPopup(
        `<strong>${escapeHTML(r.direccion)}</strong><br>` +
        `Nivel: <strong>${escapeHTML(nivelTxt)}</strong><br>` +
        `Registrado ${escapeHTML(edadTxt)} · Respaldo: <strong>${escapeHTML(respaldoTxt)}</strong>${fotoHtml}`
      );
  });
}
