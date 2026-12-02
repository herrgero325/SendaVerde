let map;
let capaSatelite, capaEtiquetasSat;
let capaRedCompletaGroup, capaAnegamientosGroup, capaComerciosGroup, capaRefugiosGroup, capaRutaGroup;
let grafo = null;
let refugios = [];
let comercios = [];
let catalogoBuscable = [];
let adyacencia = {};
let callesIndexadas = new Map();

let modoRuta = "sombra";
let modoVisualCalles = "sombra";
let mostrarRedCompleta = true;
let mostrarAnegamientos = true;
let forzarVistaNocturna = null;
let seleccionandoEnMapa = null; // "origen" | "destino" | "agua" | null
let filtroRapidoActivo = null; // "agua" | "aire" | null
let categoriaFeedbackActiva = "sugerencia"; // "sugerencia" | "error" | "comentario"

let origenObj = null;
let destinoObj = null;
let marcadorOrigen = null;
let marcadorDestino = null;
let marcadorInspeccion = null;

// GPS en vivo
let gpsWatchId = null;
let ultimaPosGpsRecalculo = null;

// Pasos de navegacion activa
let pasosRutaActivos = [];
let listaPasosExpandida = false;

// Clima real y lluvia acumulada (Open-Meteo)
let tempAmbienteReal = 22.0;
let termicaReal = 22.0;
let weatherCodeReal = 0;
let esDiaMeteorologico = 1;
let precip1hMm = 0.0;
let precip24hMm = 0.0;
let alertaSMNActiva = { nivel: "ninguna", texto: "Sin alerta registrada" };
let estadoSolar = { elevacion: 45, azimut: 0, esDeNocheReal: false, modoEfectivoNoche: false, texto: "" };

// Sesion autenticada con token Bearer real y username
let usuarioVecino = JSON.parse(localStorage.getItem("sendaverde_usuario") || "null");
if (usuarioVecino && !usuarioVecino.token) {
  usuarioVecino = null;
  localStorage.removeItem("sendaverde_usuario");
}
let modoAuthModal = "login"; // "login" | "register" | "verify"
let emailPendienteOTP = "";
let accionPendienteTrasLogin = null;

let reportesVecinos = JSON.parse(localStorage.getItem("sendaverde_reportes") || "{}");
let reportesSombraMeta = JSON.parse(localStorage.getItem("sendaverde_reportes_meta") || "{}");
let reportesClimaComercios = JSON.parse(localStorage.getItem("sendaverde_clima_comercios") || "{}");
let reportesAnegamientosActivos = JSON.parse(localStorage.getItem("sendaverde_agua_activos") || "[]");
let historialAnegamientos = JSON.parse(localStorage.getItem("sendaverde_agua_historial") || "{}");
let historialTormentasLocal = JSON.parse(localStorage.getItem("sendaverde_tormentas_log") || "[]");

const DURACION_ANEGAMIENTO_MS = 30 * 60 * 1000;
const BOUNDS_AMERICA = { minLat: -35.53, maxLat: -35.45, minLon: -63.03, maxLon: -62.92 };
const CACHE_OFFLINE_NAME = "sendaverde-offline-v44";

const NIVELES_AGUA = {
  cubre_cordon: "Cubre el cordon",
  pasa_tobillo: "Pasa el tobillo",
  no_cruza_pie: "No se cruza a pie",
  no_pasa_auto: "No pasa un auto"
};

const API_BASE =
  window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1"
    ? ""
    : "https://sendaverde-api.onrender.com";

let toastTimer = null;

// --- UTILIDADES DE SEGURIDAD, TEXTO Y ESTRUCTURAS ---
function escapeHTML(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function normalizarTexto(str) {
  return String(str || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function sanitizarUrlExterna(url) {
  try {
    const u = new URL(url);
    if (u.protocol === "https:" || u.protocol === "http:") return u.href;
  } catch (_) {}
  return "#";
}

function dentroDeAmerica(lat, lon) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= BOUNDS_AMERICA.minLat &&
    lat <= BOUNDS_AMERICA.maxLat &&
    lon >= BOUNDS_AMERICA.minLon &&
    lon <= BOUNDS_AMERICA.maxLon
  );
}

function redondearA05(valor) {
  return (Math.round(valor * 2) / 2).toFixed(1);
}

function formatearEdadReporte(ts) {
  if (!ts || !Number.isFinite(Number(ts))) return "hace instantes";
  const mins = Math.max(0, Math.round((Date.now() - Number(ts)) / 60000));
  if (mins < 1) return "hace menos de 1 min";
  if (mins < 60) return `hace ${mins} min`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `hace ${hrs} h ${rem} min` : `hace ${hrs} h`;
}

function formatearRespaldoVecinos(reporte) {
  const vecinosCount = Array.isArray(reporte?.confirmaciones_usuarios)
    ? reporte.confirmaciones_usuarios.length
    : Number(reporte?.respaldo_vecinos ?? reporte?.confirmaciones ?? 1);
  if (vecinosCount >= 2) {
    return `${vecinosCount} vecinos`;
  }
  return "sin confirmar";
}

function esSuperficieTierra(arista) {
  const sup = normalizarTexto(arista?.surface || arista?.superficie || "");
  if (!sup) return false;
  return (
    sup.includes("unpaved") ||
    sup.includes("dirt") ||
    sup.includes("gravel") ||
    sup.includes("earth") ||
    sup.includes("mud") ||
    sup.includes("sand") ||
    sup.includes("tierra") ||
    sup.includes("ripio")
  );
}

class MinHeap {
  constructor() {
    this.heap = [];
  }
  get size() {
    return this.heap.length;
  }
  push(node, priority) {
    this.heap.push({ node, priority });
    this._bubbleUp(this.heap.length - 1);
  }
  pop() {
    if (this.heap.length === 0) return null;
    const min = this.heap[0];
    const end = this.heap.pop();
    if (this.heap.length > 0) {
      this.heap[0] = end;
      this._sinkDown(0);
    }
    return min;
  }
  _bubbleUp(idx) {
    const element = this.heap[idx];
    while (idx > 0) {
      const parentIdx = (idx - 1) >> 1;
      const parent = this.heap[parentIdx];
      if (element.priority >= parent.priority) break;
      this.heap[parentIdx] = element;
      this.heap[idx] = parent;
      idx = parentIdx;
    }
  }
  _sinkDown(idx) {
    const length = this.heap.length;
    const element = this.heap[idx];
    while (true) {
      const leftIdx = (idx << 1) + 1;
      const rightIdx = leftIdx + 1;
      let swap = null;
      if (leftIdx < length && this.heap[leftIdx].priority < element.priority) {
        swap = leftIdx;
      }
      if (
        rightIdx < length &&
        this.heap[rightIdx].priority < (swap === null ? element.priority : this.heap[leftIdx].priority)
      ) {
        swap = rightIdx;
      }
      if (swap === null) break;
      this.heap[idx] = this.heap[swap];
      this.heap[swap] = element;
      idx = swap;
    }
  }
}

function mostrarToast(texto, duracionMs = 3800) {
  const el = document.getElementById("toast-mensaje");
  if (!el) return;
  el.textContent = texto;
  el.classList.remove("oculto");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.add("oculto");
  }, duracionMs);
}

async function extraerDetalleError(res, fallback) {
  try {
    const data = await res.json();
    if (data && typeof data.detail === "string" && data.detail.trim()) {
      return data.detail.trim();
    }
    if (data && Array.isArray(data.detail) && data.detail.length > 0) {
      const primerMsg = data.detail[0]?.msg;
      if (primerMsg) return String(primerMsg);
    }
  } catch (_) {}
  return fallback;
}

async function fetchAutenticado(url, options = {}) {
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {})
  };
  if (usuarioVecino && usuarioVecino.token) {
    headers["Authorization"] = `Bearer ${usuarioVecino.token}`;
  }
  const res = await fetch(url, { ...options, headers });
  if (res.status === 401) {
    usuarioVecino = null;
    localStorage.removeItem("sendaverde_usuario");
    actualizarUIUsuario();
    abrirModalLogin();
    throw new Error("Sesion vencida o no iniciada.");
  }
  return res;
}

async function validarSesionGuardada() {
  if (!usuarioVecino || !usuarioVecino.token || !navigator.onLine) return;
  try {
    const res = await fetch(`${API_BASE}/api/auth/me`, {
      headers: { Authorization: `Bearer ${usuarioVecino.token}` }
    });
    if (res.status === 401) {
      usuarioVecino = null;
      localStorage.removeItem("sendaverde_usuario");
      actualizarUIUsuario();
      return;
    }
    if (res.ok) {
      const data = await res.json();
      if (data && data.email) {
        usuarioVecino = {
          ...usuarioVecino,
          email: data.email,
          username: data.username || usuarioVecino.username
        };
        localStorage.setItem("sendaverde_usuario", JSON.stringify(usuarioVecino));
        actualizarUIUsuario();
      }
    }
  } catch (_) {}
}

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
  } catch (_) {
    // Mantiene el ultimo estado cacheado en localStorage si no hay red
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  await prepararRespaldoOffline();
  if (localStorage.getItem("sendaverde_onboarding_done") === "1") {
    const ob = document.getElementById("banner-onboarding");
    if (ob) ob.classList.add("oculto");
  }

  iniciarMapa();
  actualizarUIUsuario();
  validarSesionGuardada();
  actualizarEstadoSolarYAlertas();
  await obtenerClimaRealAmerica();
  await cargarDatos();
  configurarEventos();
  aplicarParametrosURL();
  verificarExpiracionAnegamientos();
  cargarNoticiasClimaticasArgentina();

  setInterval(async () => {
    await sincronizarDesdeServidor();
    actualizarEstadoSolarYAlertas();
    verificarExpiracionAnegamientos();
    construirGrafoYCapas();
    dibujarComercios();
    dibujarCapaAnegamientos();
    dibujarRefugiosAbiertos();
    if (origenObj && destinoObj) calcularYRutar(false);
  }, 60 * 1000);

  setInterval(async () => {
    await obtenerClimaRealAmerica();
    cargarNoticiasClimaticasArgentina();
  }, 5 * 60 * 1000);
});

async function prepararRespaldoOffline() {
  if ("serviceWorker" in navigator) {
    try {
      await navigator.serviceWorker.register("sw.js?v=44");
    } catch (_) {}
  }
  if ("caches" in window) {
    try {
      const cache = await caches.open(CACHE_OFFLINE_NAME);
      await cache.addAll([
        "./",
        "./index.html?v=44",
        "./style.css?v=44",
        "./app.js?v=44",
        "./grafo_america.json?v=44",
        "./refugios.json?v=44",
        "./comercios.json?v=44"
      ]);
    } catch (_) {}
  }
}

