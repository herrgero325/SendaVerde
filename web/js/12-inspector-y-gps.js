function abrirInspectorCuadra(arista, puntoExacto) {
  const sombraArb = calcularSombraArborea(arista);
  const pctSombra = Math.round(sombraArb * 100);
  const tempEst = estimarTemperaturaPunto(sombraArb, arista.k || 0.5).toFixed(1);
  const vecesInundada = historialAnegamientos[arista.id] || 0;
  const repActivo = reportesAnegamientosActivos.find((r) => r.aristaId === arista.id && r.expira > Date.now()) || null;
  const evalTramo = evaluarCategoriaAnegamientoTramo(arista, vecesInundada, repActivo);

  const alturaEst = estimarAlturaEnPunto(arista, puntoExacto);
  const nombreConAltura = alturaEst ? `${arista.n || "Calle de America"} ~${alturaEst}` : arista.n || "Calle de America";
  const idSeguro = idSeguroJs(arista.id);

  if (marcadorInspeccion) map.removeLayer(marcadorInspeccion);
  marcadorInspeccion = L.circleMarker(puntoExacto, {
    renderer: renderizadorCanvas,
    radius: 9,
    fillColor: "#eab308",
    color: "#0f172a",
    weight: 2.5,
    fillOpacity: 1
  }).addTo(map);

  const panel = document.getElementById("inspector-punto");
  panel.classList.remove("oculto");
  panel.innerHTML = `
    <div class="modal-header">
      <span class="modal-titulo">${escapeHTML(nombreConAltura)}</span>
      <button class="btn-close" type="button" data-accion="cerrarInspector">Cerrar</button>
    </div>
    <div class="burbuja-metricas">
      <div class="metrica-box"><span class="metrica-valor">${pctSombra}%</span><span class="metrica-label">Sombra</span></div>
      <div class="metrica-box"><span class="metrica-valor">~${tempEst}°C</span><span class="metrica-label">Temp. est.</span></div>
      <div class="metrica-box"><span class="metrica-valor">${escapeHTML(evalTramo.categoria)}</span><span class="metrica-label">Agua</span></div>
    </div>
    <div class="acciones-ab-rapidas">
      <button class="btn-ab-punto origen" type="button" id="btn-insp-origen">Salir desde aca</button>
      <button class="btn-ab-punto destino" type="button" id="btn-insp-destino">Ir hasta aca</button>
    </div>
    <div class="acciones-reporte">
      <button class="btn-reporte" type="button" data-accion="reportarCuadra" data-args='["${idSeguro}", 0.15]'>Menos sombra</button>
      <button class="btn-reporte" type="button" data-accion="reportarCuadra" data-args='["${idSeguro}", 0.88]'>Mas arboles</button>
    </div>
    <button class="btn-whatsapp" type="button" id="btn-insp-agua" style="background:#0284c7;color:#ffffff;margin-top:8px;">
      Reportar calle anegada aca
    </button>
  `;

  document.getElementById("btn-insp-origen").onclick = () => usarPuntoComoOrigen(nombreConAltura, puntoExacto[0], puntoExacto[1], arista);
  document.getElementById("btn-insp-destino").onclick = () => usarPuntoComoDestino(nombreConAltura, puntoExacto[0], puntoExacto[1], arista);
  document.getElementById("btn-insp-agua").onclick = () => {
    document.getElementById("input-dir-agua").value = nombreConAltura;
    document.getElementById("modal-reporte-agua").classList.remove("oculto");
    cerrarInspector();
  };
}

window.usarPuntoComoOrigen = function (nombre, lat, lon, arista = null) {
  detenerSeguimientoGPS();
  establecerOrigen(nombre, lat, lon, arista);
  cerrarInspector();
  if (destinoObj) calcularYRutar(true);
  else {
    activarModoSeleccionMapa("destino");
    mostrarToast("Salida fijada. Ahora toca tu destino.");
  }
};

window.usarPuntoComoDestino = function (nombre, lat, lon, arista = null) {
  establecerDestino(nombre, lat, lon, arista);
  cerrarInspector();
  if (!origenObj) {
    iniciarGPSVivo(true, () => {
      if (!origenObj) {
        activarModoSeleccionMapa("origen");
        mostrarToast("Destino fijado. Toca en el mapa tu punto de salida.");
      }
    });
  } else {
    calcularYRutar(true);
  }
};

window.cerrarInspector = function () {
  document.getElementById("inspector-punto").classList.add("oculto");
  if (marcadorInspeccion) {
    map.removeLayer(marcadorInspeccion);
    marcadorInspeccion = null;
  }
};

