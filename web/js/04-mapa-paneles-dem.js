function activarModoSeleccionMapa(modo) {
  seleccionandoEnMapa = modo;
  const banner = document.getElementById("banner-seleccion-mapa");
  const textoEl = document.getElementById("texto-seleccion-mapa");
  const mapEl = document.getElementById("map");

  document.getElementById("btn-mapa-origen").classList.toggle("esperando", modo === "origen");
  document.getElementById("btn-mapa-destino").classList.toggle("esperando", modo === "destino");
  document.getElementById("btn-mapa-agua").classList.toggle("esperando", modo === "agua");

  if (!modo) {
    banner.classList.add("oculto");
    mapEl.classList.remove("modo-seleccion");
    return;
  }

  const etiquetas = {
    origen: "Toca en el mapa la altura exacta de salida (Origen A)",
    destino: "Toca en el mapa la altura exacta de llegada (Destino B)",
    agua: "Toca en el mapa la calle donde hay agua acumulada"
  };

  textoEl.textContent = etiquetas[modo] || "Toca un punto exacto en el mapa";
  banner.classList.remove("oculto");
  mapEl.classList.add("modo-seleccion");
}

async function sincronizarDesdeServidor() {
  try {
    const res = await fetch(`${API_BASE}/api/estado?_t=${Date.now()}`);
    if (!res.ok) return;
    const data = await res.json();

    reportesVecinos = data.reportesVecinos || {};
    reportesSombraMeta = data.reportesSombraMeta || {};
    reportesClimaComercios = data.reportesClimaComercios || {};
    reportesAnegamientosActivos = data.reportesAnegamientosActivos || [];
    historialAnegamientos = data.historialAnegamientos || {};

    localStorage.setItem("sendaverde_reportes", JSON.stringify(reportesVecinos));
    localStorage.setItem("sendaverde_reportes_meta", JSON.stringify(reportesSombraMeta));
    localStorage.setItem("sendaverde_clima_comercios", JSON.stringify(reportesClimaComercios));
    localStorage.setItem("sendaverde_agua_activos", JSON.stringify(reportesAnegamientosActivos));
    localStorage.setItem("sendaverde_agua_historial", JSON.stringify(historialAnegamientos));
  } catch (_) {}
}

function iniciarMapa() {
  // 4. Renderizador Canvas compartido para alto rendimiento en moviles
  renderizadorCanvas = L.canvas({ padding: 0.35 });

  map = L.map("map", {
    renderer: renderizadorCanvas,
    preferCanvas: true,
    zoomControl: false,
    maxZoom: 19,
    rotate: true,
    touchRotate: true,
    rotateControl: false,
    bearing: 0
  }).setView([-35.4889, -62.9764], 15);

  L.control.zoom({ position: "topright" }).addTo(map);

  capaSatelite = L.tileLayer(
    "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    { attribution: "Imagenes &copy; Esri / Maxar", maxNativeZoom: 17, maxZoom: 19 }
  ).addTo(map);

  capaEtiquetasSat = L.tileLayer(
    "https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}",
    { maxNativeZoom: 17, maxZoom: 19, opacity: 0.85 }
  ).addTo(map);

  capaRedCompletaGroup = L.layerGroup().addTo(map);
  capaAnegamientosGroup = L.layerGroup().addTo(map);
  capaComerciosGroup = L.layerGroup().addTo(map);
  capaRefugiosGroup = L.layerGroup().addTo(map);
  capaRutaGroup = L.layerGroup().addTo(map);

  actualizarClaseZoom();
  map.on("zoomend", () => {
    actualizarVisibilidadComercios();
    actualizarClaseZoom();
  });
  map.on("rotate", actualizarBrujulaVisual);
}

function actualizarClaseZoom() {
  if (!map) return;
  document.body.classList.toggle("zoom-cercano", map.getZoom() >= 15);
}

function actualizarBrujulaVisual() {
  if (!map || typeof map.getBearing !== "function") return;
  const bearing = map.getBearing() || 0;
  const dial = document.getElementById("brujula-dial");
  if (dial) {
    dial.style.transform = `rotate(${-bearing}deg)`;
  }
}

// --- 1. BARRA DE ESTADO COMPACTA ---
function actualizarBarraEstadoCompacta() {
  const el = document.getElementById("texto-estado-resumen");
  if (!el) return;
  const tempTxt = `${Math.round(tempAmbienteReal)}°`;
  const alertaTxt = alertaSMNActiva?.texto ? alertaSMNActiva.texto : "sin avisos";
  el.textContent = `${tempTxt} · ${alertaTxt}`;
}

window.cerrarPanelAjustes = function () {
  document.getElementById("panel-ajustes")?.classList.add("oculto");
};

// --- 5. TARJETA "HOY EN AMERICA" ---
function renderizarTarjetaHoyAmerica() {
  const resumenEl = document.getElementById("hoy-resumen-linea");
  const fraseEl = document.getElementById("hoy-frase-concreta");
  if (!resumenEl || !fraseEl) return;

  const tempRed = Math.round(tempAmbienteReal);
  const alertaStr =
    alertaSMNActiva && alertaSMNActiva.nivel !== "ninguna"
      ? alertaSMNActiva.texto
      : "Sin avisos";

  resumenEl.textContent = `${tempRed}° · Pico de sol 13:15 h · ${alertaStr}`;

  if (Math.max(tempAmbienteReal, termicaReal) >= 27) {
    fraseEl.textContent = "Hoy 12 a 17 h calor fuerte: busca veredas con sombra, lleva agua y evita el sol directo.";
  } else {
    fraseEl.textContent = "Jornada templada en America; elegi calles arboladas o tu camino mas directo.";
  }
}