function iniciarMapa() {
  map = L.map("map", {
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
  const cercano = map.getZoom() >= 15;
  document.body.classList.toggle("zoom-cercano", cercano);
}

function actualizarBrujulaVisual() {
  if (!map || typeof map.getBearing !== "function") return;
  const bearing = map.getBearing() || 0;
  const dial = document.getElementById("brujula-dial");
  if (dial) {
    dial.style.transform = `rotate(${-bearing}deg)`;
  }
}

// --- HELPERS DE RIESGO DEM (SIN FALSA PRECISION) ---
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

// --- GEOMETRIA DE CALLES, PROYECCION EXACTA Y NUMERACION POR ALTURA ---
function proyectarPuntoEnSegmento([py, px], [ay, ax], [by, bx]) {
  const dx = bx - ax;
  const dy = by - ay;
  if (dx === 0 && dy === 0) {
    return {
      punto: [ay, ax],
      t: 0,
      distancia: distanciaHaversine([py, px], [ay, ax])
    };
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  const proy = [ay + t * dy, ax + t * dx];
  return {
    punto: proy,
    t,
    distancia: distanciaHaversine([py, px], proy)
  };
}

function aristaMasCercana(coords) {
  if (!grafo) return { arista: null, distancia: Infinity, puntoProyectado: coords, distanciaDesdeInicioTramo: 0 };
  let mejor = null;
  let minD = Infinity;
  let mejorPunto = coords;
  let distRecorridaMejor = 0;

  for (const a of grafo.aristas) {
    let acumulado = 0;
    for (let i = 0; i < a.c.length - 1; i++) {
      const segLen = distanciaHaversine(a.c[i], a.c[i + 1]);
      const res = proyectarPuntoEnSegmento(coords, a.c[i], a.c[i + 1]);
      if (res.distancia < minD) {
        minD = res.distancia;
        mejor = a;
        mejorPunto = res.punto;
        distRecorridaMejor = acumulado + res.t * segLen;
      }
      acumulado += segLen;
    }
  }

  return {
    arista: mejor,
    distancia: minD,
    puntoProyectado: mejorPunto,
    distanciaDesdeInicioTramo: distRecorridaMejor
  };
}

function indexarCallesPorEje() {
  callesIndexadas.clear();
  if (!grafo || !grafo.aristas) return;

  const grupos = new Map();
  for (const a of grafo.aristas) {
    if (!a.n || a.n === "Sendero / Calle") continue;
    const key = normalizarTexto(a.n);
    if (!grupos.has(key)) {
      grupos.set(key, { nombreOriginal: a.n, tramos: [] });
    }
    grupos.get(key).tramos.push(a);
  }

  grupos.forEach((grupo, key) => {
    const tramos = grupo.tramos;
    let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
    for (const t of tramos) {
      for (const [lat, lon] of t.c) {
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
        if (lon < minLon) minLon = lon;
        if (lon > maxLon) maxLon = lon;
      }
    }

    const spanLat = Math.abs(maxLat - minLat);
    const spanLon = Math.abs(maxLon - minLon);
    const esNorteSur = spanLat >= spanLon;

    const tramosOrdenados = tramos.map((t) => {
      const p0 = t.c[0];
      const pN = t.c[t.c.length - 1];
      const debeInvertir = esNorteSur ? p0[0] < pN[0] : p0[1] > pN[1];
      const coordsOrdenadas = debeInvertir ? [...t.c].reverse() : [...t.c];
      let largo = 0;
      for (let i = 0; i < coordsOrdenadas.length - 1; i++) {
        largo += distanciaHaversine(coordsOrdenadas[i], coordsOrdenadas[i + 1]);
      }
      return {
        arista: t,
        coords: coordsOrdenadas,
        largo: Math.max(1, largo),
        inicioCoord: coordsOrdenadas[0]
      };
    });

    tramosOrdenados.sort((a, b) =>
      esNorteSur
        ? b.inicioCoord[0] - a.inicioCoord[0]
        : a.inicioCoord[1] - b.inicioCoord[1]
    );

    let acumulado = 0;
    for (const item of tramosOrdenados) {
      item.inicioMetros = acumulado;
      item.finMetros = acumulado + item.largo;
      acumulado += item.largo;
    }

    callesIndexadas.set(key, {
      nombre: grupo.nombreOriginal,
      tramos: tramosOrdenados,
      largoTotal: Math.max(1, acumulado)
    });
  });
}

function obtenerPuntoEnCallePorAltura(calleInfo, altura) {
  const largoTotal = calleInfo.largoTotal;
  let metrosObjetivo = altura * 1.08;
  if (metrosObjetivo > largoTotal) {
    const alturaMaxEstimada = Math.max(100, Math.round(largoTotal / 1.08));
    metrosObjetivo = Math.min(largoTotal, (altura / alturaMaxEstimada) * largoTotal);
  }
  metrosObjetivo = Math.max(0, Math.min(largoTotal, metrosObjetivo));

  const tramo =
    calleInfo.tramos.find((t) => metrosObjetivo >= t.inicioMetros && metrosObjetivo <= t.finMetros) ||
    calleInfo.tramos[calleInfo.tramos.length - 1];

  const offsetLocal = Math.max(0, metrosObjetivo - tramo.inicioMetros);
  let recorrido = 0;
  for (let i = 0; i < tramo.coords.length - 1; i++) {
    const segLen = distanciaHaversine(tramo.coords[i], tramo.coords[i + 1]);
    if (recorrido + segLen >= offsetLocal || i === tramo.coords.length - 2) {
      const f = segLen > 0 ? Math.max(0, Math.min(1, (offsetLocal - recorrido) / segLen)) : 0;
      const lat = tramo.coords[i][0] + f * (tramo.coords[i + 1][0] - tramo.coords[i][0]);
      const lon = tramo.coords[i][1] + f * (tramo.coords[i + 1][1] - tramo.coords[i][1]);
      return { lat, lon, arista: tramo.arista };
    }
    recorrido += segLen;
  }

  const ultimo = tramo.coords[tramo.coords.length - 1];
  return { lat: ultimo[0], lon: ultimo[1], arista: tramo.arista };
}

function estimarAlturaEnPunto(arista, puntoProyectado) {
  if (!arista || !arista.n) return null;
  const info = callesIndexadas.get(normalizarTexto(arista.n));
  if (!info) return null;

  for (const t of info.tramos) {
    if (t.arista.id === arista.id) {
      let acc = t.inicioMetros;
      for (let i = 0; i < t.coords.length - 1; i++) {
        const res = proyectarPuntoEnSegmento(puntoProyectado, t.coords[i], t.coords[i + 1]);
        const segLen = distanciaHaversine(t.coords[i], t.coords[i + 1]);
        if (res.distancia < 35) {
          const metrosAqui = acc + res.t * segLen;
          const alturaEst = Math.max(1, Math.round(metrosAqui / 1.08));
          return alturaEst;
        }
        acc += segLen;
      }
    }
  }
  return null;
}

// --- DEEP LINKING POR URL ---
function aplicarParametrosURL() {
  const params = new URLSearchParams(window.location.search);
  const oParam = params.get("o");
  const dParam = params.get("d");
  const mParam = params.get("m");

  if (mParam && ["sombra", "fresca", "directa"].includes(mParam)) {
    modoRuta = mParam;
    document.querySelectorAll(".mode-pill").forEach((b) => {
      b.classList.toggle("activo", b.dataset.modo === mParam);
    });
  }

  const parseCoord = (raw) => {
    if (!raw) return null;
    const partes = raw.split(",").map(Number);
    if (partes.length === 2 && dentroDeAmerica(partes[0], partes[1])) {
      return partes;
    }
    return null;
  };

  const cOrigen = parseCoord(oParam);
  const cDestino = parseCoord(dParam);

  if (cOrigen) {
    const { arista, distancia, puntoProyectado } = aristaMasCercana(cOrigen);
    const nomO = arista && distancia < 70 ? arista.n : "Salida compartida";
    establecerOrigen(nomO, puntoProyectado[0], puntoProyectado[1], arista);
  }
  if (cDestino) {
    const { arista, distancia, puntoProyectado } = aristaMasCercana(cDestino);
    const nomD = arista && distancia < 70 ? arista.n : "Destino compartido";
    establecerDestino(nomD, puntoProyectado[0], puntoProyectado[1], arista);
  }

  if (origenObj && destinoObj) {
    calcularYRutar(true);
    mostrarToast("Ruta compartida cargada en el mapa.");
  }
}

function construirUrlCompartible() {
  if (!origenObj || !destinoObj) return window.location.origin + window.location.pathname;
  const base = window.location.origin + window.location.pathname;
  const oStr = `${origenObj.lat.toFixed(5)},${origenObj.lon.toFixed(5)}`;
  const dStr = `${destinoObj.lat.toFixed(5)},${destinoObj.lon.toFixed(5)}`;
  return `${base}?o=${oStr}&d=${dStr}&m=${encodeURIComponent(modoRuta)}`;
}

// --- ALERTAS SMN Y NOTICIAS CLIMATICAS ---
async function actualizarAlertaMeteorologicaAmerica(vientoKmh = 0, probTormentaProxima = false) {
  let detectada = null;

  try {
    const resSMN = await fetch(`${API_BASE}/api/alerta-smn?_t=` + Date.now());
    if (resSMN.ok) {
      const alertas = await resSMN.json();
      if (Array.isArray(alertas) && alertas.length > 0) {
        const relevante =
          alertas.find((al) => {
            const zonasStr = JSON.stringify(al).toLowerCase();
            return (
              zonasStr.includes("rivadavia") ||
              zonasStr.includes("america") ||
              zonasStr.includes("américa") ||
              zonasStr.includes("noroeste de buenos aires") ||
              zonasStr.includes("trenque lauquen") ||
              zonasStr.includes("general villegas") ||
              zonasStr.includes("carlos tejedor") ||
              zonasStr.includes("pellegrini")
            );
          }) || alertas[0];

        if (relevante) {
          const tituloRaw = JSON.stringify(relevante).toLowerCase();
          const lvl = Number(relevante.level || 0);

          let nivel = "amarilla";
          let prefijo = "Alerta amarilla";
          if (tituloRaw.includes("roja") || lvl === 5) {
            nivel = "roja";
            prefijo = "Alerta roja";
          } else if (tituloRaw.includes("naranja") || lvl === 4) {
            nivel = "naranja";
            prefijo = "Alerta naranja";
          }

          let fenomeno = "por tormentas";
          if (tituloRaw.includes("lluvia")) fenomeno = "por lluvias";
          else if (tituloRaw.includes("tormenta")) fenomeno = "por tormentas";
          else if (tituloRaw.includes("viento")) fenomeno = "por vientos";
          else if (tituloRaw.includes("temperatura") || tituloRaw.includes("calor")) fenomeno = "por calor extremo";

          detectada = {
            nivel,
            texto: `${prefijo} ${fenomeno}`
          };
        }
      }
    }
  } catch (_) {}

  if (!detectada) {
    const maxCalor = Math.max(tempAmbienteReal, termicaReal);
    if (weatherCodeReal >= 95 || probTormentaProxima || precip1hMm >= 5.0) {
      detectada = { nivel: "amarilla", texto: "Alerta amarilla por tormentas" };
    } else if (weatherCodeReal === 65 || weatherCodeReal === 82 || precip1hMm >= 2.0) {
      detectada = { nivel: "amarilla", texto: "Alerta amarilla por lluvias" };
    } else if (vientoKmh >= 50) {
      detectada = { nivel: "amarilla", texto: "Alerta amarilla por vientos" };
    } else if (maxCalor >= 35) {
      detectada = { nivel: "amarilla", texto: "Alerta amarilla por calor" };
    } else {
      detectada = { nivel: "ninguna", texto: "Sin alerta registrada" };
    }
  }

  alertaSMNActiva = detectada;

  const badgeEl = document.getElementById("clima-alerta-badge");
  if (badgeEl) {
    badgeEl.textContent = alertaSMNActiva.texto;
    badgeEl.className = "clima-alerta-pill";
    if (alertaSMNActiva.nivel === "amarilla") badgeEl.classList.add("alerta-amarilla");
    else if (alertaSMNActiva.nivel === "naranja") badgeEl.classList.add("alerta-naranja");
    else if (alertaSMNActiva.nivel === "roja") badgeEl.classList.add("alerta-roja");
    else badgeEl.classList.add("sin-alerta");
  }
}

async function cargarNoticiasClimaticasArgentina() {
  const alertaBox = document.getElementById("alerta-regional-box");
  const listaEl = document.getElementById("lista-noticias-clima");

  const lluviaResumen = `Lluvia 1h: ${precip1hMm.toFixed(1)} mm · 24h: ${precip24hMm.toFixed(1)} mm`;
  if (alertaSMNActiva.nivel !== "ninguna") {
    alertaBox.classList.add("alerta-activa");
    alertaBox.innerHTML = `<strong>America - Rivadavia:</strong> ${escapeHTML(alertaSMNActiva.texto)} (${escapeHTML(lluviaResumen)}).`;
  } else {
    alertaBox.classList.remove("alerta-activa");
    alertaBox.innerHTML = `<strong>America - Partido de Rivadavia:</strong> Sin alerta meteorologica activa (${escapeHTML(lluviaResumen)}).`;
  }

  try {
    const resLocal = await fetch(`${API_BASE}/api/alertas-locales?_t=` + Date.now());
    if (resLocal.ok) {
      const itemsLocales = await resLocal.json();
      if (Array.isArray(itemsLocales) && itemsLocales.length > 0) {
        listaEl.innerHTML = itemsLocales
          .slice(0, 5)
          .map((item) => {
            const linkSeguro = sanitizarUrlExterna(item.url || "https://www.smn.gob.ar/alertas");
            return `
              <a class="noticia-item" href="${linkSeguro}" target="_blank" rel="noopener noreferrer">
                <div class="noticia-titulo">${escapeHTML(item.titulo)}</div>
                <div class="noticia-meta">${escapeHTML(item.fuente || "SMN / Fuente local")}</div>
              </a>
            `;
          })
          .join("");
        return;
      }
    }
  } catch (_) {}

  listaEl.innerHTML = `
    <a class="noticia-item" href="https://www.smn.gob.ar/alertas" target="_blank" rel="noopener noreferrer">
      <div class="noticia-titulo">Sistema de Alerta Temprana (SAT) - Servicio Meteorologico Nacional</div>
      <div class="noticia-meta">Consulta el mapa oficial de alertas para Buenos Aires y todo el pais</div>
    </a>
    <a class="noticia-item" href="https://www.smn.gob.ar/pronostico" target="_blank" rel="noopener noreferrer">
      <div class="noticia-titulo">Pronostico y monitoreo de precipitaciones y calor en Argentina</div>
      <div class="noticia-meta">SMN Argentina - Seguimiento de lluvias y temperaturas extremas</div>
    </a>
  `;
}

// --- AUTENTICACION REAL CON USUARIO + EMAIL + CONTRASENA + OTP ---
function actualizarUIUsuario() {
  const btn = document.getElementById("btn-usuario-gmail");
  const label = document.getElementById("label-usuario-btn");
  if (usuarioVecino && usuarioVecino.email && usuarioVecino.token) {
    const nombreVisible = usuarioVecino.username || usuarioVecino.email.split("@")[0];
    if (label) label.textContent = `@${nombreVisible}`;
    btn.classList.add("verificado");
  } else {
    if (label) label.textContent = "Ingresar";
    btn.classList.remove("verificado");
  }
}

function exigirVecinoVerificado(callback) {
  if (usuarioVecino && usuarioVecino.email && usuarioVecino.token) {
    callback();
    return;
  }
  accionPendienteTrasLogin = callback;
  abrirModalLogin();
}

window.cambiarModoAuth = function (nuevoModo) {
  modoAuthModal = nuevoModo;
  abrirModalLogin();
};

function abrirModalLogin() {
  const modal = document.getElementById("modal-login-gmail");
  const zona = document.getElementById("zona-estado-usuario");
  modal.classList.remove("oculto");

  if (usuarioVecino && usuarioVecino.email && usuarioVecino.token) {
    const usr = usuarioVecino.username || usuarioVecino.email.split("@")[0];
    zona.innerHTML = `
      <div style="background:rgba(16,185,129,0.14);border:1.5px solid #10b981;padding:12px;border-radius:12px;font-size:0.86rem;margin-bottom:10px;">
        Sesion verificada como <strong>@${escapeHTML(usr)}</strong><br>
        <span style="font-size:0.78rem;opacity:0.85;">${escapeHTML(usuarioVecino.email)}</span>
      </div>
      <button class="btn-reporte" style="width:100%;" onclick="cerrarSesionVecino()">Cerrar sesion</button>
    `;
    return;
  }

  if (modoAuthModal === "verify") {
    zona.innerHTML = `
      <div style="background:rgba(2,132,199,0.12);border:1.5px solid #0284c7;padding:12px;border-radius:12px;font-size:0.84rem;margin-bottom:10px;">
        Enviamos un codigo de 6 digitos a <strong>${escapeHTML(emailPendienteOTP)}</strong>. Revisa tu bandeja de entrada o correo no deseado.
      </div>
      <div class="input-box modal-input-box">
        <input type="text" id="input-auth-otp" placeholder="Codigo de 6 digitos" inputmode="numeric" maxlength="6" style="letter-spacing:4px;font-weight:800;text-align:center;" />
      </div>
      <button id="btn-submit-otp" class="btn-ir-aqui" style="margin-top:4px;" onclick="verificarCodigoOTP()">
        Confirmar codigo y activar cuenta
      </button>
      <div style="display:flex;justify-content:space-between;gap:8px;margin-top:10px;">
        <button type="button" class="btn-reporte" onclick="reenviarCodigoOTP()">Reenviar codigo</button>
        <button type="button" class="btn-reporte" onclick="cambiarModoAuth('register')">Volver</button>
      </div>
    `;
    return;
  }

  const esRegistro = modoAuthModal === "register";
  zona.innerHTML = `
    <div class="sub-criterio" style="margin-bottom:12px;">
      <button type="button" class="sub-btn ${!esRegistro ? "activo" : ""}" onclick="cambiarModoAuth('login')">Iniciar sesion</button>
      <button type="button" class="sub-btn ${esRegistro ? "activo" : ""}" onclick="cambiarModoAuth('register')">Crear cuenta</button>
    </div>
    ${
      esRegistro
        ? `<div class="input-box modal-input-box">
             <input type="text" id="input-auth-username" placeholder="Nombre de usuario (ej: Juan)" autocomplete="username" maxlength="24" />
           </div>
           <div class="input-box modal-input-box">
             <input type="email" id="input-auth-email" placeholder="tu.correo@gmail.com" autocomplete="email" maxlength="100" />
           </div>`
        : `<div class="input-box modal-input-box">
             <input type="text" id="input-auth-ident" placeholder="Usuario o correo electronico" autocomplete="username" maxlength="100" />
           </div>`
    }
    <div class="input-box modal-input-box">
      <input type="password" id="input-auth-password" placeholder="Contrasena (minimo 6 caracteres)" autocomplete="${esRegistro ? "new-password" : "current-password"}" maxlength="128" />
    </div>
    ${
      esRegistro
        ? `<div class="input-box modal-input-box">
             <input type="password" id="input-auth-password2" placeholder="Repeti tu contrasena" autocomplete="new-password" maxlength="128" />
           </div>`
        : ""
    }
    <button id="btn-submit-auth" class="btn-ir-aqui" style="margin-top:4px;" onclick="enviarFormularioAuth()">
      ${esRegistro ? "Enviar codigo de verificacion" : "Iniciar sesion"}
    </button>
  `;
}

window.enviarFormularioAuth = async function () {
  const password = document.getElementById("input-auth-password")?.value || "";
  if (password.length < 6) {
    mostrarToast("La contrasena debe tener al menos 6 caracteres.");
    return;
  }

  const btn = document.getElementById("btn-submit-auth");
  if (btn) btn.disabled = true;

  try {
    if (modoAuthModal === "register") {
      const username = (document.getElementById("input-auth-username")?.value || "").trim();
      const email = (document.getElementById("input-auth-email")?.value || "").trim().toLowerCase();
      const password2 = document.getElementById("input-auth-password2")?.value || "";

      if (!/^[a-zA-Z0-9_.-]{3,24}$/.test(username)) {
        mostrarToast("El usuario debe tener 3 a 24 caracteres (letras, numeros, punto o guion bajo).");
        if (btn) btn.disabled = false;
        return;
      }
      if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email)) {
        mostrarToast("Ingresa un correo electronico valido.");
        if (btn) btn.disabled = false;
        return;
      }
      if (password !== password2) {
        mostrarToast("Las contrasenas no coinciden.");
        if (btn) btn.disabled = false;
        return;
      }

      const res = await fetch(`${API_BASE}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, email, password })
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        mostrarToast(data.detail || "No se pudo iniciar el registro.");
        if (btn) btn.disabled = false;
        return;
      }

      emailPendienteOTP = data.email;
      modoAuthModal = "verify";
      abrirModalLogin();
      mostrarToast("Codigo enviado. Revisa tu casilla de correo.");
      return;
    }

    const identificador = (document.getElementById("input-auth-ident")?.value || "").trim();
    if (!identificador) {
      mostrarToast("Ingresa tu usuario o correo.");
      if (btn) btn.disabled = false;
      return;
    }

    const res = await fetch(`${API_BASE}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identificador, password })
    });
    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      const detalle = String(data.detail || "");
      if (detalle.startsWith("PENDIENTE_OTP:")) {
        emailPendienteOTP = detalle.split(":")[1];
        modoAuthModal = "verify";
        abrirModalLogin();
        mostrarToast("Tu cuenta aun no esta verificada. Ingresa el codigo o reenvialo.");
        return;
      }
      mostrarToast(detalle || "Credenciales incorrectas.");
      if (btn) btn.disabled = false;
      return;
    }

    usuarioVecino = {
      email: data.email,
      username: data.username,
      token: data.token,
      fecha: Date.now()
    };
    localStorage.setItem("sendaverde_usuario", JSON.stringify(usuarioVecino));
    actualizarUIUsuario();
    cerrarModalLogin();
    mostrarToast(`Bienvenido/a, @${data.username}`);

    if (typeof accionPendienteTrasLogin === "function") {
      const fn = accionPendienteTrasLogin;
      accionPendienteTrasLogin = null;
      fn();
    }
  } catch (_) {
    mostrarToast("Error de conexion con el servidor.");
  } finally {
    if (btn) btn.disabled = false;
  }
};