window.reportarCuadra = function (idArista, valorPercibido) {
  exigirVecinoVerificado(async () => {
    const horaCliente = new Date().toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" });
    try {
      const res = await fetchAutenticado(`${API_BASE}/api/reportes/sombra`, {
        method: "POST",
        body: JSON.stringify({ arista_id: idArista, valor: valorPercibido, hora_cliente: horaCliente })
      });
      if (!res.ok) {
        mostrarToast(await extraerDetalleError(res, "No se pudo guardar el reporte."));
        return;
      }
      await sincronizarDesdeServidor();
    } catch (e) {
      mostrarToast(e.message);
      return;
    }
    construirGrafoYCapas();
    cerrarInspector();
    if (origenObj && destinoObj) calcularYRutar(false);
    mostrarToast("Aporte de sombra guardado.");
  });
};

function marcarOnboardingCompletado() {
  localStorage.setItem("sendaverde_onboarding_done", "1");
  document.getElementById("banner-onboarding")?.classList.add("oculto");
}

function establecerOrigen(nombre, lat, lon, arista = null) {
  const snap = arista ? { arista, puntoProyectado: [lat, lon] } : aristaMasCercana([lat, lon]);
  origenObj = { nombre, lat, lon, arista: snap.arista || null, puntoCalle: snap.puntoProyectado || [lat, lon] };
  document.getElementById("input-origen").value = nombre;
  marcarOnboardingCompletado();

  if (!marcadorOrigen) {
    marcadorOrigen = L.circleMarker([lat, lon], {
      renderer: renderizadorCanvas,
      radius: 9,
      fillColor: "#059669",
      color: "#ffffff",
      weight: 3,
      fillOpacity: 1
    }).addTo(map);
  } else {
    marcadorOrigen.setLatLng([lat, lon]);
  }
  marcadorOrigen.bindPopup(`Salida (A): ${escapeHTML(nombre)}`);
}

function establecerDestino(nombre, lat, lon, arista = null) {
  const snap = arista ? { arista, puntoProyectado: [lat, lon] } : aristaMasCercana([lat, lon]);
  destinoObj = { nombre, lat, lon, arista: snap.arista || null, puntoCalle: snap.puntoProyectado || [lat, lon] };
  document.getElementById("input-destino").value = nombre;
  marcarOnboardingCompletado();

  if (!marcadorDestino) {
    marcadorDestino = L.circleMarker([lat, lon], {
      renderer: renderizadorCanvas,
      radius: 9,
      fillColor: "#dc2626",
      color: "#ffffff",
      weight: 3,
      fillOpacity: 1
    }).addTo(map);
  } else {
    marcadorDestino.setLatLng([lat, lon]);
  }
  marcadorDestino.bindPopup(`Destino (B): ${escapeHTML(nombre)}`);
}

// --- GPS EN VIVO ---
function iniciarGPSVivo(recalcular, callbackPrimerFijo) {
  if (!navigator.geolocation) {
    if (callbackPrimerFijo) callbackPrimerFijo();
    return;
  }
  detenerSeguimientoGPS();
  let primerFix = true;

  gpsWatchId = navigator.geolocation.watchPosition(
    (pos) => {
      const lat = pos.coords.latitude;
      const lon = pos.coords.longitude;
      document.getElementById("btn-gps-origen").classList.add("gps-activo");
      establecerOrigen("Mi ubicacion (GPS)", lat, lon);
      if (marcadorOrigen) marcadorOrigen.setStyle({ fillColor: "#0284c7", color: "#ffffff" });

      if (primerFix) {
        primerFix = false;
        ultimaPosGpsRecalculo = [lat, lon];
        map.panTo([lat, lon]);
        if (recalcular && destinoObj) calcularYRutar(true);
        if (callbackPrimerFijo) callbackPrimerFijo();
      } else if (destinoObj && ultimaPosGpsRecalculo && distanciaHaversine(ultimaPosGpsRecalculo, [lat, lon]) >= 18) {
        ultimaPosGpsRecalculo = [lat, lon];
        calcularYRutar(false);
      }
    },
    () => {
      detenerSeguimientoGPS();
      if (primerFix) {
        primerFix = false;
        if (callbackPrimerFijo) callbackPrimerFijo();
      }
    },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 8000 }
  );
}

function detenerSeguimientoGPS() {
  if (gpsWatchId !== null && navigator.geolocation) {
    navigator.geolocation.clearWatch(gpsWatchId);
    gpsWatchId = null;
  }
  document.getElementById("btn-gps-origen")?.classList.remove("gps-activo");
  marcadorOrigen?.setStyle({ fillColor: "#059669", color: "#ffffff" });
}