// --- 6. RESUMEN SEMANAL PARA EL PUEBLO ---
window.cerrarResumenSemanal = function () {
  document.getElementById("modal-resumen-semanal")?.classList.add("oculto");
};

function renderizarResumenSemanal() {
  const ulReportadas = document.getElementById("lista-semanal-reportadas");
  const ulSinSombra = document.getElementById("lista-semanal-sinsombra");
  if (!ulReportadas || !ulSinSombra) return;

  const aristas = grafo?.aristas || [];
  const porId = new Map(aristas.map((a) => [a.id, a]));

  const topReportadas = Object.entries(historialAnegamientos || {})
    .map(([id, cant]) => ({
      nombre: porId.get(id)?.n || id,
      cant: Number(cant || 0)
    }))
    .filter((x) => x.cant > 0)
    .sort((a, b) => b.cant - a.cant)
    .slice(0, 5);

  ulReportadas.innerHTML =
    topReportadas.length > 0
      ? topReportadas
          .map((item) => `<li><strong>${escapeHTML(item.nombre)}</strong> (${item.cant} reportes)</li>`)
          .join("")
      : "<li>Sin reportes registrados aun.</li>";

  const sinSombra = [...aristas]
    .filter((a) => a.n && a.n !== "Sendero / Calle")
    .map((a) => ({
      nombre: a.n,
      sombra: calcularSombraArborea(a)
    }))
    .sort((a, b) => a.sombra - b.sombra)
    .slice(0, 5);

  ulSinSombra.innerHTML =
    sinSombra.length > 0
      ? sinSombra
          .map((item) => `<li><strong>${escapeHTML(item.nombre)}</strong> (sombra ${describirSombra(Math.round(item.sombra * 100))})</li>`)
          .join("")
      : "<li>Sin datos de sombra cargados.</li>";
}

// --- HELPERS DE RIESGO DEM ---
function obtenerInfoDEMArista(arista) {
  const nivel = arista?.nivel_dem || null;
  const riesgoRaw =
    arista?.riesgo_dem !== undefined && arista?.riesgo_dem !== null
      ? Number(arista.riesgo_dem)
      : arista?.riesgo_agua !== undefined && arista?.riesgo_agua !== null
        ? Number(arista.riesgo_agua)
        : null;

  const sinDato = nivel === "sin_dato" || riesgoRaw === null || !Number.isFinite(riesgoRaw);
  const valor = sinDato ? 0 : Math.max(0, Math.min(1, riesgoRaw));

  let categoria = "improbable";
  let etiqueta = "Relieve normal";
  if (sinDato) {
    categoria = "sin_dato";
    etiqueta = "Sin dato DEM";
  } else if (nivel === "zona_baja_orientativa" || valor >= 0.75) {
    categoria = "posible";
    etiqueta = "Posible zona baja (orientativa)";
  } else if (nivel === "zona_baja_moderada" || valor >= 0.5) {
    categoria = "posible";
    etiqueta = "Posible zona baja moderada";
  }

  return {
    valor,
    sinDato,
    categoria,
    nivel: nivel || (sinDato ? "sin_dato" : "normal"),
    etiqueta
  };
}

function evaluarCategoriaAnegamientoTramo(arista, vecesReportada, reporteActivo) {
  const demInfo = obtenerInfoDEMArista(arista);
  const tierra = esSuperficieTierra(arista);
  const lluviaSignificativa = precip1hMm >= 2.0 || precip24hMm >= 10.0;
  const razones = [];

  if (reporteActivo) {
    razones.push(`reporte activo (${NIVELES_AGUA[reporteActivo.nivelAgua] || "agua acumulada"})`);
  }
  if (vecesReportada >= 2) {
    razones.push(`${vecesReportada} reportes previos`);
  } else if (vecesReportada === 1) {
    razones.push("1 reporte previo");
  }
  if (!demInfo.sinDato && demInfo.categoria === "posible") {
    razones.push("cota relativa baja (orientativa)");
  }
  if (tierra && lluviaSignificativa) {
    razones.push("calle de tierra con lluvia");
  }

  let categoria = "improbable";
  if (reporteActivo && formatearRespaldoVecinos(reporteActivo) !== "sin confirmar") {
    categoria = "probable";
  } else if (reporteActivo || vecesReportada >= 3 || (!demInfo.sinDato && demInfo.categoria === "posible" && lluviaSignificativa)) {
    categoria = "posible";
  } else if (demInfo.sinDato && vecesReportada === 0) {
    categoria = "sin dato";
  }

  if (razones.length === 0) {
    razones.push("sin reportes ni señal de zona baja");
  }

  return { categoria, razones, demInfo };
}

function registrarSnapshotTormenta(lluvia1h, lluvia24h, cantidadPredichas, cantidadReportadas) {
  if (lluvia1h < 1.0 && lluvia24h < 5.0 && cantidadReportadas === 0) return;
  historialTormentasLocal.push({
    ts: Date.now(),
    lluvia_1h_mm: Number(lluvia1h.toFixed(1)),
    lluvia_24h_mm: Number(lluvia24h.toFixed(1)),
    predichas_posibles_o_probables: cantidadPredichas,
    reportes_vecinales_activos: cantidadReportadas
  });
  if (historialTormentasLocal.length > 120) {
    historialTormentasLocal = historialTormentasLocal.slice(-120);
  }
  localStorage.setItem("sendaverde_tormentas_log", JSON.stringify(historialTormentasLocal));
}