window.verificarCodigoOTP = async function () {
  const codigo = (document.getElementById("input-auth-otp")?.value || "").trim();
  if (!/^\d{6}$/.test(codigo)) {
    mostrarToast("Ingresa los 6 digitos del codigo recibido por correo.");
    return;
  }

  const btn = document.getElementById("btn-submit-otp");
  if (btn) btn.disabled = true;

  try {
    const res = await fetch(`${API_BASE}/api/auth/verify-otp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: emailPendienteOTP, codigo })
    });
    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      mostrarToast(data.detail || "Codigo invalido.");
      if (btn) btn.disabled = false;
      return;
    }

    usuarioVecino = {
      email: data.email,
      username: data.username,
      token: data.token,
      fecha: Date.now()
    };
    localStorage.setItem("sendaverde_usuario", JSON.stringify(usuarioVecino));
    modoAuthModal = "login";
    actualizarUIUsuario();
    cerrarModalLogin();
    mostrarToast(`Cuenta verificada. Bienvenido/a, @${data.username}`);

    if (typeof accionPendienteTrasLogin === "function") {
      const fn = accionPendienteTrasLogin;
      accionPendienteTrasLogin = null;
      fn();
    }
  } catch (_) {
    mostrarToast("Error al verificar el codigo.");
  } finally {
    if (btn) btn.disabled = false;
  }
};

window.reenviarCodigoOTP = async function () {
  if (!emailPendienteOTP) return;
  try {
    const res = await fetch(`${API_BASE}/api/auth/resend-otp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: emailPendienteOTP })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      mostrarToast(data.detail || "No se pudo reenviar el codigo.");
      return;
    }
    mostrarToast("Nuevo codigo enviado a " + emailPendienteOTP);
  } catch (_) {
    mostrarToast("Error de red al reenviar el codigo.");
  }
};

window.cerrarSesionVecino = function () {
  usuarioVecino = null;
  modoAuthModal = "login";
  localStorage.removeItem("sendaverde_usuario");
  actualizarUIUsuario();
  cerrarModalLogin();
  mostrarToast("Sesion cerrada.");
};

window.cerrarModalLogin = function () {
  document.getElementById("modal-login-gmail").classList.add("oculto");
};

// --- FEEDBACK, SUGERENCIAS Y REPORTE DE ERRORES ---
window.abrirModalFeedback = function () {
  document.getElementById("modal-feedback").classList.remove("oculto");
  const ta = document.getElementById("input-feedback-texto");
  if (ta) ta.focus();
};

window.cerrarModalFeedback = function () {
  document.getElementById("modal-feedback").classList.add("oculto");
};

window.enviarFeedbackVecino = function () {
  const ta = document.getElementById("input-feedback-texto");
  const mensaje = (ta?.value || "").trim();
  if (mensaje.length < 5) {
    mostrarToast("Escribi al menos 5 caracteres para enviar tu mensaje.");
    return;
  }

  exigirVecinoVerificado(async () => {
    const btn = document.getElementById("btn-enviar-feedback");
    if (btn) btn.disabled = true;

    try {
      const res = await fetchAutenticado(`${API_BASE}/api/feedback`, {
        method: "POST",
        body: JSON.stringify({
          categoria: categoriaFeedbackActiva,
          mensaje
        })
      });
      if (!res.ok) {
        const msgErr = await extraerDetalleError(res, "No se pudo enviar el mensaje.");
        mostrarToast(msgErr);
        return;
      }

      if (ta) ta.value = "";
      const cont = document.getElementById("contador-feedback");
      if (cont) cont.textContent = "0 / 500";
      cerrarModalFeedback();
      mostrarToast("Gracias por tu aporte. Lo recibimos correctamente.");
    } catch (e) {
      mostrarToast(e.message || "Error al enviar el comentario.");
    } finally {
      if (btn) btn.disabled = false;
    }
  });
};

// --- CLIMA, LLUVIA ACUMULADA Y ALERTA DE HIDRATACION ---
async function obtenerClimaRealAmerica() {
  let vientoKmh = 0;
  let probTormentaProxima = false;
  try {
    const url =
      "https://api.open-meteo.com/v1/forecast?latitude=-35.4889&longitude=-62.9764" +
      "&current=temperature_2m,apparent_temperature,weather_code,is_day,wind_speed_10m,wind_gusts_10m,precipitation" +
      "&hourly=weather_code,precipitation,precipitation_probability&past_days=1&forecast_hours=4&timezone=America%2FArgentina%2FBuenos_Aires&_t=" +
      Date.now();
    const res = await fetch(url);
    const data = await res.json();
    if (data && data.current) {
      tempAmbienteReal = data.current.temperature_2m;
      termicaReal = data.current.apparent_temperature;
      weatherCodeReal = data.current.weather_code ?? 0;
      esDiaMeteorologico = data.current.is_day ?? 1;
      vientoKmh = Math.max(data.current.wind_speed_10m ?? 0, (data.current.wind_gusts_10m ?? 0) * 0.85);
      if (typeof data.current.precipitation === "number") {
        precip1hMm = Math.max(0, data.current.precipitation);
      }
    }
    if (data && data.hourly && Array.isArray(data.hourly.precipitation)) {
      const horasRain = data.hourly.precipitation.filter((v) => typeof v === "number" && !Number.isNaN(v));
      if (horasRain.length > 0) {
        const ultimas24 = horasRain.slice(-24);
        precip24hMm = ultimas24.reduce((acc, v) => acc + Math.max(0, v), 0);
        const ultima1 = horasRain.slice(-1);
        precip1hMm = Math.max(precip1hMm, ultima1[0] || 0);
      }
    }
    if (data && data.hourly && Array.isArray(data.hourly.weather_code)) {
      probTormentaProxima = data.hourly.weather_code.slice(-4).some((c) => c >= 95 || c === 82);
    }
  } catch (_) {}

  await actualizarAlertaMeteorologicaAmerica(vientoKmh, probTormentaProxima);
  renderizarWidgetClima();
  actualizarEstadoSolarYAlertas();
}

function renderizarWidgetClima() {
  document.getElementById("clima-temp-val").textContent = `${tempAmbienteReal.toFixed(1)}°C`;
  document.getElementById("clima-st-val").textContent = `Sensacion ${termicaReal.toFixed(0)}°C`;

  let colorTermo = "#10b981";
  if (tempAmbienteReal < 14) colorTermo = "#0284c7";
  else if (tempAmbienteReal < 22) colorTermo = "#0891b2";
  else if (tempAmbienteReal < 28) colorTermo = "#d97706";
  else if (tempAmbienteReal < 33) colorTermo = "#ea580c";
  else colorTermo = "#dc2626";

  const pct = Math.max(0.12, Math.min(1, (tempAmbienteReal - 5) / 37));
  const alturaBarra = Math.round(8 + pct * 28);
  const yBarra = 44 - alturaBarra;

  const barra = document.getElementById("termo-barra");
  const bulbo = document.getElementById("termo-bulbo");
  if (barra && bulbo) {
    barra.setAttribute("y", yBarra);
    barra.setAttribute("height", alturaBarra);
    barra.setAttribute("fill", colorTermo);
    bulbo.setAttribute("fill", colorTermo);
  }

  const iconoCont = document.getElementById("clima-icono-svg");
  const descEl = document.getElementById("clima-desc-val");
  const code = weatherCodeReal;

  let svg = "";
  let desc = "Despejado";

  if (code >= 95) {
    desc = `Tormenta (${precip1hMm.toFixed(1)} mm/h)`;
    svg = `<svg width="22" height="22" viewBox="0 0 48 48"><path d="M14 31h20a8 8 0 0 0 1-15.9A11 11 0 0 0 13.5 13 9 9 0 0 0 14 31z" fill="#64748b"/><polygon points="24,29 19,38 24,38 21,46 31,35 26,35" fill="#facc15"/></svg>`;
  } else if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82) || precip1hMm >= 0.5) {
    desc = `Lluvia (${precip1hMm.toFixed(1)} mm/h)`;
    svg = `<svg width="22" height="22" viewBox="0 0 48 48"><path d="M14 29h20a8 8 0 0 0 1-15.9A11 11 0 0 0 13.5 11 9 9 0 0 0 14 29z" fill="#94a3b8"/><line x1="17" y1="33" x2="15" y2="41" stroke="#38bdf8" stroke-width="2.5" stroke-linecap="round"/><line x1="24" y1="33" x2="22" y2="41" stroke="#38bdf8" stroke-width="2.5" stroke-linecap="round"/><line x1="31" y1="33" x2="29" y2="41" stroke="#38bdf8" stroke-width="2.5" stroke-linecap="round"/></svg>`;
  } else if (code === 3 || code === 45 || code === 48) {
    desc = "Nublado";
    svg = `<svg width="22" height="22" viewBox="0 0 48 48"><path d="M13 33h22a8.5 8.5 0 0 0 1-16.9A11.5 11.5 0 0 0 13 14a9.5 9.5 0 0 0 0 19z" fill="#94a3b8"/></svg>`;
  } else if (code === 1 || code === 2) {
    desc = "Algo nublado";
    svg = `<svg width="22" height="22" viewBox="0 0 48 48"><circle cx="18" cy="18" r="8" fill="#f59e0b"/><path d="M16 35h19a7 7 0 0 0 .8-13.9A9.5 9.5 0 0 0 16.5 19 8 8 0 0 0 16 35z" fill="#cbd5e1"/></svg>`;
  } else {
    if (esDiaMeteorologico === 0) {
      desc = "Despejado";
      svg = `<svg width="22" height="22" viewBox="0 0 48 48"><path d="M29 10a13 13 0 1 0 10 21 11 11 0 1 1-10-21z" fill="#eab308"/></svg>`;
    } else {
      desc = "Soleado";
      svg = `<svg width="22" height="22" viewBox="0 0 48 48"><circle cx="24" cy="24" r="10" fill="#f59e0b"/><g stroke="#f59e0b" stroke-width="3" stroke-linecap="round"><line x1="24" y1="5" x2="24" y2="9"/><line x1="24" y1="39" x2="24" y2="43"/><line x1="5" y1="24" x2="9" y2="24"/><line x1="39" y1="24" x2="43" y2="24"/><line x1="10.5" y1="10.5" x2="13.5" y2="13.5"/><line x1="34.5" y1="34.5" x2="37.5" y2="37.5"/><line x1="37.5" y1="10.5" x2="34.5" y2="13.5"/><line x1="13.5" y1="34.5" x2="10.5" y2="37.5"/></g></svg>`;
    }
  }

  iconoCont.innerHTML = svg;
  descEl.textContent = desc;
}

// Geometria solar alineada con api/main.py (America, Buenos Aires)
function calcularGeometriaSolar(fechaObjetivo) {
  const partes = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Argentina/Buenos_Aires",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  }).formatToParts(fechaObjetivo);

  const getPart = (tipo) => Number(partes.find((p) => p.type === tipo)?.value || 0);
  const anio = getPart("year");
  const mes = getPart("month");
  const dia = getPart("day");
  const hora = getPart("hour") % 24;
  const minuto = getPart("minute");
  const segundo = getPart("second");

  const horaDecimal = hora + minuto / 60.0 + segundo / 3600.0;
  const inicioAnio = Date.UTC(anio, 0, 1);
  const hoyUtc = Date.UTC(anio, mes - 1, dia);
  const diaAnio = Math.floor((hoyUtc - inicioAnio) / 86400000) + 1;

  const bRad = ((2.0 * Math.PI) / 365.0) * (diaAnio - 81);
  const eotMin = 9.87 * Math.sin(2.0 * bRad) - 7.53 * Math.cos(bRad) - 1.5 * Math.sin(bRad);
  const declinacion = 23.44 * Math.sin(bRad);

  const mediodiaSolar = 13.20 - eotMin / 60.0;
  const anguloHorario = (horaDecimal - mediodiaSolar) * 15.0;

  const latRad = (-35.4889 * Math.PI) / 180.0;
  const decRad = (declinacion * Math.PI) / 180.0;
  const haRad = (anguloHorario * Math.PI) / 180.0;

  const sinElev = Math.max(
    -1.0,
    Math.min(
      1.0,
      Math.sin(latRad) * Math.sin(decRad) + Math.cos(latRad) * Math.cos(decRad) * Math.cos(haRad)
    )
  );
  const elevacion = Math.max(0.0, (Math.asin(sinElev) * 180.0) / Math.PI);

  let azimut;
  if (elevacion > 0.1) {
    const cosAz = Math.max(
      -1.0,
      Math.min(
        1.0,
        (Math.sin(decRad) - Math.sin(latRad) * sinElev) /
          (Math.cos(latRad) * Math.cos((elevacion * Math.PI) / 180.0))
      )
    );
    azimut = (Math.acos(cosAz) * 180.0) / Math.PI;
    if (anguloHorario > 0) {
      azimut = 360.0 - azimut;
    }
  } else {
    azimut = anguloHorario < 0 ? 90.0 : 270.0;
  }

  return { elevacion, azimut };
}

function actualizarEstadoSolarYAlertas() {
  const ahora = new Date();
  const solarReal = calcularGeometriaSolar(ahora);
  const esDeNocheReal = solarReal.elevacion <= 4;

  const cinta = document.getElementById("cinta-salud");
  const horaActual = ahora.getHours();
  const maxCalor = Math.max(tempAmbienteReal, termicaReal);

  if (maxCalor >= 31 || (horaActual >= 12 && horaActual < 16 && maxCalor >= 28)) {
    cinta.classList.remove("oculto");
    cinta.classList.add("alerta-pico");
    cinta.textContent = `Calor intenso (${maxCalor.toFixed(0)}°C) - Evita el sol directo de 12 a 16 hs, hidrate y usa protector.`;
  } else if (maxCalor >= 27) {
    cinta.classList.remove("oculto");
    cinta.classList.remove("alerta-pico");
    cinta.textContent = `Temperatura alta (${maxCalor.toFixed(0)}°C) - Lleva agua y busca veredas arboladas.`;
  } else {
    cinta.classList.add("oculto");
  }

  const modoEfectivoNoche = forzarVistaNocturna !== null ? forzarVistaNocturna : esDeNocheReal;
  let solarActivo = solarReal;
  let texto = "";

  if (modoEfectivoNoche) {
    texto = "Noche - Sin radiacion solar";
  } else if (esDeNocheReal) {
    const ayerUltimaLuz = new Date(ahora.getTime() - 24 * 3600 * 1000);
    ayerUltimaLuz.setHours(19, 15, 0, 0);
    solarActivo = calcularGeometriaSolar(ayerUltimaLuz);
    const fechaStr = ayerUltimaLuz.toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit" });
    texto = `Ultimo sol (${fechaStr} 19:15 hs)`;
  } else {
    const horaStr = ahora.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" });
    texto = `En vivo ${horaStr} - Sol ${Math.round(solarActivo.elevacion)}°`;
  }

  estadoSolar = {
    elevacion: solarActivo.elevacion,
    azimut: solarActivo.azimut,
    esDeNocheReal,
    modoEfectivoNoche,
    texto
  };

  document.getElementById("info-solar").textContent = texto;
  document.getElementById("modo-dia").classList.toggle("activo", !modoEfectivoNoche);
  document.getElementById("modo-noche").classList.toggle("activo", modoEfectivoNoche);

  document.body.classList.toggle("tema-noche", modoEfectivoNoche);
  document.body.classList.toggle("tema-dia", !modoEfectivoNoche);

  const contenedorSat = capaSatelite ? capaSatelite.getContainer() : null;
  if (contenedorSat) {
    contenedorSat.classList.toggle("satelite-nocturno", modoEfectivoNoche);
  }
}

// Sombra arborea alineada con backend: atenuada en elevaciones bajas (4° a 18°)
function calcularSombraArborea(arista) {
  let densidadCopa =
    reportesVecinos[arista.id] !== undefined ? reportesVecinos[arista.id] : arista.s;

  if (estadoSolar.modoEfectivoNoche) return 1.0;

  const factorElev = Math.min(1.0, Math.max(0.0, (estadoSolar.elevacion - 4.0) / 14.0));
  const alturaCopa = 3 + densidadCopa * 9;
  const elevRad = (Math.max(8, estadoSolar.elevacion) * Math.PI) / 180;
  const longitudSombra = alturaCopa / Math.tan(elevRad);

  const factorPerpendicular = Math.abs(
    Math.sin(((estadoSolar.azimut - (arista.az || 0)) * Math.PI) / 180)
  );
  const bonoProyeccion =
    Math.min(0.24, (longitudSombra / 22) * factorPerpendicular * densidadCopa) * factorElev;

  return Math.max(0.02, Math.min(1.0, densidadCopa + bonoProyeccion));
}

function calcularFrescuraTermica(arista, sombraArb) {
  if (estadoSolar.modoEfectivoNoche) return 1.0;
  const cemento = arista.k || 0.5;
  const indiceCalor = cemento * 0.62 + (1 - sombraArb) * 0.38;
  return Math.max(0.02, Math.min(1.0, 1 - indiceCalor));
}

function estimarTemperaturaPunto(sombraArb, cemento) {
  if (estadoSolar.modoEfectivoNoche) {
    return tempAmbienteReal + cemento * 0.6;
  }
  const factorSol = Math.sin((Math.max(8, estadoSolar.elevacion) * Math.PI) / 180);
  const recalentamientoCemento = cemento * 3.8 * factorSol;
  const enfriamientoArboles = sombraArb * 3.6 * (0.4 + 0.6 * factorSol);
  return tempAmbienteReal + recalentamientoCemento - enfriamientoArboles;
}

async function cargarDatos() {
  try {
    const [resGrafo, resRefugios, resComercios] = await Promise.all([
      fetch("grafo_america.json?v=44"),
      fetch("refugios.json?v=44"),
      fetch("comercios.json?v=44").catch(() => ({ ok: false }))
    ]);
    grafo = await resGrafo.json();
    refugios = await resRefugios.json();
    if (resComercios.ok) {
      comercios = await resComercios.json();
    }

    await sincronizarDesdeServidor();

    indexarCallesPorEje();
    construirGrafoYCapas();
    dibujarRefugiosAbiertos();
    dibujarComercios();
    dibujarCapaAnegamientos();
    construirCatalogoBuscable();
  } catch (err) {
    mostrarToast("Error cargando datos del mapa: " + err.message);
  }
}

function colorPorValor(val) {
  if (estadoSolar.modoEfectivoNoche) return "#059669";
  if (val >= 0.58) return "#059669";
  if (val >= 0.35) return "#facc15";
  return "#ef4444";
}

function construirGrafoYCapas() {
  if (!grafo) return;
  capaRedCompletaGroup.clearLayers();
  adyacencia = {};
  for (const id of Object.keys(grafo.nodos)) {
    adyacencia[id] = [];
  }

  const idsInundadosActivos = new Set(
    reportesAnegamientosActivos.filter((r) => r.expira > Date.now()).map((r) => r.aristaId)
  );

  for (const a of grafo.aristas) {
    const sombraArb = calcularSombraArborea(a);
    const frescuraTerm = calcularFrescuraTermica(a, sombraArb);
    const valorColor = modoVisualCalles === "calor" ? frescuraTerm : sombraArb;
    const color = colorPorValor(valorColor);
    const haloColor = valorColor >= 0.58 ? "#a3e635" : "rgba(255,255,255,0.72)";
    const estaInundada = idsInundadosActivos.has(a.id);
    const demInfo = obtenerInfoDEMArista(a);
    const esTierra = esSuperficieTierra(a);

    if (mostrarRedCompleta) {
      L.polyline(a.c, {
        color: haloColor,
        weight: 4.5,
        opacity: 0.55,
        lineCap: "round",
        lineJoin: "round",
        interactive: false
      }).addTo(capaRedCompletaGroup);

      L.polyline(a.c, {
        color: color,
        weight: 2.6,
        opacity: 0.96,
        lineCap: "round",
        lineJoin: "round",
        interactive: false
      }).addTo(capaRedCompletaGroup);
    }

    const edgeBase = {
      id: a.id,
      d: a.d,
      s: sombraArb,
      k: a.k || 0.5,
      inundada: estaInundada,
      riesgoAgua: demInfo.valor,
      nivelDem: demInfo.nivel,
      esTierra,
      n: a.n
    };

    if (adyacencia[a.u]) {
      adyacencia[a.u].push({ ...edgeBase, to: a.v, c: a.c });
    }
    if (adyacencia[a.v]) {
      adyacencia[a.v].push({ ...edgeBase, to: a.u, c: [...a.c].reverse() });
    }
  }
}

function capturarGPSOpcional() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 3500, maximumAge: 15000 }
    );
  });
}

function registrarReporteAnegamiento(direccionTexto, coords, nivelAgua = "cubre_cordon", fotoDataUrl = null) {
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

    const gpsActual = await capturarGPSOpcional();
    if (gpsActual) {
      const distGPS = distanciaHaversine([gpsActual.lat, gpsActual.lon], puntoProyectado);
      if (distGPS > 450) {
        mostrarToast("Tu ubicacion GPS esta lejos de la cuadra reportada (>450 m).");
        return;
      }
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
          coords_arista: arista.c,
          nivel_agua: nivelAgua,
          hora_reporte: ahora,
          gps_lat: gpsActual ? gpsActual.lat : null,
          gps_lon: gpsActual ? gpsActual.lon : null,
          tiene_foto: Boolean(fotoDataUrl)
        })
      });
      if (!res.ok) {
        const msgErr = await extraerDetalleError(res, "No se pudo guardar el reporte.");
        mostrarToast(msgErr);
        return;
      }
      await sincronizarDesdeServidor();
    } catch (e) {
      mostrarToast(e.message || "Error al publicar el reporte.");
      return;
    }

    // Asegurar metadatos locales de nivel/hora/foto si el backend no devuelve esos campos extra
    reportesAnegamientosActivos = reportesAnegamientosActivos.map((r) => {
      if (r.aristaId === arista.id) {
        return {
          ...r,
          nivelAgua: r.nivelAgua || nivelAgua,
          tsReporte: r.tsReporte || ahora,
          fotoUrl: fotoDataUrl || r.fotoUrl || null
        };
      }
      return r;
    });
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
  const edadTxt = formatearEdadReporte(rep.tsReporte || rep.creado || (rep.expira - DURACION_ANEGAMIENTO_MS));
  const respaldoTxt = formatearRespaldoVecinos(rep);
  const nivelTxt = NIVELES_AGUA[rep.nivelAgua] || "Agua acumulada";
  const idSeguro = escapeHTML(rep.aristaId);

  banner.classList.remove("oculto");
  banner.innerHTML = `
    <div class="banner-agua-top">
      <span><strong>${escapeHTML(rep.direccion)}</strong> · ${escapeHTML(nivelTxt)} (${escapeHTML(edadTxt)} · ${escapeHTML(respaldoTxt)})</span>
      <button class="btn-close" onclick="document.getElementById('banner-verificacion-agua').classList.add('oculto')">Cerrar</button>
    </div>
    <div class="banner-agua-btns">
      <button class="btn-agua-ok" onclick="confirmarSigueInundada('${idSeguro}')">Confirmar que sigue</button>
      <button class="btn-agua-no" onclick="marcarYaBajoAgua('${idSeguro}')">Ya bajo el agua</button>
    </div>
  `;
}

window.confirmarSigueInundada = function (aristaId) {
  exigirVecinoVerificado(async () => {
    try {
      const res = await fetchAutenticado(`${API_BASE}/api/anegamientos/${encodeURIComponent(aristaId)}/confirmar`, {
        method: "POST"
      });
      if (!res.ok) {
        const msgErr = await extraerDetalleError(res, "No se pudo confirmar el reporte.");
        mostrarToast(msgErr);
        return;
      }
      await sincronizarDesdeServidor();
    } catch (e) {
      mostrarToast(e.message || "Error al confirmar el reporte.");
      return;
    }
    dibujarCapaAnegamientos();
    verificarExpiracionAnegamientos();
    mostrarToast("Confirmacion vecinal registrada.");
  });
};

window.marcarYaBajoAgua = function (aristaId) {
  exigirVecinoVerificado(async () => {
    try {
      const res = await fetchAutenticado(`${API_BASE}/api/anegamientos/${encodeURIComponent(aristaId)}/bajo`, {
        method: "POST"
      });
      if (!res.ok) {
        const msgErr = await extraerDetalleError(res, "No se pudo actualizar el estado de la calle.");
        mostrarToast(msgErr);
        return;
      }
      await sincronizarDesdeServidor();
    } catch (e) {
      mostrarToast(e.message || "Error al registrar que bajo el agua.");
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
  reportesAnegamientosActivos
    .filter((r) => r.expira > ahora)
    .forEach((r) => {
      activosPorArista.set(r.aristaId, r);
    });

  let predichasCount = 0;

  for (const a of grafo.aristas) {
    const vecesReportada = historialAnegamientos[a.id] || 0;
    const repActivo = activosPorArista.get(a.id) || null;
    const evalTramo = evaluarCategoriaAnegamientoTramo(a, vecesReportada, repActivo);

    if (evalTramo.categoria === "posible" || evalTramo.categoria === "probable") {
      predichasCount++;
    }

    if (vecesReportada > 0 || evalTramo.categoria === "posible") {
      const intensidad = evalTramo.categoria === "posible" ? 0.68 : 0.36;
      const grosor = evalTramo.categoria === "posible" ? 6 : 4;
      const cotaEntera =
        typeof a.elev_m === "number" && Number.isFinite(a.elev_m)
          ? `<br>Cota aproximada: ~${Math.round(a.elev_m)} m (DEM orientativo)`
          : "";
      const razonesTxt = evalTramo.razones.map((r) => escapeHTML(r)).join(" · ");

      L.polyline(a.c, {
        color: "#0284c7",
        weight: grosor,
        opacity: intensidad,
        dashArray: "6, 6",
        lineCap: "round"
      })
        .addTo(capaAnegamientosGroup)
        .bindPopup(
          `<strong>${escapeHTML(a.n)}</strong><br>` +
          `Estado: <strong>${escapeHTML(evalTramo.categoria)}</strong> (orientativo)<br>` +
          `Motivos: ${razonesTxt}<br>` +
          `Reportes historicos: <strong>${vecesReportada}</strong>${cotaEntera}`
        );
    }
  }

  registrarSnapshotTormenta(precip1hMm, precip24hMm, predichasCount, activosPorArista.size);

  activosPorArista.forEach((r) => {
    const edadTxt = formatearEdadReporte(r.tsReporte || r.creado || (r.expira - DURACION_ANEGAMIENTO_MS));
    const respaldoTxt = formatearRespaldoVecinos(r);
    const nivelTxt = NIVELES_AGUA[r.nivelAgua] || "Agua acumulada";
    const fotoHtml = r.fotoUrl
      ? `<br><img src="${sanitizarUrlExterna(r.fotoUrl)}" alt="Foto del reporte" style="max-width:160px;border-radius:8px;margin-top:6px;" />`
      : "";

    L.polyline(r.coordsArista, {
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

function estaAbiertoAhora(refugio) {
  const hora = new Date().getHours();
  return refugio.horario.some(([inicio, fin]) => hora >= inicio && hora < fin);
}

function dibujarRefugiosAbiertos() {
  capaRefugiosGroup.clearLayers();
  let abiertos = refugios.filter(estaAbiertoAhora);

  if (filtroRapidoActivo === "agua") {
    abiertos = abiertos.filter((r) => Boolean(r.agua));
  } else if (filtroRapidoActivo === "aire") {
    abiertos = abiertos.filter((r) => Boolean(r.aire));
  }

  abiertos.forEach((r) => {
    const sigla = r.aire ? "AC" : (r.agua ? "H2O" : "REF");
    const icono = L.divIcon({
      className: "pin-refugio-wrap",
      html: `<div class="pin-refugio-head">${sigla}</div><span class="pin-refugio-tag">${escapeHTML(r.nombre)}</span>`,
      iconSize: [30, 30],
      iconAnchor: [14, 28]
    });

    const marker = L.marker([r.lat, r.lon], {
      icon: icono,
      zIndexOffset: 900
    }).addTo(capaRefugiosGroup);

    marker.on("click", (e) => {
      L.DomEvent.stopPropagation(e);
      abrirDrawerLugar({ ...r, esRefugio: true });
    });
  });
}

function dibujarComercios() {
  capaComerciosGroup.clearLayers();
  const coloresTipo = {
    salud: "#dc2626",
    gastro: "#ea580c",
    club: "#059669",
    comercio: "#0284c7"
  };

  comercios.forEach((c) => {
    const estadoClima = reportesClimaComercios[c.id];
    if (filtroRapidoActivo === "aire" && estadoClima !== "si") return;
    if (filtroRapidoActivo === "agua") return;

    const colorPin = estadoClima === "si" ? "#0284c7" : (coloresTipo[c.t] || "#0284c7");
    const sufijo = estadoClima === "si" ? " (Climatizado)" : "";

    const icon = L.divIcon({
      className: "poi-comercio",
      html: `<span class="poi-pin-mini" style="background:${colorPin}"></span><span class="poi-label">${escapeHTML(c.n)}${sufijo}</span>`,
      iconSize: [185, 22],
      iconAnchor: [7, 14]
    });
    const marker = L.marker([c.lat, c.lon], {
      icon,
      interactive: true,
      zIndexOffset: 600
    }).addTo(capaComerciosGroup);

    marker.on("click", (e) => {
      L.DomEvent.stopPropagation(e);
      abrirDrawerLugar({
        id: c.id,
        nombre: c.n,
        categoria: "Comercio / Espacio local",
        lat: c.lat,
        lon: c.lon,
        esRefugio: false
      });
    });
  });
  actualizarVisibilidadComercios();
}

function actualizarVisibilidadComercios() {
  if (!map) return;
  if (map.getZoom() >= 14) {
    if (!map.hasLayer(capaComerciosGroup)) map.addLayer(capaComerciosGroup);
  } else {
    if (map.hasLayer(capaComerciosGroup)) map.removeLayer(capaComerciosGroup);
  }
}

function construirCatalogoBuscable() {
  catalogoBuscable = [];

  refugios.filter(estaAbiertoAhora).forEach((r) => {
    catalogoBuscable.push({
      label: `Refugio: ${r.nombre} (${r.categoria})`,
      nombre: r.nombre,
      lat: r.lat,
      lon: r.lon,
      esLugar: true
    });
  });

  comercios.forEach((c) => {
    catalogoBuscable.push({
      label: `Lugar: ${c.n}`,
      nombre: c.n,
      lat: c.lat,
      lon: c.lon,
      esLugar: true
    });
  });

  callesIndexadas.forEach((info) => {
    const tramoMedio = info.tramos[Math.floor(info.tramos.length / 2)];
    const mid = tramoMedio.coords[Math.floor(tramoMedio.coords.length / 2)];
    catalogoBuscable.push({
      label: `Calle: ${info.nombre}, America`,
      nombre: info.nombre,
      lat: mid[0],
      lon: mid[1],
      arista: tramoMedio.arista,
      esLugar: false
    });
  });
}

function configurarAutocompletado(inputEl, listEl, esOrigen) {
  inputEl.addEventListener("input", () => {
    const raw = inputEl.value.trim();
    const qNorm = normalizarTexto(raw);
    if (qNorm.length < 2) {
      listEl.classList.add("oculto");
      return;
    }

    const matchAltura = raw.match(/^(.+?)\s+(\d+)$/);
    const calleQueryNorm = matchAltura ? normalizarTexto(matchAltura[1]) : qNorm;
    const alturaIngresada = matchAltura ? parseInt(matchAltura[2], 10) : null;

    const sugerencias = [];

    if (alturaIngresada !== null) {
      callesIndexadas.forEach((info, keyNorm) => {
        if (keyNorm.includes(calleQueryNorm)) {
          const puntoExacto = obtenerPuntoEnCallePorAltura(info, alturaIngresada);
          sugerencias.push({
            label: `Direccion exacta: ${info.nombre} ${alturaIngresada}`,
            nombre: `${info.nombre} ${alturaIngresada}`,
            lat: puntoExacto.lat,
            lon: puntoExacto.lon,
            arista: puntoExacto.arista
          });
        }
      });
    }

    const matchesCatalogo = catalogoBuscable
      .filter((item) => normalizarTexto(item.label).includes(qNorm))
      .slice(0, 6);

    sugerencias.push(...matchesCatalogo);

    if (sugerencias.length === 0) {
      listEl.classList.add("oculto");
      return;
    }

    listEl.innerHTML = "";
    sugerencias.slice(0, 6).forEach((item) => {
      const div = document.createElement("div");
      div.className = "autocomplete-item";
      div.textContent = item.label;
      div.addEventListener("click", () => {
        listEl.classList.add("oculto");
        if (esOrigen) {
          detenerSeguimientoGPS();
          establecerOrigen(item.nombre, item.lat, item.lon, item.arista || null);
          map.setView([item.lat, item.lon], 16);
          if (destinoObj) calcularYRutar(true);
        } else {
          establecerDestino(item.nombre, item.lat, item.lon, item.arista || null);
          if (origenObj) {
            calcularYRutar(true);
          } else {
            map.setView([item.lat, item.lon], 16);
            activarModoSeleccionMapa("origen");
            mostrarToast("Destino fijado. Toca en el mapa tu punto de salida.");
          }
        }
      });
      listEl.appendChild(div);
    });
    listEl.classList.remove("oculto");
  });
}

async function geocodificarDireccionAmerica(texto) {
  const limpio = texto.trim();
  if (!limpio) return null;
  const norm = normalizarTexto(limpio);

  const matchAltura = limpio.match(/^(.+?)\s+(\d+)$/);
  if (matchAltura) {
    const calleBuscadaNorm = normalizarTexto(matchAltura[1]);
    const altura = parseInt(matchAltura[2], 10);

    let calleEncontrada = callesIndexadas.get(calleBuscadaNorm);
    if (!calleEncontrada) {
      for (const [keyNorm, info] of callesIndexadas.entries()) {
        if (keyNorm.includes(calleBuscadaNorm) || calleBuscadaNorm.includes(keyNorm)) {
          calleEncontrada = info;
          break;
        }
      }
    }

    if (calleEncontrada) {
      const resAltura = obtenerPuntoEnCallePorAltura(calleEncontrada, altura);
      return {
        nombre: `${calleEncontrada.nombre} ${altura}`,
        lat: resAltura.lat,
        lon: resAltura.lon,
        arista: resAltura.arista
      };
    }
  }

  const enCatalogo =
    catalogoBuscable.find((item) => normalizarTexto(item.nombre) === norm) ||
    catalogoBuscable.find((item) => item.esLugar && normalizarTexto(item.nombre).includes(norm)) ||
    catalogoBuscable.find((item) => normalizarTexto(item.nombre).includes(norm));
  if (enCatalogo) return enCatalogo;

  return null;
}

function abrirDrawerLugar(lugar) {
  const drawer = document.getElementById("drawer-detalle");
  const badge = document.getElementById("drawer-badge");
  const tags = document.getElementById("drawer-tags");
  const colabBox = document.getElementById("drawer-colab-clima");

  badge.textContent = lugar.esRefugio ? "Punto de Refresco Abierto" : "Comercio / Espacio local";
  badge.className = lugar.esRefugio ? "drawer-badge" : "drawer-badge comercio";

  document.getElementById("drawer-titulo").textContent = lugar.nombre;
  document.getElementById("drawer-subtitulo").textContent = lugar.categoria;

  if (lugar.esRefugio) {
    tags.innerHTML = `
      ${lugar.aire ? '<span class="tag-item">Ambiente climatizado</span>' : ""}
      ${lugar.agua ? '<span class="tag-item">Agua potable disponible</span>' : ""}
      <span class="tag-item">Abierto ahora</span>
    `;
    colabBox.innerHTML = "";
  } else {
    const estado = reportesClimaComercios[lugar.id];
    const idSeguro = escapeHTML(lugar.id);
    if (estado === "si") {
      tags.innerHTML = `<span class="tag-item">Climatizado (vecino verificado)</span>`;
    } else if (estado === "no") {
      tags.innerHTML = `<span class="tag-item">Sin climatizar</span>`;
    } else {
      tags.innerHTML = `<span class="tag-item">Climatizacion sin confirmar</span>`;
    }

    colabBox.innerHTML = `
      <button class="btn-colab-clima ${estado === "si" ? "activo-si" : ""}" onclick="reportarClimaComercio('${idSeguro}', 'si')">
        Esta climatizado
      </button>
      <button class="btn-colab-clima ${estado === "no" ? "activo-no" : ""}" onclick="reportarClimaComercio('${idSeguro}', 'no')">
        No esta climatizado
      </button>
    `;
  }

  document.getElementById("drawer-btn-ir").onclick = () => {
    const { arista } = aristaMasCercana([lugar.lat, lugar.lon]);
    establecerDestino(lugar.nombre, lugar.lat, lugar.lon, arista);
    cerrarDrawerDetalle();
    if (!origenObj) {
      iniciarGPSVivo(true, () => {
        if (!origenObj) {
          activarModoSeleccionMapa("origen");
          mostrarToast("Toca tu punto de salida en el mapa o activa el GPS.");
        }
      });
    } else {
      calcularYRutar(true);
    }
  };

  drawer.classList.remove("oculto");
}

window.reportarClimaComercio = function (idComercio, estado) {
  exigirVecinoVerificado(async () => {
    try {
      const res = await fetchAutenticado(`${API_BASE}/api/reportes/clima`, {
        method: "POST",
        body: JSON.stringify({
          comercio_id: idComercio,
          estado
        })
      });
      if (!res.ok) {
        const msgErr = await extraerDetalleError(res, "No se pudo actualizar la climatizacion.");
        mostrarToast(msgErr);
        return;
      }
      await sincronizarDesdeServidor();
    } catch (e) {
      mostrarToast(e.message || "Error al guardar climatizacion.");
      return;
    }

    dibujarComercios();
    const c = comercios.find((item) => item.id === idComercio);
    if (c) {
      abrirDrawerLugar({
        id: c.id,
        nombre: c.n,
        categoria: "Comercio / Espacio local",
        lat: c.lat,
        lon: c.lon,
        esRefugio: false
      });
    }
    mostrarToast("Dato de climatizacion actualizado.");
  });
};

window.cerrarDrawerDetalle = function () {
  document.getElementById("drawer-detalle").classList.add("oculto");
};

window.cerrarModalAgua = function () {
  document.getElementById("modal-reporte-agua").classList.add("oculto");
  activarModoSeleccionMapa(null);
};

function abrirInspectorCuadra(arista, puntoExacto) {
  const sombraArb = calcularSombraArborea(arista);
  const pctSombra = Math.round(sombraArb * 100);
  const tempEst = estimarTemperaturaPunto(sombraArb, arista.k || 0.5).toFixed(1);
  const vecesInundada = historialAnegamientos[arista.id] || 0;
  const repActivo = reportesAnegamientosActivos.find((r) => r.aristaId === arista.id && r.expira > Date.now()) || null;
  const evalTramo = evaluarCategoriaAnegamientoTramo(arista, vecesInundada, repActivo);

  const cotaInfo =
    typeof arista.elev_m === "number" && Number.isFinite(arista.elev_m)
      ? ` · ~${Math.round(arista.elev_m)} m (DEM orientativo)`
      : "";
  const tierraInfo = esSuperficieTierra(arista) ? " · Calle de tierra" : "";

  const alturaEst = estimarAlturaEnPunto(arista, puntoExacto);
  const nombreBase = arista.n || "Calle de America";
  const nombreConAltura = alturaEst ? `${nombreBase} ~${alturaEst}` : nombreBase;
  const idSeguro = escapeHTML(arista.id);

  const metaSombra = reportesSombraMeta[arista.id];
  const notaHoraReporte =
    metaSombra && metaSombra.hora
      ? `<div style="font-size:0.76rem;opacity:0.85;margin-bottom:8px;">Ultimo reporte vecinal a las <strong>${escapeHTML(metaSombra.hora)} hs</strong> (sol ${Math.round(metaSombra.elevacion)}° - copa ${Math.round(metaSombra.valor * 100)}%)</div>`
      : "";

  if (marcadorInspeccion) map.removeLayer(marcadorInspeccion);
  marcadorInspeccion = L.circleMarker(puntoExacto, {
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
      <span class="modal-titulo">${escapeHTML(nombreConAltura)}${cotaInfo}${tierraInfo}</span>
      <button class="btn-close" onclick="cerrarInspector()">Cerrar</button>
    </div>
    ${notaHoraReporte}
    <div class="burbuja-metricas">
      <div class="metrica-box">
        <span class="metrica-valor">${pctSombra}%</span>
        <span class="metrica-label">Sombra ahora</span>
      </div>
      <div class="metrica-box">
        <span class="metrica-valor">~${tempEst}°C</span>
        <span class="metrica-label">Temp. estimada</span>
      </div>
      <div class="metrica-box">
        <span class="metrica-valor">${escapeHTML(evalTramo.categoria)}</span>
        <span class="metrica-label">${escapeHTML(evalTramo.demInfo.etiqueta)}</span>
      </div>
    </div>
    <div style="font-size:0.76rem;color:var(--text-secondary);margin-bottom:8px;">
      Motivos: ${escapeHTML(evalTramo.razones.join(" · "))} (${vecesInundada} rep. previos). Señal de relieve orientativa, no probabilidad.
    </div>
    <div class="acciones-ab-rapidas">
      <button class="btn-ab-punto origen" id="btn-insp-origen">Salir desde aca</button>
      <button class="btn-ab-punto destino" id="btn-insp-destino">Ir hasta aca</button>
    </div>
    <div class="acciones-reporte">
      <button class="btn-reporte" onclick="reportarCuadra('${idSeguro}', 0.15)">
        Menos sombra (poda)
      </button>
      <button class="btn-reporte" onclick="reportarCuadra('${idSeguro}', 0.88)">
        Mas arboles
      </button>
    </div>
    <button class="btn-whatsapp" id="btn-insp-agua" style="background:#0284c7;color:#ffffff;margin-top:8px;">
      Reportar calle anegada aca
    </button>
  `;

  document.getElementById("btn-insp-origen").onclick = () =>
    usarPuntoComoOrigen(nombreConAltura, puntoExacto[0], puntoExacto[1], arista);
  document.getElementById("btn-insp-destino").onclick = () =>
    usarPuntoComoDestino(nombreConAltura, puntoExacto[0], puntoExacto[1], arista);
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
  if (destinoObj) {
    calcularYRutar(true);
  } else {
    activarModoSeleccionMapa("destino");
    mostrarToast("Salida fijada. Ahora toca tu destino o escribilo abajo.");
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
    let infoAjuste = "";
    try {
      const res = await fetchAutenticado(`${API_BASE}/api/reportes/sombra`, {
        method: "POST",
        body: JSON.stringify({
          arista_id: idArista,
          valor: valorPercibido,
          hora_cliente: horaCliente
        })
      });
      if (!res.ok) {
        const msgErr = await extraerDetalleError(res, "No se pudo guardar el reporte de sombra.");
        mostrarToast(msgErr);
        return;
      }
      const data = await res.json();
      if (data && data.hora_reporte) {
        infoAjuste = ` (registrado a las ${data.hora_reporte} hs - copa ajustada ${Math.round(data.copa_base * 100)}%)`;
      }
      await sincronizarDesdeServidor();
    } catch (e) {
      mostrarToast(e.message || "Error al guardar el reporte.");
      return;
    }

    construirGrafoYCapas();
    cerrarInspector();
    if (origenObj && destinoObj) calcularYRutar(false);
    mostrarToast(`Aporte guardado${infoAjuste}.`);
  });
};

function marcarOnboardingCompletado() {
  localStorage.setItem("sendaverde_onboarding_done", "1");
  const ob = document.getElementById("banner-onboarding");
  if (ob) ob.classList.add("oculto");
}

function establecerOrigen(nombre, lat, lon, arista = null) {
  const snap = arista ? { arista, puntoProyectado: [lat, lon] } : aristaMasCercana([lat, lon]);
  origenObj = {
    nombre,
    lat,
    lon,
    arista: snap.arista || null,
    puntoCalle: snap.puntoProyectado || [lat, lon]
  };
  document.getElementById("input-origen").value = nombre;
  marcarOnboardingCompletado();

  if (!marcadorOrigen) {
    marcadorOrigen = L.circleMarker([lat, lon], {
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
  destinoObj = {
    nombre,
    lat,
    lon,
    arista: snap.arista || null,
    puntoCalle: snap.puntoProyectado || [lat, lon]
  };
  document.getElementById("input-destino").value = nombre;
  marcarOnboardingCompletado();

  if (!marcadorDestino) {
    marcadorDestino = L.circleMarker([lat, lon], {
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
      if (marcadorOrigen) {
        marcadorOrigen.setStyle({ fillColor: "#0284c7", color: "#ffffff" });
      }

      if (primerFix) {
        primerFix = false;
        ultimaPosGpsRecalculo = [lat, lon];
        map.panTo([lat, lon]);
        if (recalcular && destinoObj) calcularYRutar(true);
        if (callbackPrimerFijo) callbackPrimerFijo();
      } else if (destinoObj && ultimaPosGpsRecalculo) {
        const movido = distanciaHaversine(ultimaPosGpsRecalculo, [lat, lon]);
        if (movido >= 18) {
          ultimaPosGpsRecalculo = [lat, lon];
          calcularYRutar(false);
        }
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
  const btn = document.getElementById("btn-gps-origen");
  if (btn) btn.classList.remove("gps-activo");
  if (marcadorOrigen) {
    marcadorOrigen.setStyle({ fillColor: "#059669", color: "#ffffff" });
  }
}

function configurarEventos() {
  configurarAutocompletado(
    document.getElementById("input-origen"),
    document.getElementById("sugerencias-origen"),
    true
  );
  configurarAutocompletado(
    document.getElementById("input-destino"),
    document.getElementById("sugerencias-destino"),
    false
  );

  // Eventos de Feedback / Sugerencias / Reporte de errores
  const btnFeedback = document.getElementById("btn-abrir-feedback");
  if (btnFeedback) {
    btnFeedback.addEventListener("click", abrirModalFeedback);
  }

  document.querySelectorAll(".fb-cat-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".fb-cat-btn").forEach((b) => b.classList.remove("activo"));
      btn.classList.add("activo");
      categoriaFeedbackActiva = btn.dataset.cat || "sugerencia";
    });
  });

  const taFeedback = document.getElementById("input-feedback-texto");
  const contFeedback = document.getElementById("contador-feedback");
  if (taFeedback && contFeedback) {
    taFeedback.addEventListener("input", () => {
      contFeedback.textContent = `${taFeedback.value.length} / 500`;
    });
  }

  // Foto opcional en reporte de agua
  const inputFotoAgua = document.getElementById("input-foto-agua");
  if (inputFotoAgua) {
    inputFotoAgua.addEventListener("change", () => {
      const file = inputFotoAgua.files && inputFotoAgua.files[0];
      const preview = document.getElementById("preview-foto-agua");
      if (!file || !preview) return;
      const reader = new FileReader();
      reader.onload = () => {
        preview.dataset.fotoUrl = typeof reader.result === "string" ? reader.result : "";
        preview.innerHTML = `<img src="${sanitizarUrlExterna(preview.dataset.fotoUrl)}" alt="Vista previa" style="max-height:90px;border-radius:8px;margin-top:6px;" />`;
      };
      reader.readAsDataURL(file);
    });
  }

  document.querySelectorAll(".quick-dest").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const destNombre = btn.dataset.destino;
      const encontrado = await geocodificarDireccionAmerica(destNombre);
      if (encontrado) {
        establecerDestino(encontrado.nombre, encontrado.lat, encontrado.lon, encontrado.arista || null);
        if (origenObj) {
          calcularYRutar(true);
        } else {
          map.setView([encontrado.lat, encontrado.lon], 16);
          iniciarGPSVivo(true, () => {
            if (!origenObj) {
              activarModoSeleccionMapa("origen");
              mostrarToast(`Destino ${encontrado.nombre} listo. Toca tu salida en el mapa.`);
            }
          });
        }
      }
    });
  });

  document.querySelectorAll(".quick-filtro").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tipo = btn.dataset.filtro;
      if (filtroRapidoActivo === tipo) {
        filtroRapidoActivo = null;
        btn.classList.remove("activo");
      } else {
        filtroRapidoActivo = tipo;
        document.querySelectorAll(".quick-filtro").forEach((b) => b.classList.remove("activo"));
        btn.classList.add("activo");
      }
      dibujarRefugiosAbiertos();
      dibujarComercios();
      mostrarToast(
        filtroRapidoActivo
          ? `Mostrando puntos con ${filtroRapidoActivo === "agua" ? "agua potable" : "ambiente climatizado"}.`
          : "Mostrando todos los puntos del mapa."
      );
    });
  });

  const barraPasos = document.getElementById("barra-paso-a-paso");
  if (barraPasos) {
    barraPasos.style.cursor = "pointer";
    barraPasos.addEventListener("click", () => {
      if (pasosRutaActivos.length <= 1) return;
      listaPasosExpandida = !listaPasosExpandida;
      renderizarBarraPasoAPaso(pasosRutaActivos);
    });
  }

  document.getElementById("btn-brujula").addEventListener("click", () => {
    if (map && typeof map.setBearing === "function") {
      map.setBearing(0);
      actualizarBrujulaVisual();
      mostrarToast("Mapa orientado con el Norte arriba.");
    }
  });

  document.getElementById("btn-rotar-izq").addEventListener("click", () => {
    if (map && typeof map.setBearing === "function") {
      map.setBearing((map.getBearing() - 45 + 360) % 360);
      actualizarBrujulaVisual();
    }
  });

  document.getElementById("btn-rotar-der").addEventListener("click", () => {
    if (map && typeof map.setBearing === "function") {
      map.setBearing((map.getBearing() + 45) % 360);
      actualizarBrujulaVisual();
    }
  });

  document.getElementById("btn-noticias-clima").addEventListener("click", (e) => {
    e.stopPropagation();
    const panel = document.getElementById("panel-noticias-clima");
    panel.classList.toggle("oculto");
  });

  document.getElementById("btn-cancelar-seleccion").addEventListener("click", () => {
    activarModoSeleccionMapa(null);
  });

  document.getElementById("btn-onboard-gps").addEventListener("click", () => {
    iniciarGPSVivo(true, () => {
      if (!origenObj) {
        activarModoSeleccionMapa("origen");
        mostrarToast("No pudimos acceder al GPS. Toca tu calle de salida en el mapa.");
      } else {
        mostrarToast("GPS activado.");
      }
    });
  });

  document.getElementById("btn-toggle-capas").addEventListener("click", (e) => {
    e.stopPropagation();
    const pop = document.getElementById("popover-capas");
    const abierto = !pop.classList.contains("oculto");
    pop.classList.toggle("oculto");
    document.getElementById("flecha-capas").textContent = abierto ? "v" : "^";
  });

  document.getElementById("btn-usuario-gmail").addEventListener("click", () => {
    abrirModalLogin();
  });

  document.getElementById("modo-dia").addEventListener("click", () => {
    forzarVistaNocturna = false;
    actualizarEstadoSolarYAlertas();
    construirGrafoYCapas();
    if (origenObj && destinoObj) calcularYRutar(false);
  });

  document.getElementById("modo-noche").addEventListener("click", () => {
    forzarVistaNocturna = true;
    actualizarEstadoSolarYAlertas();
    construirGrafoYCapas();
    if (origenObj && destinoObj) calcularYRutar(false);
  });

  document.getElementById("toggle-mapa-actual").addEventListener("change", (e) => {
    mostrarRedCompleta = e.target.checked;
    const pillCriterio = document.getElementById("pill-criterio-red");
    if (mostrarRedCompleta) {
      map.addLayer(capaRedCompletaGroup);
      pillCriterio.classList.remove("oculto");
      construirGrafoYCapas();
    } else {
      map.removeLayer(capaRedCompletaGroup);
      pillCriterio.classList.add("oculto");
    }
  });

  document.getElementById("toggle-anegamientos").addEventListener("change", (e) => {
    mostrarAnegamientos = e.target.checked;
    if (mostrarAnegamientos) {
      map.addLayer(capaAnegamientosGroup);
      dibujarCapaAnegamientos();
    } else {
      map.removeLayer(capaAnegamientosGroup);
    }
  });

  document.getElementById("btn-abrir-reporte-agua").addEventListener("click", () => {
    exigirVecinoVerificado(() => {
      document.getElementById("modal-reporte-agua").classList.toggle("oculto");
    });
  });

  document.getElementById("btn-mapa-agua").addEventListener("click", () => {
    activarModoSeleccionMapa(seleccionandoEnMapa === "agua" ? null : "agua");
  });

  document.getElementById("btn-confirmar-agua").addEventListener("click", async () => {
    const dir = document.getElementById("input-dir-agua").value;
    const nivelSel = document.getElementById("select-nivel-agua")?.value || "cubre_cordon";
    const fotoUrl = document.getElementById("preview-foto-agua")?.dataset?.fotoUrl || null;
    const encontrado = await geocodificarDireccionAmerica(dir);
    if (encontrado) {
      registrarReporteAnegamiento(encontrado.nombre, [encontrado.lat, encontrado.lon], nivelSel, fotoUrl);
      cerrarModalAgua();
    } else {
      mostrarToast("No encontramos esa calle. Toca 'Marcar mapa' para marcarla directo.");
    }
  });

  document.getElementById("capa-sombra").addEventListener("click", () => {
    modoVisualCalles = "sombra";
    document.getElementById("capa-sombra").classList.add("activo");
    document.getElementById("capa-calor").classList.remove("activo");
    construirGrafoYCapas();
  });

  document.getElementById("capa-calor").addEventListener("click", () => {
    modoVisualCalles = "calor";
    document.getElementById("capa-calor").classList.add("activo");
    document.getElementById("capa-sombra").classList.remove("activo");
    construirGrafoYCapas();
  });

  document.getElementById("btn-emergencia-sos").addEventListener("click", () => {
    document.getElementById("panel-sos").classList.toggle("oculto");
  });

  document.getElementById("btn-invertir-ab").addEventListener("click", () => {
    if (!origenObj || !destinoObj) return;
    detenerSeguimientoGPS();
    const temp = { ...origenObj };
    establecerOrigen(destinoObj.nombre, destinoObj.lat, destinoObj.lon, destinoObj.arista || null);
    establecerDestino(temp.nombre, temp.lat, temp.lon, temp.arista || null);
    calcularYRutar(true);
  });

  async function procesarInputOrigen() {
    document.getElementById("sugerencias-origen").classList.add("oculto");
    const val = document.getElementById("input-origen").value;
    const encontrado = await geocodificarDireccionAmerica(val);
    if (encontrado) {
      detenerSeguimientoGPS();
      establecerOrigen(encontrado.nombre, encontrado.lat, encontrado.lon, encontrado.arista || null);
      map.setView([encontrado.lat, encontrado.lon], 16);
      if (destinoObj) calcularYRutar(true);
    } else {
      mostrarToast("No encontramos esa calle o altura de salida en America.");
    }
  }

  async function procesarInputDestino() {
    document.getElementById("sugerencias-destino").classList.add("oculto");
    const val = document.getElementById("input-destino").value;
    const encontrado = await geocodificarDireccionAmerica(val);
    if (encontrado) {
      establecerDestino(encontrado.nombre, encontrado.lat, encontrado.lon, encontrado.arista || null);
      if (origenObj) {
        calcularYRutar(true);
      } else {
        map.setView([encontrado.lat, encontrado.lon], 16);
        iniciarGPSVivo(true, () => {
          if (!origenObj) {
            activarModoSeleccionMapa("origen");
            mostrarToast("Destino listo. Toca tu punto de salida en el mapa.");
          }
        });
      }
    } else {
      mostrarToast("No encontramos ese destino o altura en America.");
    }
  }

  document.getElementById("input-origen").addEventListener("keydown", (e) => {
    if (e.key === "Enter") procesarInputOrigen();
  });

  document.getElementById("input-destino").addEventListener("keydown", (e) => {
    if (e.key === "Enter") procesarInputDestino();
  });
  document.getElementById("btn-buscar-dir").addEventListener("click", procesarInputDestino);

  document.getElementById("btn-gps-origen").addEventListener("click", () => {
    if (gpsWatchId !== null) {
      detenerSeguimientoGPS();
      mostrarToast("Seguimiento GPS pausado.");
      return;
    }
    iniciarGPSVivo(true, () => {
      if (!origenObj) {
        activarModoSeleccionMapa("origen");
        mostrarToast("Sin senal GPS. Toca tu punto de salida en el mapa.");
      } else {
        mostrarToast("GPS en vivo activado.");
      }
    });
  });

  document.getElementById("btn-mapa-origen").addEventListener("click", () => {
    activarModoSeleccionMapa(seleccionandoEnMapa === "origen" ? null : "origen");
  });

  document.getElementById("btn-mapa-destino").addEventListener("click", () => {
    activarModoSeleccionMapa(seleccionandoEnMapa === "destino" ? null : "destino");
  });

  map.on("click", (e) => {
    document.getElementById("popover-capas").classList.add("oculto");
    document.getElementById("flecha-capas").textContent = "v";
    document.getElementById("sugerencias-origen").classList.add("oculto");
    document.getElementById("sugerencias-destino").classList.add("oculto");
    document.getElementById("panel-noticias-clima").classList.add("oculto");
    cerrarDrawerDetalle();

    const coords = [e.latlng.lat, e.latlng.lng];
    const { arista, distancia, puntoProyectado } = aristaMasCercana(coords);
    const puntoExacto = arista && distancia < 75 ? puntoProyectado : coords;
    const alturaEst = arista && distancia < 75 ? estimarAlturaEnPunto(arista, puntoExacto) : null;
    const nombreCalle =
      arista && distancia < 75
        ? (alturaEst ? `${arista.n} ~${alturaEst}` : arista.n)
        : "Punto en el mapa";

    if (seleccionandoEnMapa === "origen") {
      detenerSeguimientoGPS();
      establecerOrigen(nombreCalle, puntoExacto[0], puntoExacto[1], arista);
      activarModoSeleccionMapa(null);
      if (destinoObj) calcularYRutar(true);
    } else if (seleccionandoEnMapa === "destino") {
      establecerDestino(nombreCalle, puntoExacto[0], puntoExacto[1], arista);
      activarModoSeleccionMapa(null);
      if (origenObj) calcularYRutar(true);
    } else if (seleccionandoEnMapa === "agua") {
      document.getElementById("input-dir-agua").value = nombreCalle;
      document.getElementById("modal-reporte-agua").classList.remove("oculto");
      activarModoSeleccionMapa(null);
    } else if (arista && distancia < 75) {
      abrirInspectorCuadra(arista, puntoExacto);
    }
  });

  document.querySelectorAll(".mode-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".mode-pill").forEach((b) => b.classList.remove("activo"));
      btn.classList.add("activo");
      modoRuta = btn.dataset.modo;
      if (origenObj && destinoObj) calcularYRutar(false);
    });
  });

  document.getElementById("btn-refrescarme").addEventListener("click", () => {
    modoRuta = "fresca";
    document.querySelectorAll(".mode-pill").forEach((b) => b.classList.remove("activo"));
    document.getElementById("modo-fresca").classList.add("activo");

    const buscarRefugioMasCercano = () => {
      if (!origenObj) {
        activarModoSeleccionMapa("origen");
        mostrarToast("Toca donde estas en el mapa para llevarte al refugio fresco mas cercano.");
        return;
      }
      const abiertos = refugios.filter(estaAbiertoAhora).map((r) => ({ nombre: r.nombre, lat: r.lat, lon: r.lon }));
      comercios.forEach((c) => {
        if (reportesClimaComercios[c.id] === "si") {
          abiertos.push({ nombre: `${c.n} (Climatizado)`, lat: c.lat, lon: c.lon });
        }
      });

      if (abiertos.length === 0) return;
      let mejorRefugio = abiertos[0];
      let menorDist = Infinity;
      for (const r of abiertos) {
        const d = distanciaHaversine([origenObj.lat, origenObj.lon], [r.lat, r.lon]);
        if (d < menorDist) {
          menorDist = d;
          mejorRefugio = r;
        }
      }
      const { arista } = aristaMasCercana([mejorRefugio.lat, mejorRefugio.lon]);
      establecerDestino(mejorRefugio.nombre, mejorRefugio.lat, mejorRefugio.lon, arista);
      calcularYRutar(true);
    };

    if (!origenObj) {
      iniciarGPSVivo(false, buscarRefugioMasCercano);
    } else {
      buscarRefugioMasCercano();
    }
  });
}

function distanciaHaversine([lat1, lon1], [lat2, lon2]) {
  const R = 6371000;
  const toRad = (g) => (g * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function elegirNodoEntradaYSalida(obj) {
  if (obj.arista && grafo.nodos[obj.arista.u] && grafo.nodos[obj.arista.v]) {
    const du = distanciaHaversine([obj.lat, obj.lon], grafo.nodos[obj.arista.u]);
    const dv = distanciaHaversine([obj.lat, obj.lon], grafo.nodos[obj.arista.v]);
    return du <= dv ? obj.arista.u : obj.arista.v;
  }

  let mejorId = null;
  let minD = Infinity;
  for (const [id, nCoords] of Object.entries(grafo.nodos)) {
    if (!adyacencia[id] || adyacencia[id].length === 0) continue;
    const d = distanciaHaversine([obj.lat, obj.lon], nCoords);
    if (d < minD) {
      minD = d;
      mejorId = id;
    }
  }
  return mejorId;
}

// --- DIJKSTRA CON EXCLUSION DE AGUA ACTIVA Y FALLBACK CON ADVERTENCIA ---
function ejecutarDijkstraConPoliticaAgua(inicioId, finId, tipo, excluirAguaActiva) {
  const dist = {};
  const prev = {};
  const visitados = new Set();
  const pq = new MinHeap();

  for (const id of Object.keys(grafo.nodos)) {
    dist[id] = Infinity;
  }
  dist[inicioId] = 0;
  pq.push(inicioId, 0);

  // Umbral real de lluvia acumulada para activar el prior suave de relieve y tierra
  const superaUmbralLluvia = precip1hMm >= 2.0 || precip24hMm >= 10.0;
  const factorLluvia = superaUmbralLluvia
    ? Math.min(2.5, Math.max(0.5, precip1hMm / 6.0 + precip24hMm / 25.0))
    : 0.0;

  while (pq.size > 0) {
    const actual = pq.pop();
    const u = actual.node;
    if (visitados.has(u)) continue;
    if (u === finId) break;
    visitados.add(u);

    for (const arista of adyacencia[u] || []) {
      if (visitados.has(arista.to)) continue;
      if (excluirAguaActiva && arista.inundada) continue;

      let peso = arista.d;

      // Si no hay alternativa sin agua y se permite cruzar agua activa, aplicamos penalizacion alta pero finita
      const penalizacionAguaActiva = !excluirAguaActiva && arista.inundada ? 12.0 : 0.0;

      // Prior DEM suave solo cuando hay acumulado real de lluvia por encima del umbral
      const esZonaBaja =
        arista.nivelDem === "zona_baja_orientativa" ||
        arista.nivelDem === "zona_baja_moderada" ||
        (arista.riesgoAgua || 0) >= 0.5;
      const penalizacionDEM =
        superaUmbralLluvia && esZonaBaja ? (arista.riesgoAgua || 0) * 0.8 * factorLluvia : 0.0;

      // Superficie de tierra pesa mas que la cota relativa bajo lluvia
      const penalizacionTierra =
        superaUmbralLluvia && arista.esTierra ? 1.4 * factorLluvia : 0.0;

      const penalizacionHidrica = penalizacionAguaActiva + penalizacionDEM + penalizacionTierra;

      if (tipo === "directa") {
        peso = arista.d * (1 + penalizacionHidrica);
      } else if (tipo === "sombra") {
        peso = arista.d * (1 + 3.2 * (1 - arista.s) + penalizacionHidrica);
      } else if (tipo === "fresca") {
        peso = arista.d * (1 + 2.4 * (1 - arista.s) + 1.4 * arista.k + penalizacionHidrica);
      }

      const alt = dist[u] + peso;
      if (alt < dist[arista.to]) {
        dist[arista.to] = alt;
        prev[arista.to] = { nodo: u, arista };
        pq.push(arista.to, alt);
      }
    }
  }

  const camino = [];
  let curr = finId;
  while (prev[curr]) {
    camino.unshift(prev[curr].arista);
    curr = prev[curr].nodo;
  }
  const alcanzoDestino = curr === inicioId || inicioId === finId;
  return { camino, alcanzoDestino };
}

function dijkstra(inicioId, finId, tipo) {
  const sinAgua = ejecutarDijkstraConPoliticaAgua(inicioId, finId, tipo, true);
  if (sinAgua.alcanzoDestino && sinAgua.camino.length > 0) {
    return { tramos: sinAgua.camino, cruzaAguaActiva: false };
  }
  const conAgua = ejecutarDijkstraConPoliticaAgua(inicioId, finId, tipo, false);
  const cruzaAgua = conAgua.camino.some((a) => a.inundada);
  return { tramos: conAgua.camino, cruzaAguaActiva: cruzaAgua };
}

function resumirMetricasTramos(tramos) {
  let metros = 0;
  let sombraPond = 0;
  let tempPond = 0;
  let metrosSolDirecto = 0;

  for (const t of tramos) {
    metros += t.d;
    sombraPond += t.s * t.d;
    tempPond += estimarTemperaturaPunto(t.s, t.k) * t.d;
    metrosSolDirecto += (1 - t.s) * t.d;
  }

  if (metros === 0) {
    return { metros: 0, pctSombra: 0, tempMedia: tempAmbienteReal, metrosSolDirecto: 0 };
  }

  return {
    metros,
    pctSombra: Math.round((sombraPond / metros) * 100),
    tempMedia: tempPond / metros,
    metrosSolDirecto: Math.round(metrosSolDirecto)
  };
}

// --- GENERADOR DE INDICACIONES PASO A PASO ---
function calcularRumbo([lat1, lon1], [lat2, lon2]) {
  const toRad = (g) => (g * Math.PI) / 180;
  const dLon = toRad(lon2 - lon1);
  const y = Math.sin(dLon) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function generarPasosNavegacion(tramos) {
  if (!tramos || tramos.length === 0) return [];

  const grupos = [];
  for (const t of tramos) {
    const nombre = t.n || "calle";
    const pInicio = t.c[0];
    const pFin = t.c[t.c.length - 1];
    const rumbo = calcularRumbo(pInicio, pFin);

    if (grupos.length > 0 && grupos[grupos.length - 1].nombre === nombre) {
      grupos[grupos.length - 1].metros += t.d;
      grupos[grupos.length - 1].pFin = pFin;
      grupos[grupos.length - 1].rumboSalida = rumbo;
      grupos[grupos.length - 1].inundada = grupos[grupos.length - 1].inundada || Boolean(t.inundada);
    } else {
      grupos.push({
        nombre,
        metros: t.d,
        pInicio,
        pFin,
        rumboEntrada: rumbo,
        rumboSalida: rumbo,
        inundada: Boolean(t.inundada)
      });
    }
  }

  const pasos = [];
  for (let i = 0; i < grupos.length; i++) {
    const actual = grupos[i];
    const distRedondeada = Math.max(10, Math.round(actual.metros / 10) * 10);
    const avisoAgua = actual.inundada ? " · ATENCION: tramo con agua reportada" : "";

    if (i < grupos.length - 1) {
      const siguiente = grupos[i + 1];
      const delta = ((siguiente.rumboEntrada - actual.rumboSalida + 540) % 360) - 180;
      let giroTexto = "continua";
      let icono = "RECTO";

      if (delta > 32 && delta <= 135) {
        giroTexto = "dobla a la derecha";
        icono = "DERECHA";
      } else if (delta < -32 && delta >= -135) {
        giroTexto = "dobla a la izquierda";
        icono = "IZQUIERDA";
      } else if (Math.abs(delta) > 135) {
        giroTexto = "retoma";
        icono = "GIRO";
      }

      pasos.push({
        icono,
        principal: `Segui ${distRedondeada} m por ${actual.nombre} y ${giroTexto} en ${siguiente.nombre}${avisoAgua}`,
        secundario: `Paso ${i + 1} de ${grupos.length} - Toca para ${listaPasosExpandida ? "contraer" : "ver todos los giros"}`
      });
    } else {
      pasos.push({
        icono: "LLEGADA",
        principal: `Camina ${distRedondeada} m por ${actual.nombre} hasta llegar a destino${avisoAgua}`,
        secundario: `Tramo final - ${destinoObj ? destinoObj.nombre : ""}`
      });
    }
  }

  return pasos;
}

function renderizarBarraPasoAPaso(pasos) {
  const barra = document.getElementById("barra-paso-a-paso");
  if (!pasos || pasos.length === 0) {
    barra.classList.add("oculto");
    return;
  }
  const p0 = pasos[0];
  document.getElementById("paso-icono").textContent = p0.icono;
  document.getElementById("paso-principal").textContent = p0.principal;

  const secEl = document.getElementById("paso-secundario");
  if (listaPasosExpandida && pasos.length > 1) {
    const resto = pasos
      .slice(1)
      .map((p) => `[${p.icono}] ${escapeHTML(p.principal)}`)
      .join("<br>");
    secEl.innerHTML = `<div style="margin-top:4px;line-height:1.45;">${resto}</div>`;
  } else {
    secEl.textContent = p0.secundario;
  }
  barra.classList.remove("oculto");
}

window.compartirWhatsApp = function (nombreDestino, porcentajeSombra, minutos, metros, ahorroTexto = "") {
  const extraAhorro = ahorroTexto ? ` (${ahorroTexto})` : "";
  const linkMapa = construirUrlCompartible();
  const texto = `SendaVerde America : Recorrido desde ${origenObj.nombre} hasta ${nombreDestino} (${metros} m - ~${minutos} min - ${porcentajeSombra}% sombra${extraAhorro}). Ver ruta en el mapa: ${linkMapa}`;
  window.open(`https://wa.me/?text=${encodeURIComponent(texto)}`, "_blank", "noopener,noreferrer");
};

function calcularYRutar(ajustarZoom = true) {
  if (!origenObj || !destinoObj || !grafo) return;

  const nodoInicio = elegirNodoEntradaYSalida(origenObj);
  const nodoFin = elegirNodoEntradaYSalida(destinoObj);
  const { tramos, cruzaAguaActiva } = dijkstra(nodoInicio, nodoFin, modoRuta);

  capaRutaGroup.clearLayers();

  const puntosRuta = [[origenObj.lat, origenObj.lon]];
  for (const t of tramos) {
    puntosRuta.push(...t.c);
  }
  puntosRuta.push([destinoObj.lat, destinoObj.lon]);

  const tramosConExtremos = [...tramos];
  const distAccesoInicio =
    grafo.nodos[nodoInicio] ? distanciaHaversine([origenObj.lat, origenObj.lon], grafo.nodos[nodoInicio]) : 0;
  const distAccesoFin =
    grafo.nodos[nodoFin] ? distanciaHaversine(grafo.nodos[nodoFin], [destinoObj.lat, destinoObj.lon]) : 0;

  if (distAccesoInicio > 3 && grafo.nodos[nodoInicio]) {
    tramosConExtremos.unshift({
      d: distAccesoInicio,
      s: origenObj.arista ? calcularSombraArborea(origenObj.arista) : 0.5,
      k: origenObj.arista ? origenObj.arista.k : 0.5,
      n: origenObj.nombre,
      c: [[origenObj.lat, origenObj.lon], grafo.nodos[nodoInicio]]
    });
  }
  if (distAccesoFin > 3 && grafo.nodos[nodoFin]) {
    tramosConExtremos.push({
      d: distAccesoFin,
      s: destinoObj.arista ? calcularSombraArborea(destinoObj.arista) : 0.5,
      k: destinoObj.arista ? destinoObj.arista.k : 0.5,
      n: destinoObj.nombre,
      c: [grafo.nodos[nodoFin], [destinoObj.lat, destinoObj.lon]]
    });
  }

  const metricasActual = resumirMetricasTramos(tramosConExtremos);

  let badgeComparadorHtml = "";
  let ahorroWhatsapp = "";

  if (!estadoSolar.modoEfectivoNoche && tramos.length > 0) {
    if (modoRuta !== "directa") {
      const resDirecta = dijkstra(nodoInicio, nodoFin, "directa");
      const metricasDirecta = resumirMetricasTramos(resDirecta.tramos);
      const difTemp = metricasDirecta.tempMedia - metricasActual.tempMedia;
      const ahorroRedondeado = Number(redondearA05(difTemp));
      const ahorroSolMetros = Math.max(0, metricasDirecta.metrosSolDirecto - metricasActual.metrosSolDirecto);

      if (ahorroRedondeado >= 0.5 || ahorroSolMetros >= 15) {
        const partes = [];
        if (ahorroRedondeado >= 0.5) partes.push(`~${ahorroRedondeado.toFixed(1)}°C menos (estimado)`);
        if (ahorroSolMetros >= 15) partes.push(`-${ahorroSolMetros} m de sol directo (estimado)`);
        ahorroWhatsapp = partes.join(" · ");
        badgeComparadorHtml = `<div style="font-size:0.78rem;font-weight:700;padding:4px 8px;border-radius:8px;background:rgba(16,185,129,0.16);">Ahorro vs. camino directo: <strong>${escapeHTML(ahorroWhatsapp)}</strong></div>`;
      } else {
        badgeComparadorHtml = `<div style="font-size:0.76rem;opacity:0.85;">Diferencia termica estimada menor a 0.5°C en este trayecto.</div>`;
      }
    } else {
      const resSombra = dijkstra(nodoInicio, nodoFin, "sombra");
      const metricasSombra = resumirMetricasTramos(resSombra.tramos);
      const difTemp = Number(redondearA05(metricasActual.tempMedia - metricasSombra.tempMedia));
      if (difTemp >= 0.5) {
        badgeComparadorHtml = `<div style="font-size:0.78rem;font-weight:700;padding:4px 8px;border-radius:8px;background:rgba(245,158,11,0.18);">Estimado: en modo <strong>Mas sombra</strong> bajas ~<strong>${difTemp.toFixed(1)}°C</strong>.</div>`;
      }
    }
  }

  let alertaAguaRutaHtml = "";
  if (cruzaAguaActiva) {
    alertaAguaRutaHtml = `<div style="font-size:0.8rem;font-weight:800;padding:6px 8px;border-radius:8px;background:rgba(220,38,38,0.18);color:#b91c1c;">Advertencia: no hay ruta alternativa sin agua reportada; este trayecto cruza un tramo con agua activa.</div>`;
    mostrarToast("Advertencia: la ruta cruza un tramo con agua reportada por no haber alternativa.");
  }

  L.polyline(puntosRuta, {
    color: cruzaAguaActiva ? "#f59e0b" : (modoRuta === "sombra" ? "#a3e635" : "#ffffff"),
    weight: 12,
    opacity: 0.92,
    lineCap: "round",
    lineJoin: "round"
  }).addTo(capaRutaGroup);

  if (modoRuta === "sombra") {
    L.polyline(puntosRuta, {
      color: "#064e3b",
      weight: 7,
      opacity: 1,
      lineCap: "round",
      lineJoin: "round"
    }).addTo(capaRutaGroup);
  } else {
    for (const t of tramosConExtremos) {
      const val = modoRuta === "fresca" ? calcularFrescuraTermica(t, t.s) : t.s;
      const colorTramo = modoRuta === "directa" ? "#0284c7" : colorPorValor(val);
      L.polyline(t.c, {
        color: colorTramo,
        weight: 7,
        opacity: 1,
        lineCap: "round",
        lineJoin: "round"
      }).addTo(capaRutaGroup);
    }
  }

  pasosRutaActivos = generarPasosNavegacion(tramosConExtremos);
  renderizarBarraPasoAPaso(pasosRutaActivos);

  const porcentajeSombra = metricasActual.pctSombra;
  const tempPromedioRuta = metricasActual.tempMedia.toFixed(1);
  const metrosTotales = metricasActual.metros;
  const minutosCaminando = Math.max(1, Math.round(metrosTotales / 75));

  if (ajustarZoom) {
    map.fitBounds(L.polyline(puntosRuta).getBounds(), { padding: [145, 50] });
  }
  cerrarInspector();

  const nombresModo = {
    sombra: "Mas sombra",
    fresca: "Mas fresca",
    directa: "Mas corta"
  };

  const burbuja = document.getElementById("burbuja-ruta");
  burbuja.classList.remove("oculto");
  burbuja.innerHTML = `
    <div class="ruta-compacta-top">
      <span><strong>${nombresModo[modoRuta]}</strong>: ${escapeHTML(origenObj.nombre)} hacia ${escapeHTML(destinoObj.nombre)}</span>
      <button class="btn-close" onclick="document.getElementById('burbuja-ruta').classList.add('oculto')">Cerrar</button>
    </div>
    <div class="ruta-compacta-stats">
      <span>${porcentajeSombra}% sombra - ${minutosCaminando} min (${Math.round(metrosTotales)} m) - ~${tempPromedioRuta}°C est.</span>
      <button class="btn-wsp-mini" id="btn-wsp-ruta">Compartir WhatsApp</button>
    </div>
    ${alertaAguaRutaHtml}
    ${badgeComparadorHtml}
  `;

  document.getElementById("btn-wsp-ruta").onclick = () => {
    compartirWhatsApp(destinoObj.nombre, porcentajeSombra, minutosCaminando, Math.round(metrosTotales), ahorroWhatsapp);
  };
}