let map;
let capaSatelite, capaEtiquetasSat;
let capaRedCompletaGroup, capaAnegamientosGroup, capaComerciosGroup, capaRefugiosGroup, capaRutaGroup;
let grafo = null;
let refugios = [];
let comercios = [];
let catalogoBuscable = [];
let adyacencia = {};

let modoRuta = "sombra";
let modoVisualCalles = "sombra";
let mostrarRedCompleta = false;
let mostrarAnegamientos = false;
let forzarVistaNocturna = null;
let seleccionandoEnMapa = null; // "origen" | "destino" | "agua" | null

let origenObj = null;
let destinoObj = null;
let marcadorOrigen = null;
let marcadorDestino = null;
let marcadorInspeccion = null;

// GPS en vivo
let gpsWatchId = null;
let ultimaPosGpsRecalculo = null;

// Pasos de navegación activa
let pasosRutaActivos = [];
let listaPasosExpandida = false;

let tempAmbienteReal = 22.0;
let termicaReal = 22.0;
let weatherCodeReal = 0;
let esDiaMeteorologico = 1;
let alertaSMNActiva = { nivel: "ninguna", texto: "Sin alerta registrada" };
let estadoSolar = { elevacion: 45, azimut: 0, esDeNocheReal: false, modoEfectivoNoche: false, texto: "" };

// Sesión autenticada con token Bearer real y username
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

const DURACION_ANEGAMIENTO_MS = 30 * 60 * 1000;
const BOUNDS_AMERICA = { minLat: -35.53, maxLat: -35.45, minLon: -63.03, maxLon: -62.92 };

const API_BASE =
  window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1"
    ? ""
    : "https://sendaverde-api.onrender.com";

let toastTimer = null;

// --- UTILIDADES DE SEGURIDAD Y ESTRUCTURAS DE DATOS ---
function escapeHTML(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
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
    throw new Error("Sesión vencida o no iniciada.");
  }
  return res;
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
    origen: "🟢 Tocá en el mapa tu punto de salida (Origen)",
    destino: "🏁 Tocá en el mapa hacia dónde querés ir (Destino)",
    agua: "🌊 Tocá en el mapa la calle donde hay agua acumulada"
  };

  textoEl.textContent = etiquetas[modo] || "👆 Tocá un punto en el mapa";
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

document.addEventListener("DOMContentLoaded", async () => {
  await limpiarCacheViejo();
  iniciarMapa();
  actualizarUIUsuario();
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

async function limpiarCacheViejo() {
  if ("serviceWorker" in navigator) {
    const regs = await navigator.serviceWorker.getRegistrations();
    for (const reg of regs) await reg.unregister();
  }
  if ("caches" in window) {
    const keys = await caches.keys();
    for (const k of keys) await caches.delete(k);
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
    { attribution: "Imágenes &copy; Esri / Maxar", maxNativeZoom: 17, maxZoom: 19 }
  ).addTo(map);

  capaEtiquetasSat = L.tileLayer(
    "https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}",
    { maxNativeZoom: 17, maxZoom: 19, opacity: 0.85 }
  ).addTo(map);

  capaRedCompletaGroup = L.layerGroup();
  capaAnegamientosGroup = L.layerGroup();
  capaComerciosGroup = L.layerGroup().addTo(map);
  capaRefugiosGroup = L.layerGroup().addTo(map);
  capaRutaGroup = L.layerGroup().addTo(map);

  map.on("zoomend", actualizarVisibilidadComercios);
  map.on("rotate", actualizarBrujulaVisual);
}

function actualizarBrujulaVisual() {
  if (!map || typeof map.getBearing !== "function") return;
  const bearing = map.getBearing() || 0;
  const dial = document.getElementById("brujula-dial");
  if (dial) {
    dial.style.transform = `rotate(${-bearing}deg)`;
  }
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
    const { arista, distancia } = aristaMasCercana(cOrigen);
    const nomO = arista && distancia < 70 ? arista.n : "Salida compartida";
    establecerOrigen(nomO, cOrigen[0], cOrigen[1]);
  }
  if (cDestino) {
    const { arista, distancia } = aristaMasCercana(cDestino);
    const nomD = arista && distancia < 70 ? arista.n : "Destino compartido";
    establecerDestino(nomD, cDestino[0], cDestino[1]);
  }

  if (origenObj && destinoObj) {
    calcularYRutar(true);
    mostrarToast("🔗 Ruta compartida cargada en el mapa.");
  }
}

function construirUrlCompartible() {
  if (!origenObj || !destinoObj) return window.location.origin + window.location.pathname;
  const base = window.location.origin + window.location.pathname;
  const oStr = `${origenObj.lat.toFixed(5)},${origenObj.lon.toFixed(5)}`;
  const dStr = `${destinoObj.lat.toFixed(5)},${destinoObj.lon.toFixed(5)}`;
  return `${base}?o=${oStr}&d=${dStr}&m=${encodeURIComponent(modoRuta)}`;
}

// --- ALERTAS SMN Y NOTICIAS CLIMÁTICAS DE ARGENTINA ---
async function actualizarAlertaMeteorologicaAmerica(vientoKmh = 0) {
  let detectada = null;

  try {
    const resSMN = await fetch(`${API_BASE}/api/alerta-smn?_t=` + Date.now());
    if (resSMN.ok) {
      const alertas = await resSMN.json();
      if (Array.isArray(alertas)) {
        const relevante = alertas.find((al) => {
          const zonasStr = JSON.stringify(al.zones || al.zona || "").toLowerCase();
          return (
            zonasStr.includes("rivadavia") ||
            zonasStr.includes("noroeste de buenos aires") ||
            zonasStr.includes("trenque lauquen") ||
            zonasStr.includes("general villegas")
          );
        });

        if (relevante) {
          const tituloRaw = (relevante.title || relevante.titulo || "fenómenos meteorológicos").toLowerCase();
          const statusRaw = (relevante.status || relevante.nivel || "amarilla").toLowerCase();

          let nivel = "amarilla";
          let prefijo = "Alerta amarilla";
          if (statusRaw.includes("roja")) {
            nivel = "roja";
            prefijo = "Alerta roja";
          } else if (statusRaw.includes("naranja")) {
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
            texto: `⚠️ ${prefijo} ${fenomeno}`
          };
        }
      }
    }
  } catch (_) {}

  if (!detectada) {
    const maxCalor = Math.max(tempAmbienteReal, termicaReal);
    if (weatherCodeReal >= 95) {
      detectada = { nivel: "amarilla", texto: "⚠️ Alerta amarilla por tormentas" };
    } else if (weatherCodeReal === 65 || weatherCodeReal === 82) {
      detectada = { nivel: "amarilla", texto: "⚠️ Alerta amarilla por lluvias" };
    } else if (vientoKmh >= 55) {
      detectada = { nivel: "amarilla", texto: "⚠️ Alerta amarilla por vientos" };
    } else if (maxCalor >= 35) {
      detectada = { nivel: "amarilla", texto: "⚠️ Alerta amarilla por calor" };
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

  if (alertaSMNActiva.nivel !== "ninguna") {
    alertaBox.classList.add("alerta-activa");
    alertaBox.innerHTML = `<strong>América · Rivadavia:</strong> ${escapeHTML(alertaSMNActiva.texto)}. Tomá precauciones antes de salir.`;
  } else {
    alertaBox.classList.remove("alerta-activa");
    alertaBox.innerHTML = "✅ <strong>América · Partido de Rivadavia:</strong> Sin alerta registrada en este momento.";
  }

  try {
    const rssUrl = encodeURIComponent("https://news.google.com/rss/search?q=clima+alerta+meteorologica+SMN+Argentina&hl=es-419&gl=AR&ceid=AR:es-419");
    const res = await fetch(`https://api.rss2json.com/v1/api.json?rss_url=${rssUrl}`);
    const data = await res.json();

    if (data && data.items && data.items.length > 0) {
      listaEl.innerHTML = data.items
        .slice(0, 5)
        .map((item) => {
          const fecha = new Date(item.pubDate).toLocaleDateString("es-AR", {
            day: "2-digit",
            month: "short",
            hour: "2-digit",
            minute: "2-digit"
          });
          const linkSeguro = sanitizarUrlExterna(item.link);
          const tituloSeguro = escapeHTML(item.title);
          const autorSeguro = escapeHTML(item.author || "Reporte climático");
          return `
            <a class="noticia-item" href="${linkSeguro}" target="_blank" rel="noopener noreferrer">
              <div class="noticia-titulo">${tituloSeguro}</div>
              <div class="noticia-meta">${autorSeguro} · ${escapeHTML(fecha)}</div>
            </a>
          `;
        })
        .join("");
      return;
    }
  } catch (_) {}

  listaEl.innerHTML = `
    <a class="noticia-item" href="https://www.smn.gob.ar/alertas" target="_blank" rel="noopener noreferrer">
      <div class="noticia-titulo">Sistema de Alerta Temprana (SAT) · Servicio Meteorológico Nacional</div>
      <div class="noticia-meta">Consultá el mapa oficial de alertas para Buenos Aires y todo el país</div>
    </a>
    <a class="noticia-item" href="https://www.smn.gob.ar/pronostico" target="_blank" rel="noopener noreferrer">
      <div class="noticia-titulo">Pronóstico trimestral y monitoreo de temperaturas extremas en Argentina</div>
      <div class="noticia-meta">SMN Argentina · Seguimiento de olas de calor y precipitaciones</div>
    </a>
  `;
}

// --- AUTENTICACIÓN REAL CON USUARIO + EMAIL + CONTRASEÑA + OTP ---
function actualizarUIUsuario() {
  const btn = document.getElementById("btn-usuario-gmail");
  if (usuarioVecino && usuarioVecino.email && usuarioVecino.token) {
    const nombreVisible = usuarioVecino.username || usuarioVecino.email.split("@")[0];
    btn.textContent = `✅ @${nombreVisible}`;
    btn.classList.add("verificado");
  } else {
    btn.textContent = "👤 Ingresar";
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
      <div style="background:rgba(16,185,129,0.16);border:1px solid #34d399;padding:10px;border-radius:12px;font-size:0.82rem;margin-bottom:8px;">
        ✅ Sesión verificada como <strong>@${escapeHTML(usr)}</strong><br>
        <span style="color:#94a3b8;font-size:0.74rem;">${escapeHTML(usuarioVecino.email)}</span>
      </div>
      <button class="btn-reporte" style="width:100%;" onclick="cerrarSesionVecino()">Cerrar sesión</button>
    `;
    return;
  }

  if (modoAuthModal === "verify") {
    zona.innerHTML = `
      <div style="background:rgba(56,189,248,0.14);border:1px solid #38bdf8;padding:10px;border-radius:12px;font-size:0.8rem;margin-bottom:10px;color:#e0f2fe;">
        📧 Enviamos un código de 6 dígitos a <strong>${escapeHTML(emailPendienteOTP)}</strong>. Revisá tu bandeja de entrada o spam.
      </div>
      <div class="input-box" style="margin-bottom:8px;">
        <input type="text" id="input-auth-otp" placeholder="Código de 6 dígitos (ej: 482910)" inputmode="numeric" maxlength="6" style="letter-spacing:4px;font-weight:700;text-align:center;" />
      </div>
      <button id="btn-submit-otp" class="btn-ir-aqui" style="margin-top:4px;" onclick="verificarCodigoOTP()">
        ✅ Confirmar código y activar cuenta
      </button>
      <div style="display:flex;justify-content:space-between;margin-top:8px;">
        <button type="button" class="btn-reporte" style="font-size:0.74rem;" onclick="reenviarCodigoOTP()">↻ Reenviar código</button>
        <button type="button" class="btn-reporte" style="font-size:0.74rem;" onclick="cambiarModoAuth('register')">← Volver</button>
      </div>
    `;
    return;
  }

  const esRegistro = modoAuthModal === "register";
  zona.innerHTML = `
    <div class="sub-criterio" style="margin-bottom:10px;">
      <button type="button" class="sub-btn ${!esRegistro ? "activo" : ""}" onclick="cambiarModoAuth('login')">Iniciar sesión</button>
      <button type="button" class="sub-btn ${esRegistro ? "activo" : ""}" onclick="cambiarModoAuth('register')">Crear cuenta</button>
    </div>
    ${
      esRegistro
        ? `<div class="input-box" style="margin-bottom:8px;">
             <input type="text" id="input-auth-username" placeholder="Nombre de usuario (ej: Herrgero)" autocomplete="username" maxlength="24" />
           </div>
           <div class="input-box" style="margin-bottom:8px;">
             <input type="email" id="input-auth-email" placeholder="tu.correo@gmail.com" autocomplete="email" maxlength="100" />
           </div>`
        : `<div class="input-box" style="margin-bottom:8px;">
             <input type="text" id="input-auth-ident" placeholder="Usuario o correo electrónico" autocomplete="username" maxlength="100" />
           </div>`
    }
    <div class="input-box" style="margin-bottom:8px;">
      <input type="password" id="input-auth-password" placeholder="Contraseña (mínimo 6 caracteres)" autocomplete="${esRegistro ? "new-password" : "current-password"}" maxlength="128" />
    </div>
    ${
      esRegistro
        ? `<div class="input-box" style="margin-bottom:8px;">
             <input type="password" id="input-auth-password2" placeholder="Repetí tu contraseña" autocomplete="new-password" maxlength="128" />
           </div>`
        : ""
    }
    <button id="btn-submit-auth" class="btn-ir-aqui" style="margin-top:4px;" onclick="enviarFormularioAuth()">
      ${esRegistro ? "📧 Enviar código de verificación" : "🔐 Iniciar sesión"}
    </button>
  `;
}

window.enviarFormularioAuth = async function () {
  const password = document.getElementById("input-auth-password")?.value || "";
  if (password.length < 6) {
    mostrarToast("⚠️ La contraseña debe tener al menos 6 caracteres.");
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
        mostrarToast("⚠️ El usuario debe tener 3 a 24 caracteres (letras, números, punto o _).");
        if (btn) btn.disabled = false;
        return;
      }
      if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email)) {
        mostrarToast("⚠️ Ingresá un correo electrónico válido.");
        if (btn) btn.disabled = false;
        return;
      }
      if (password !== password2) {
        mostrarToast("⚠️ Las contraseñas no coinciden.");
        if (btn) btn.disabled = false;
        return;
      }

      const res = await fetch(`${API_BASE}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, email, password })
      });
      const data = await res.json();

      if (!res.ok) {
        mostrarToast("⚠️ " + (data.detail || "No se pudo iniciar el registro."));
        if (btn) btn.disabled = false;
        return;
      }

      emailPendienteOTP = data.email;
      modoAuthModal = "verify";
      abrirModalLogin();
      mostrarToast("📧 Código enviado. Revisá tu casilla de correo.");
      return;
    }

    // Modo login
    const identificador = (document.getElementById("input-auth-ident")?.value || "").trim();
    if (!identificador) {
      mostrarToast("⚠️ Ingresá tu usuario o correo.");
      if (btn) btn.disabled = false;
      return;
    }

    const res = await fetch(`${API_BASE}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identificador, password })
    });
    const data = await res.json();

    if (!res.ok) {
      const detalle = String(data.detail || "");
      if (detalle.startsWith("PENDIENTE_OTP:")) {
        emailPendienteOTP = detalle.split(":")[1];
        modoAuthModal = "verify";
        abrirModalLogin();
        mostrarToast("📧 Tu cuenta aún no está verificada. Ingresá el código o reenvialo.");
        return;
      }
      mostrarToast("⚠️ " + (detalle || "Credenciales incorrectas."));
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
    mostrarToast(`✅ ¡Bienvenido/a, @${data.username}!`);

    if (typeof accionPendienteTrasLogin === "function") {
      const fn = accionPendienteTrasLogin;
      accionPendienteTrasLogin = null;
      fn();
    }
  } catch (_) {
    mostrarToast("⚠️ Error de conexión con el servidor.");
  } finally {
    if (btn) btn.disabled = false;
  }
};

window.verificarCodigoOTP = async function () {
  const codigo = (document.getElementById("input-auth-otp")?.value || "").trim();
  if (!/^\d{6}$/.test(codigo)) {
    mostrarToast("⚠️ Ingresá los 6 dígitos del código recibido por correo.");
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
    const data = await res.json();

    if (!res.ok) {
      mostrarToast("⚠️ " + (data.detail || "Código inválido."));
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
    mostrarToast(`🎉 ¡Cuenta verificada! Bienvenido/a, @${data.username}`);

    if (typeof accionPendienteTrasLogin === "function") {
      const fn = accionPendienteTrasLogin;
      accionPendienteTrasLogin = null;
      fn();
    }
  } catch (_) {
    mostrarToast("⚠️ Error al verificar el código.");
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
    const data = await res.json();
    if (!res.ok) {
      mostrarToast("⚠️ " + (data.detail || "No se pudo reenviar el código."));
      return;
    }
    mostrarToast("📧 Nuevo código enviado a " + emailPendienteOTP);
  } catch (_) {
    mostrarToast("⚠️ Error de red al reenviar el código.");
  }
};

window.cerrarSesionVecino = function () {
  usuarioVecino = null;
  modoAuthModal = "login";
  localStorage.removeItem("sendaverde_usuario");
  actualizarUIUsuario();
  cerrarModalLogin();
  mostrarToast("Sesión cerrada.");
};

window.cerrarModalLogin = function () {
  document.getElementById("modal-login-gmail").classList.add("oculto");
};

// --- CLIMA Y ALERTA DE HIDRATACIÓN SEGÚN TEMPERATURA ---
async function obtenerClimaRealAmerica() {
  let vientoKmh = 0;
  try {
    const url =
      "https://api.open-meteo.com/v1/forecast?latitude=-35.4889&longitude=-62.9764&current=temperature_2m,apparent_temperature,weather_code,is_day,wind_speed_10m&_t=" +
      Date.now();
    const res = await fetch(url);
    const data = await res.json();
    if (data && data.current) {
      tempAmbienteReal = data.current.temperature_2m;
      termicaReal = data.current.apparent_temperature;
      weatherCodeReal = data.current.weather_code ?? 0;
      esDiaMeteorologico = data.current.is_day ?? 1;
      vientoKmh = data.current.wind_speed_10m ?? 0;
    }
  } catch (_) {}

  await actualizarAlertaMeteorologicaAmerica(vientoKmh);
  renderizarWidgetClima();
  actualizarEstadoSolarYAlertas();
}

function renderizarWidgetClima() {
  document.getElementById("clima-temp-val").textContent = `${tempAmbienteReal.toFixed(1)}°C`;
  document.getElementById("clima-st-val").textContent = `ST ${termicaReal.toFixed(0)}°C`;

  let colorTermo = "#10b981";
  if (tempAmbienteReal < 14) colorTermo = "#38bdf8";
  else if (tempAmbienteReal < 22) colorTermo = "#22d3ee";
  else if (tempAmbienteReal < 28) colorTermo = "#facc15";
  else if (tempAmbienteReal < 33) colorTermo = "#f97316";
  else colorTermo = "#ef4444";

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
    desc = "Tormenta eléctrica";
    svg = `<svg width="42" height="42" viewBox="0 0 48 48"><path d="M14 31h20a8 8 0 0 0 1-15.9A11 11 0 0 0 13.5 13 9 9 0 0 0 14 31z" fill="#64748b"/><polygon points="24,29 19,38 24,38 21,46 31,35 26,35" fill="#facc15"/></svg>`;
  } else if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) {
    desc = "Lluvia";
    svg = `<svg width="42" height="42" viewBox="0 0 48 48"><path d="M14 29h20a8 8 0 0 0 1-15.9A11 11 0 0 0 13.5 11 9 9 0 0 0 14 29z" fill="#94a3b8"/><line x1="17" y1="33" x2="15" y2="41" stroke="#38bdf8" stroke-width="2.5" stroke-linecap="round"/><line x1="24" y1="33" x2="22" y2="41" stroke="#38bdf8" stroke-width="2.5" stroke-linecap="round"/><line x1="31" y1="33" x2="29" y2="41" stroke="#38bdf8" stroke-width="2.5" stroke-linecap="round"/></svg>`;
  } else if (code === 3 || code === 45 || code === 48) {
    desc = "Nublado";
    svg = `<svg width="42" height="42" viewBox="0 0 48 48"><path d="M13 33h22a8.5 8.5 0 0 0 1-16.9A11.5 11.5 0 0 0 13 14a9.5 9.5 0 0 0 0 19z" fill="#cbd5e1"/></svg>`;
  } else if (code === 1 || code === 2) {
    desc = "Algo nublado";
    svg = `<svg width="42" height="42" viewBox="0 0 48 48"><circle cx="18" cy="18" r="8" fill="#facc15"/><path d="M16 35h19a7 7 0 0 0 .8-13.9A9.5 9.5 0 0 0 16.5 19 8 8 0 0 0 16 35z" fill="#e2e8f0"/></svg>`;
  } else {
    if (esDiaMeteorologico === 0) {
      desc = "Despejado";
      svg = `<svg width="42" height="42" viewBox="0 0 48 48"><path d="M29 10a13 13 0 1 0 10 21 11 11 0 1 1-10-21z" fill="#fde047"/></svg>`;
    } else {
      desc = "Soleado";
      svg = `<svg width="42" height="42" viewBox="0 0 48 48"><circle cx="24" cy="24" r="10" fill="#facc15"/><g stroke="#fde047" stroke-width="3" stroke-linecap="round"><line x1="24" y1="5" x2="24" y2="9"/><line x1="24" y1="39" x2="24" y2="43"/><line x1="5" y1="24" x2="9" y2="24"/><line x1="39" y1="24" x2="43" y2="24"/><line x1="10.5" y1="10.5" x2="13.5" y2="13.5"/><line x1="34.5" y1="34.5" x2="37.5" y2="37.5"/><line x1="37.5" y1="10.5" x2="34.5" y2="13.5"/><line x1="13.5" y1="34.5" x2="10.5" y2="37.5"/></g></svg>`;
    }
  }

  iconoCont.innerHTML = svg;
  descEl.textContent = desc;
}

function calcularGeometriaSolar(fechaObjetivo) {
  const horaDecimal = fechaObjetivo.getHours() + fechaObjetivo.getMinutes() / 60;
  const diaAnio = Math.floor((fechaObjetivo - new Date(fechaObjetivo.getFullYear(), 0, 0)) / 86400000);
  const declinacion = 23.44 * Math.sin(((2 * Math.PI) / 365) * (diaAnio - 81));
  const anguloHorario = (horaDecimal - 12.2) * 15;
  const latRad = (-35.4889 * Math.PI) / 180;
  const decRad = (declinacion * Math.PI) / 180;
  const haRad = (anguloHorario * Math.PI) / 180;

  const sinElev =
    Math.sin(latRad) * Math.sin(decRad) +
    Math.cos(latRad) * Math.cos(decRad) * Math.cos(haRad);
  const elevacion = Math.max(0, (Math.asin(sinElev) * 180) / Math.PI);
  const azimut = (180 + anguloHorario + 360) % 360;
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
    cinta.textContent = `⚠️ Calor intenso (${maxCalor.toFixed(0)}°C) · Evitá el sol de 12 a 16 hs, hidratate y usá protector.`;
  } else if (maxCalor >= 27) {
    cinta.classList.remove("oculto");
    cinta.classList.remove("alerta-pico");
    cinta.textContent = `💧 Temperatura alta (${maxCalor.toFixed(0)}°C) · Hidratate, usá protector y llevá botellita.`;
  } else {
    cinta.classList.add("oculto");
  }

  const modoEfectivoNoche = forzarVistaNocturna !== null ? forzarVistaNocturna : esDeNocheReal;
  let solarActivo = solarReal;
  let texto = "";

  if (modoEfectivoNoche) {
    texto = "🌙 Noche · Sin radiación solar";
  } else if (esDeNocheReal) {
    const ayerUltimaLuz = new Date(ahora.getTime() - 24 * 3600 * 1000);
    ayerUltimaLuz.setHours(19, 15, 0, 0);
    solarActivo = calcularGeometriaSolar(ayerUltimaLuz);
    const fechaStr = ayerUltimaLuz.toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit" });
    texto = `🌇 Último sol (${fechaStr} 19:15 hs)`;
  } else {
    const horaStr = ahora.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" });
    texto = `☀️ En vivo ${horaStr} · Sol ${Math.round(solarActivo.elevacion)}°`;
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

  const contenedorSat = capaSatelite ? capaSatelite.getContainer() : null;
  if (contenedorSat) {
    contenedorSat.classList.toggle("satelite-nocturno", modoEfectivoNoche);
  }
}

function calcularSombraArborea(arista) {
  let densidadCopa =
    reportesVecinos[arista.id] !== undefined ? reportesVecinos[arista.id] : arista.s;

  if (estadoSolar.modoEfectivoNoche) return 1.0;

  const alturaCopa = 3 + densidadCopa * 9;
  const elevRad = (Math.max(8, estadoSolar.elevacion) * Math.PI) / 180;
  const longitudSombra = alturaCopa / Math.tan(elevRad);

  const diffAng = Math.abs(((estadoSolar.azimut - arista.az + 180) % 180) - 90);
  const factorPerpendicular = Math.sin((diffAng * Math.PI) / 180);
  const bonoProyeccion = Math.min(0.24, (longitudSombra / 22) * factorPerpendicular * densidadCopa);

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
      fetch("grafo_america.json?v=21"),
      fetch("refugios.json?v=21"),
      fetch("comercios.json?v=21").catch(() => ({ ok: false }))
    ]);
    grafo = await resGrafo.json();
    refugios = await resRefugios.json();
    if (resComercios.ok) {
      comercios = await resComercios.json();
    }

    await sincronizarDesdeServidor();

    construirGrafoYCapas();
    dibujarRefugiosAbiertos();
    dibujarComercios();
    dibujarCapaAnegamientos();
    construirCatalogoBuscable();
  } catch (err) {
    mostrarToast("⚠️ Error cargando datos del mapa: " + err.message);
  }
}

function colorPorValor(val) {
  if (estadoSolar.modoEfectivoNoche) return "#065f46";
  if (val >= 0.58) return "#065f46";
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
    const riesgoTopografico = a.riesgo_agua || 0;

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
      d: a.d,
      s: sombraArb,
      k: a.k || 0.5,
      inundada: estaInundada,
      riesgoAgua: riesgoTopografico,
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

function distanciaPuntoASegmento([py, px], [ay, ax], [by, bx]) {
  const dx = bx - ax;
  const dy = by - ay;
  if (dx === 0 && dy === 0) return distanciaHaversine([py, px], [ay, ax]);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return distanciaHaversine([py, px], [ay + t * dy, ax + t * dx]);
}

function aristaMasCercana(coords) {
  if (!grafo) return { arista: null, distancia: Infinity };
  let mejor = null;
  let minD = Infinity;
  for (const a of grafo.aristas) {
    for (let i = 0; i < a.c.length - 1; i++) {
      const d = distanciaPuntoASegmento(coords, a.c[i], a.c[i + 1]);
      if (d < minD) {
        minD = d;
        mejor = a;
      }
    }
  }
  return { arista: mejor, distancia: minD };
}

function registrarReporteAnegamiento(direccionTexto, coords) {
  if (!dentroDeAmerica(coords[0], coords[1])) {
    mostrarToast("⚠️ El punto seleccionado está fuera de América.");
    return;
  }
  exigirVecinoVerificado(async () => {
    const { arista } = aristaMasCercana(coords);
    if (!arista) return;

    const dirFinal = (direccionTexto || arista.n).slice(0, 80);
    try {
      const res = await fetchAutenticado(`${API_BASE}/api/reportes/agua`, {
        method: "POST",
        body: JSON.stringify({
          arista_id: arista.id,
          direccion: dirFinal,
          lat: coords[0],
          lon: coords[1],
          coords_arista: arista.c
        })
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        mostrarToast("⚠️ " + (err.detail || "No se pudo guardar el reporte."));
        return;
      }
      await sincronizarDesdeServidor();
    } catch (e) {
      mostrarToast("⚠️ " + e.message);
      return;
    }

    mostrarAnegamientos = true;
    document.getElementById("toggle-anegamientos").checked = true;
    map.addLayer(capaAnegamientosGroup);

    dibujarCapaAnegamientos();
    construirGrafoYCapas();
    verificarExpiracionAnegamientos();
    map.setView(coords, 16);
    mostrarToast(`🌊 Anegamiento publicado en ${dirFinal} por 30 min.`);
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
  const minsRestantes = Math.max(0, Math.round((rep.expira - ahora) / 60000));
  const veces = historialAnegamientos[rep.aristaId] || 1;
  const idSeguro = escapeHTML(rep.aristaId);

  banner.classList.remove("oculto");
  banner.innerHTML = `
    <div class="banner-agua-top">
      <span>🌊 ¿<strong>${escapeHTML(rep.direccion)}</strong> sigue inundada? (${minsRestantes}m · ${veces} reg.)</span>
      <button class="btn-close" onclick="document.getElementById('banner-verificacion-agua').classList.add('oculto')">✕</button>
    </div>
    <div class="banner-agua-btns">
      <button class="btn-agua-ok" onclick="confirmarSigueInundada('${idSeguro}')">💧 Sí, sigue (+30m)</button>
      <button class="btn-agua-no" onclick="marcarYaBajoAgua('${idSeguro}')">☀️ Ya bajó el agua</button>
    </div>
  `;
}

window.confirmarSigueInundada = function (aristaId) {
  exigirVecinoVerificado(async () => {
    try {
      const res = await fetchAutenticado(`${API_BASE}/api/anegamientos/${encodeURIComponent(aristaId)}/confirmar`, {
        method: "POST"
      });
      if (!res.ok) return;
      await sincronizarDesdeServidor();
    } catch (_) {
      return;
    }
    dibujarCapaAnegamientos();
    verificarExpiracionAnegamientos();
    mostrarToast("💧 Alerta extendida 30 minutos más.");
  });
};

window.marcarYaBajoAgua = function (aristaId) {
  exigirVecinoVerificado(async () => {
    try {
      const res = await fetchAutenticado(`${API_BASE}/api/anegamientos/${encodeURIComponent(aristaId)}/bajo`, {
        method: "POST"
      });
      if (!res.ok) return;
      await sincronizarDesdeServidor();
    } catch (_) {
      return;
    }
    dibujarCapaAnegamientos();
    construirGrafoYCapas();
    verificarExpiracionAnegamientos();
    mostrarToast("☀️ Calle despejada nuevamente.");
  });
};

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
      const cotaTxt = a.elev_m ? ` · Cota DEM: ${a.elev_m} m` : "";
      L.polyline(a.c, {
        color: "#0284c7",
        weight: grosor,
        opacity: intensidad,
        dashArray: "6, 6",
        lineCap: "round"
      })
        .addTo(capaAnegamientosGroup)
        .bindPopup(
          `🌊 <strong>${escapeHTML(a.n)}</strong><br>` +
          `Riesgo topográfico bajo: <strong>${Math.round(riesgoTopografico * 100)}%</strong>${cotaTxt}<br>` +
          `Reportes vecinales históricos: <strong>${vecesReportada}</strong>`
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
        className: "pin-refugio-wrap siempre-visible",
        html: `<div class="pin-refugio-head" style="background:#0369a1;"><span>🌊</span></div><span class="pin-refugio-tag" style="border-color:#38bdf8;">Anegado (${mins}m · ${veces}x)</span>`,
        iconSize: [210, 30],
        iconAnchor: [14, 28]
      });

      L.marker([r.lat, r.lon], { icon: iconAgua, zIndexOffset: 950 })
        .addTo(capaAnegamientosGroup)
        .bindPopup(`🌊 <strong>${escapeHTML(r.direccion)}</strong><br>Anegamiento activo (${mins} min restantes)<br>Historial: ${veces}x`);
    });
}

function estaAbiertoAhora(refugio) {
  const hora = new Date().getHours();
  return refugio.horario.some(([inicio, fin]) => hora >= inicio && hora < fin);
}

function dibujarRefugiosAbiertos() {
  capaRefugiosGroup.clearLayers();
  const abiertos = refugios.filter(estaAbiertoAhora);

  abiertos.forEach((r) => {
    const icono = L.divIcon({
      className: "pin-refugio-wrap",
      html: `<div class="pin-refugio-head"><span>❄️</span></div><span class="pin-refugio-tag">${escapeHTML(r.nombre)}</span>`,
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
    salud: "#ef4444",
    gastro: "#f97316",
    club: "#10b981",
    comercio: "#38bdf8"
  };

  comercios.forEach((c) => {
    const estadoClima = reportesClimaComercios[c.id];
    const colorPin = estadoClima === "si" ? "#38bdf8" : (coloresTipo[c.t] || "#38bdf8");
    const sufijo = estadoClima === "si" ? " ❄️" : "";

    const icon = L.divIcon({
      className: "poi-comercio",
      html: `<span class="poi-pin-mini" style="background:${colorPin}"></span><span class="poi-label">${escapeHTML(c.n)}${sufijo}</span>`,
      iconSize: [175, 22],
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
      label: `❄️ ${r.nombre} (${r.categoria})`,
      nombre: r.nombre,
      lat: r.lat,
      lon: r.lon
    });
  });

  comercios.forEach((c) => {
    catalogoBuscable.push({
      label: `📍 ${c.n} (Comercio)`,
      nombre: c.n,
      lat: c.lat,
      lon: c.lon
    });
  });

  const callesMap = new Map();
  grafo.aristas.forEach((a) => {
    if (a.n && a.n !== "Sendero / Calle" && !callesMap.has(a.n)) {
      const mid = a.c[Math.floor(a.c.length / 2)];
      callesMap.set(a.n, mid);
    }
  });

  callesMap.forEach((coords, nombreCalle) => {
    catalogoBuscable.push({
      label: `🛣️ ${nombreCalle}, América`,
      nombre: nombreCalle,
      lat: coords[0],
      lon: coords[1]
    });
  });
}

function configurarAutocompletado(inputEl, listEl, esOrigen) {
  inputEl.addEventListener("input", () => {
    const q = inputEl.value.trim().toLowerCase();
    if (q.length < 2) {
      listEl.classList.add("oculto");
      return;
    }
    const matches = catalogoBuscable
      .filter((item) => item.label.toLowerCase().includes(q))
      .slice(0, 6);

    if (matches.length === 0) {
      listEl.classList.add("oculto");
      return;
    }

    listEl.innerHTML = "";
    matches.forEach((item) => {
      const div = document.createElement("div");
      div.className = "autocomplete-item";
      div.textContent = item.label;
      div.addEventListener("click", () => {
        listEl.classList.add("oculto");
        if (esOrigen) {
          detenerSeguimientoGPS();
          establecerOrigen(item.nombre, item.lat, item.lon);
          map.panTo([item.lat, item.lon]);
          if (destinoObj) calcularYRutar(true);
        } else {
          establecerDestino(item.nombre, item.lat, item.lon);
          if (origenObj) {
            calcularYRutar(true);
          } else {
            activarModoSeleccionMapa("origen");
            mostrarToast("🏁 Destino fijado. Tocá en el mapa tu punto de salida.");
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

  const enCatalogo =
    catalogoBuscable.find((item) => item.label.toLowerCase() === limpio.toLowerCase()) ||
    catalogoBuscable.find(
      (item) => !item.label.startsWith("🛣️") && item.nombre.toLowerCase().includes(limpio.toLowerCase())
    );
  if (enCatalogo) return enCatalogo;

  try {
    const query = encodeURIComponent(`${limpio}, América, Partido de Rivadavia, Buenos Aires, Argentina`);
    const url = `https://nominatim.openstreetmap.org/search?format=json&q=${query}&viewbox=-63.02,-35.46,-62.93,-35.52&bounded=1&limit=1`;
    const res = await fetch(url, { headers: { "Accept-Language": "es" } });
    const data = await res.json();
    if (data && data.length > 0) {
      return {
        nombre: limpio,
        lat: parseFloat(data[0].lat),
        lon: parseFloat(data[0].lon)
      };
    }
  } catch (_) {}

  const matchAltura = limpio.match(/^(.+?)\s+(\d+)$/);
  const nombreCalleBuscada = (matchAltura ? matchAltura[1] : limpio).toLowerCase();
  const altura = matchAltura ? parseInt(matchAltura[2], 10) : null;

  const tramosCalle = grafo.aristas.filter(
    (a) => a.n && a.n.toLowerCase().includes(nombreCalleBuscada)
  );

  if (tramosCalle.length > 0) {
    tramosCalle.sort((a, b) => a.c[0][0] - b.c[0][0] || a.c[0][1] - b.c[0][1]);
    let idx = Math.floor(tramosCalle.length / 2);
    if (altura !== null) {
      const fraccion = Math.min(0.95, Math.max(0.05, altura / 1000));
      idx = Math.min(tramosCalle.length - 1, Math.floor(fraccion * tramosCalle.length));
    }
    const tramoElegido = tramosCalle[idx];
    const puntoMedio = tramoElegido.c[Math.floor(tramoElegido.c.length / 2)];
    return {
      nombre: limpio,
      lat: puntoMedio[0],
      lon: puntoMedio[1]
    };
  }

  return null;
}

function abrirDrawerLugar(lugar) {
  const drawer = document.getElementById("drawer-detalle");
  const badge = document.getElementById("drawer-badge");
  const tags = document.getElementById("drawer-tags");
  const colabBox = document.getElementById("drawer-colab-clima");

  badge.textContent = lugar.esRefugio ? "❄️ Punto de Refresco Abierto" : "📍 Comercio / Espacio local";
  badge.className = lugar.esRefugio ? "drawer-badge" : "drawer-badge comercio";

  document.getElementById("drawer-titulo").textContent = lugar.nombre;
  document.getElementById("drawer-subtitulo").textContent = lugar.categoria;

  if (lugar.esRefugio) {
    tags.innerHTML = `
      ${lugar.aire ? '<span class="tag-item">❄️ Ambiente climatizado</span>' : ""}
      ${lugar.agua ? '<span class="tag-item">💧 Agua disponible</span>' : ""}
      <span class="tag-item">🟢 Abierto ahora</span>
    `;
    colabBox.innerHTML = "";
  } else {
    const estado = reportesClimaComercios[lugar.id];
    const idSeguro = escapeHTML(lugar.id);
    if (estado === "si") {
      tags.innerHTML = `<span class="tag-item">❄️ Climatizado (vecino verificado)</span>`;
    } else if (estado === "no") {
      tags.innerHTML = `<span class="tag-item" style="background:rgba(250,204,21,0.16);color:#fef08a;border-color:rgba(250,204,21,0.35);">🌡️ Sin climatizar</span>`;
    } else {
      tags.innerHTML = `<span class="tag-item" style="background:rgba(148,163,184,0.18);color:#cbd5e1;border-color:rgba(148,163,184,0.35);">❓ Climatización sin confirmar</span>`;
    }

    colabBox.innerHTML = `
      <button class="btn-colab-clima ${estado === "si" ? "activo-si" : ""}" onclick="reportarClimaComercio('${idSeguro}', 'si')">
        ❄️ Está climatizado
      </button>
      <button class="btn-colab-clima ${estado === "no" ? "activo-no" : ""}" onclick="reportarClimaComercio('${idSeguro}', 'no')">
        🌡️ No está climatizado
      </button>
    `;
  }

  document.getElementById("drawer-btn-ir").onclick = () => {
    establecerDestino(lugar.nombre, lugar.lat, lugar.lon);
    cerrarDrawerDetalle();
    if (!origenObj) {
      iniciarGPSVivo(true, () => {
        if (!origenObj) {
          activarModoSeleccionMapa("origen");
          mostrarToast("📍 Tocá tu punto de salida en el mapa o activá el GPS.");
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
      if (!res.ok) return;
      await sincronizarDesdeServidor();
    } catch (e) {
      mostrarToast("⚠️ " + e.message);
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
    mostrarToast("✅ Dato de climatización actualizado.");
  });
};

window.cerrarDrawerDetalle = function () {
  document.getElementById("drawer-detalle").classList.add("oculto");
};

window.cerrarModalAgua = function () {
  document.getElementById("modal-reporte-agua").classList.add("oculto");
  activarModoSeleccionMapa(null);
};

function abrirInspectorCuadra(arista, coords) {
  const sombraArb = calcularSombraArborea(arista);
  const pctSombra = Math.round(sombraArb * 100);
  const tempEst = estimarTemperaturaPunto(sombraArb, arista.k || 0.5).toFixed(1);
  const vecesInundada = historialAnegamientos[arista.id] || 0;
  const riesgoPct = Math.round((arista.riesgo_agua || 0) * 100);
  const cotaInfo = arista.elev_m ? ` · Cota ${arista.elev_m}m` : "";
  const nombreCalle = arista.n || "Calle de América";
  const idSeguro = escapeHTML(arista.id);

  const metaSombra = reportesSombraMeta[arista.id];
  const notaHoraReporte =
    metaSombra && metaSombra.hora
      ? `<div style="font-size:0.71rem;color:#94a3b8;margin-bottom:6px;">🕒 Último reporte vecinal a las <strong>${escapeHTML(metaSombra.hora)} hs</strong> (sol ${Math.round(metaSombra.elevacion)}° · copa ajustada ${Math.round(metaSombra.valor * 100)}%)</div>`
      : "";

  if (marcadorInspeccion) map.removeLayer(marcadorInspeccion);
  marcadorInspeccion = L.circleMarker(coords, {
    radius: 8,
    fillColor: "#facc15",
    color: "#0f172a",
    weight: 2.5,
    fillOpacity: 1
  }).addTo(map);

  const panel = document.getElementById("inspector-punto");
  panel.classList.remove("oculto");
  panel.innerHTML = `
    <div class="modal-header">
      <span class="modal-titulo">📍 ${escapeHTML(nombreCalle)}${cotaInfo}</span>
      <button class="btn-close" onclick="cerrarInspector()">✕</button>
    </div>
    ${notaHoraReporte}
    <div class="burbuja-metricas">
      <div class="metrica-box">
        <span class="metrica-valor">🌳 ${pctSombra}%</span>
        <span class="metrica-label">Sombra ahora</span>
      </div>
      <div class="metrica-box">
        <span class="metrica-valor">🌡️ ${tempEst}°C</span>
        <span class="metrica-label">Temp. estimada</span>
      </div>
      <div class="metrica-box">
        <span class="metrica-valor" style="color:#38bdf8;">🌊 ${riesgoPct}% (${vecesInundada}x)</span>
        <span class="metrica-label">Bajo DEM / Rep.</span>
      </div>
    </div>
    <div class="acciones-ab-rapidas">
      <button class="btn-ab-punto origen" id="btn-insp-origen">🟢 Salir desde acá</button>
      <button class="btn-ab-punto destino" id="btn-insp-destino">🏁 Ir hasta acá</button>
    </div>
    <div class="acciones-reporte">
      <button class="btn-reporte" onclick="reportarCuadra('${idSeguro}', 0.15)">
        🪓 Menos sombra (poda)
      </button>
      <button class="btn-reporte" onclick="reportarCuadra('${idSeguro}', 0.88)">
        🌿 Más árboles
      </button>
    </div>
    <button class="btn-whatsapp" id="btn-insp-agua" style="background:#0284c7;color:#fff;margin-top:6px;">
      🌊 Reportar calle anegada acá (30 min)
    </button>
  `;

  document.getElementById("btn-insp-origen").onclick = () => usarPuntoComoOrigen(nombreCalle, coords[0], coords[1]);
  document.getElementById("btn-insp-destino").onclick = () => usarPuntoComoDestino(nombreCalle, coords[0], coords[1]);
  document.getElementById("btn-insp-agua").onclick = () => {
    registrarReporteAnegamiento(nombreCalle, coords);
    cerrarInspector();
  };
}

window.usarPuntoComoOrigen = function (nombre, lat, lon) {
  detenerSeguimientoGPS();
  establecerOrigen(nombre, lat, lon);
  cerrarInspector();
  if (destinoObj) {
    calcularYRutar(true);
  } else {
    activarModoSeleccionMapa("destino");
    mostrarToast("🟢 Origen fijado. Ahora tocá tu destino o escribilo abajo.");
  }
};

window.usarPuntoComoDestino = function (nombre, lat, lon) {
  establecerDestino(nombre, lat, lon);
  cerrarInspector();
  if (!origenObj) {
    iniciarGPSVivo(true, () => {
      if (!origenObj) {
        activarModoSeleccionMapa("origen");
        mostrarToast("🏁 Destino fijado. Tocá en el mapa tu punto de salida.");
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
      if (!res.ok) return;
      const data = await res.json();
      if (data && data.hora_reporte) {
        infoAjuste = ` (registrado a las ${data.hora_reporte} hs · copa ajustada ${Math.round(data.copa_base * 100)}%)`;
      }
      await sincronizarDesdeServidor();
    } catch (e) {
      mostrarToast("⚠️ " + e.message);
      return;
    }

    construirGrafoYCapas();
    cerrarInspector();
    if (origenObj && destinoObj) calcularYRutar(false);
    mostrarToast(`🌳 Aporte guardado${infoAjuste}.`);
  });
};

function establecerOrigen(nombre, lat, lon) {
  origenObj = { nombre, lat, lon };
  document.getElementById("input-origen").value = nombre;
  document.getElementById("banner-onboarding").classList.add("oculto");

  if (!marcadorOrigen) {
    marcadorOrigen = L.circleMarker([lat, lon], {
      radius: 9,
      fillColor: "#34d399",
      color: "#064e3b",
      weight: 3,
      fillOpacity: 1
    }).addTo(map);
  } else {
    marcadorOrigen.setLatLng([lat, lon]);
  }
  marcadorOrigen.bindPopup(`🟢 Punto A: ${escapeHTML(nombre)}`);
}

function establecerDestino(nombre, lat, lon) {
  destinoObj = { nombre, lat, lon };
  document.getElementById("input-destino").value = nombre;
  if (!marcadorDestino) {
    marcadorDestino = L.circleMarker([lat, lon], {
      radius: 9,
      fillColor: "#ef4444",
      color: "#ffffff",
      weight: 3,
      fillOpacity: 1
    }).addTo(map);
  } else {
    marcadorDestino.setLatLng([lat, lon]);
  }
  marcadorDestino.bindPopup(`🏁 Punto B: ${escapeHTML(nombre)}`);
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

      establecerOrigen("Mi ubicación (GPS en vivo)", lat, lon);
      if (marcadorOrigen) {
        marcadorOrigen.setStyle({ fillColor: "#38bdf8", color: "#ffffff" });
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
    marcadorOrigen.setStyle({ fillColor: "#34d399", color: "#064e3b" });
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

  // Desplegar lista completa de pasos al tocar la barra superior
  const barraPasos = document.getElementById("barra-paso-a-paso");
  if (barraPasos) {
    barraPasos.style.cursor = "pointer";
    barraPasos.addEventListener("click", () => {
      if (pasosRutaActivos.length <= 1) return;
      listaPasosExpandida = !listaPasosExpandida;
      renderizarBarraPasoAPaso(pasosRutaActivos);
    });
  }

  // Brújula y rotación de mapa
  document.getElementById("btn-brujula").addEventListener("click", () => {
    if (map && typeof map.setBearing === "function") {
      map.setBearing(0);
      actualizarBrujulaVisual();
      mostrarToast("🧭 Mapa orientado con el Norte arriba.");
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

  // Panel de Noticias Climáticas Argentina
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
        mostrarToast("📍 No pudimos acceder al GPS. Tocá tu calle de salida en el mapa.");
      } else {
        mostrarToast("📍 GPS en vivo activado.");
      }
    });
  });

  document.getElementById("btn-toggle-capas").addEventListener("click", (e) => {
    e.stopPropagation();
    const pop = document.getElementById("popover-capas");
    const abierto = !pop.classList.contains("oculto");
    pop.classList.toggle("oculto");
    document.getElementById("flecha-capas").textContent = abierto ? "▾" : "▴";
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
    const encontrado = await geocodificarDireccionAmerica(dir);
    if (encontrado) {
      registrarReporteAnegamiento(encontrado.nombre, [encontrado.lat, encontrado.lon]);
      cerrarModalAgua();
    } else {
      mostrarToast("⚠️ No encontramos esa calle. Tocá '👆 Mapa' para marcarla directo.");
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
    establecerOrigen(destinoObj.nombre, destinoObj.lat, destinoObj.lon);
    establecerDestino(temp.nombre, temp.lat, temp.lon);
    calcularYRutar(true);
  });

  async function procesarInputOrigen() {
    document.getElementById("sugerencias-origen").classList.add("oculto");
    const val = document.getElementById("input-origen").value;
    const encontrado = await geocodificarDireccionAmerica(val);
    if (encontrado) {
      detenerSeguimientoGPS();
      establecerOrigen(encontrado.nombre, encontrado.lat, encontrado.lon);
      map.panTo([encontrado.lat, encontrado.lon]);
      if (destinoObj) calcularYRutar(true);
    } else {
      mostrarToast("⚠️ No encontramos esa calle de origen en América.");
    }
  }

  async function procesarInputDestino() {
    document.getElementById("sugerencias-destino").classList.add("oculto");
    const val = document.getElementById("input-destino").value;
    const encontrado = await geocodificarDireccionAmerica(val);
    if (encontrado) {
      establecerDestino(encontrado.nombre, encontrado.lat, encontrado.lon);
      if (origenObj) {
        calcularYRutar(true);
      } else {
        map.panTo([encontrado.lat, encontrado.lon]);
        iniciarGPSVivo(true, () => {
          if (!origenObj) {
            activarModoSeleccionMapa("origen");
            mostrarToast("🏁 Destino listo. Tocá tu punto de salida en el mapa.");
          }
        });
      }
    } else {
      mostrarToast("⚠️ No encontramos ese destino en América.");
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
      mostrarToast("📍 Seguimiento GPS pausado.");
      return;
    }
    iniciarGPSVivo(true, () => {
      if (!origenObj) {
        activarModoSeleccionMapa("origen");
        mostrarToast("📍 Sin señal GPS. Tocá tu punto de salida en el mapa.");
      } else {
        mostrarToast("📍 GPS en vivo activado: el punto sigue tu caminata.");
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
    document.getElementById("flecha-capas").textContent = "▾";
    document.getElementById("sugerencias-origen").classList.add("oculto");
    document.getElementById("sugerencias-destino").classList.add("oculto");
    document.getElementById("panel-noticias-clima").classList.add("oculto");
    cerrarDrawerDetalle();

    const coords = [e.latlng.lat, e.latlng.lng];
    const { arista, distancia } = aristaMasCercana(coords);
    const nombreCalle = arista && distancia < 65 ? arista.n : "Punto en el mapa";

    if (seleccionandoEnMapa === "origen") {
      detenerSeguimientoGPS();
      establecerOrigen(nombreCalle, coords[0], coords[1]);
      activarModoSeleccionMapa(null);
      if (destinoObj) calcularYRutar(true);
    } else if (seleccionandoEnMapa === "destino") {
      establecerDestino(nombreCalle, coords[0], coords[1]);
      activarModoSeleccionMapa(null);
      if (origenObj) calcularYRutar(true);
    } else if (seleccionandoEnMapa === "agua") {
      registrarReporteAnegamiento(nombreCalle, coords);
      cerrarModalAgua();
    } else if (arista && distancia < 75) {
      abrirInspectorCuadra(arista, coords);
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
        mostrarToast("❄️ Tocá dónde estás en el mapa para llevarte al lugar fresco más cercano.");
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
      establecerDestino(mejorRefugio.nombre, mejorRefugio.lat, mejorRefugio.lon);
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

function nodoMasCercano(coords) {
  let mejorId = null;
  let minD = Infinity;
  for (const [id, nCoords] of Object.entries(grafo.nodos)) {
    if (!adyacencia[id] || adyacencia[id].length === 0) continue;
    const d = distanciaHaversine(coords, nCoords);
    if (d < minD) {
      minD = d;
      mejorId = id;
    }
  }
  return mejorId;
}

// --- DIJKSTRA CON BINARY MIN-HEAP O(E log V) ---
function dijkstra(inicioId, finId, tipo) {
  const dist = {};
  const prev = {};
  const visitados = new Set();
  const pq = new MinHeap();

  for (const id of Object.keys(grafo.nodos)) {
    dist[id] = Infinity;
  }
  dist[inicioId] = 0;
  pq.push(inicioId, 0);

  const hayAlertaLluvia =
    alertaSMNActiva.texto.includes("tormenta") ||
    alertaSMNActiva.texto.includes("lluvia") ||
    (weatherCodeReal >= 51 && weatherCodeReal <= 99);

  while (pq.size > 0) {
    const actual = pq.pop();
    const u = actual.node;
    if (visitados.has(u)) continue;
    if (u === finId) break;
    visitados.add(u);

    for (const arista of adyacencia[u] || []) {
      if (visitados.has(arista.to)) continue;
      let peso = arista.d;
      const penalizacionAguaActiva = arista.inundada ? 18.0 : 0;
      const penalizacionDEM =
        hayAlertaLluvia && (arista.riesgoAgua || 0) >= 0.65 ? (arista.riesgoAgua || 0) * 6.5 : 0;
      const penalizacionHidrica = penalizacionAguaActiva + penalizacionDEM;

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
  return camino;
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
    } else {
      grupos.push({
        nombre,
        metros: t.d,
        pInicio,
        pFin,
        rumboEntrada: rumbo,
        rumboSalida: rumbo
      });
    }
  }

  const pasos = [];
  for (let i = 0; i < grupos.length; i++) {
    const actual = grupos[i];
    const distRedondeada = Math.max(10, Math.round(actual.metros / 10) * 10);

    if (i < grupos.length - 1) {
      const siguiente = grupos[i + 1];
      const delta = ((siguiente.rumboEntrada - actual.rumboSalida + 540) % 360) - 180;
      let giroTexto = "continuá";
      let icono = "⬆️";

      if (delta > 32 && delta <= 135) {
        giroTexto = "doblá a la derecha";
        icono = "↱";
      } else if (delta < -32 && delta >= -135) {
        giroTexto = "doblá a la izquierda";
        icono = "↰";
      } else if (Math.abs(delta) > 135) {
        giroTexto = "retomá";
        icono = "↩️";
      }

      pasos.push({
        icono,
        principal: `Seguí ${distRedondeada} m por ${actual.nombre} y ${giroTexto} en ${siguiente.nombre}`,
        secundario: `Paso ${i + 1} de ${grupos.length} · Tocá para ${listaPasosExpandida ? "contraer" : "ver todos los giros"}`
      });
    } else {
      pasos.push({
        icono: "🏁",
        principal: `Caminá ${distRedondeada} m por ${actual.nombre} hasta llegar a destino`,
        secundario: `Tramo final · ${destinoObj ? destinoObj.nombre : ""}`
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
      .map((p) => `${p.icono} ${escapeHTML(p.principal)}`)
      .join("<br>");
    secEl.innerHTML = `<div style="margin-top:4px;line-height:1.45;color:#e2e8f0;">${resto}</div>`;
  } else {
    secEl.textContent = p0.secundario;
  }
  barra.classList.remove("oculto");
}

window.compartirWhatsApp = function (nombreDestino, porcentajeSombra, minutos, metros, ahorroTexto = "") {
  const extraAhorro = ahorroTexto ? ` (${ahorroTexto})` : "";
  const linkMapa = construirUrlCompartible();
  const texto = `🌿 *SendaVerde América* (por Herrgero): Recorrido desde *${origenObj.nombre}* hasta *${nombreDestino}* (${metros} m · ~${minutos} min · ${porcentajeSombra}% sombra${extraAhorro}).\n🗺️ Ver ruta en el mapa: ${linkMapa}`;
  window.open(`https://wa.me/?text=${encodeURIComponent(texto)}`, "_blank", "noopener,noreferrer");
};

function calcularYRutar(ajustarZoom = true) {
  if (!origenObj || !destinoObj || !grafo) return;

  const nodoInicio = nodoMasCercano([origenObj.lat, origenObj.lon]);
  const nodoFin = nodoMasCercano([destinoObj.lat, destinoObj.lon]);
  const tramos = dijkstra(nodoInicio, nodoFin, modoRuta);

  capaRutaGroup.clearLayers();
  if (tramos.length === 0) return;

  const puntosRuta = [];
  for (const t of tramos) {
    puntosRuta.push(...t.c);
  }

  const metricasActual = resumirMetricasTramos(tramos);

  let badgeComparadorHtml = "";
  let ahorroWhatsapp = "";

  if (!estadoSolar.modoEfectivoNoche) {
    if (modoRuta !== "directa") {
      const tramosDirecta = dijkstra(nodoInicio, nodoFin, "directa");
      const metricasDirecta = resumirMetricasTramos(tramosDirecta);
      const ahorroTemp = +(metricasDirecta.tempMedia - metricasActual.tempMedia).toFixed(1);
      const ahorroSolMetros = Math.max(0, metricasDirecta.metrosSolDirecto - metricasActual.metrosSolDirecto);

      if (ahorroTemp >= 0.2 || ahorroSolMetros >= 15) {
        const partes = [];
        if (ahorroTemp >= 0.2) partes.push(`❄️ -${ahorroTemp.toFixed(1)}°C menos`);
        if (ahorroSolMetros >= 15) partes.push(`☀️ -${ahorroSolMetros} m de sol directo`);
        ahorroWhatsapp = partes.join(" · ");
        badgeComparadorHtml = `<div style="font-size:0.72rem;font-weight:700;color:#a7f3d0;background:rgba(16,185,129,0.16);border:1px solid rgba(52,211,153,0.35);border-radius:8px;padding:3px 8px;">Ahorro vs. camino directo: <strong>${escapeHTML(ahorroWhatsapp)}</strong></div>`;
      } else {
        badgeComparadorHtml = `<div style="font-size:0.71rem;font-weight:600;color:#cbd5e1;">✅ Este ya es el trayecto óptimo disponible en esta zona.</div>`;
      }
    } else {
      const tramosSombra = dijkstra(nodoInicio, nodoFin, "sombra");
      const metricasSombra = resumirMetricasTramos(tramosSombra);
      const difTemp = +(metricasActual.tempMedia - metricasSombra.tempMedia).toFixed(1);
      if (difTemp >= 0.3) {
        badgeComparadorHtml = `<div style="font-size:0.71rem;font-weight:700;color:#fef08a;background:rgba(250,204,21,0.14);border:1px solid rgba(250,204,21,0.35);border-radius:8px;padding:3px 8px;">💡 Tip: en modo <strong>🌳 Más sombra</strong> bajás <strong>${difTemp.toFixed(1)}°C</strong> en este viaje.</div>`;
      }
    }
  }

  L.polyline(puntosRuta, {
    color: modoRuta === "sombra" ? "#a3e635" : "#ffffff",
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
    for (const t of tramos) {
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

  pasosRutaActivos = generarPasosNavegacion(tramos);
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
    sombra: "🌳 Más sombra",
    fresca: "❄️ Más fresca",
    directa: "⚡ Más directa"
  };

  const burbuja = document.getElementById("burbuja-ruta");
  burbuja.classList.remove("oculto");
  burbuja.innerHTML = `
    <div class="ruta-compacta-top">
      <span>${nombresModo[modoRuta]} · ${escapeHTML(origenObj.nombre)} → ${escapeHTML(destinoObj.nombre)}</span>
      <button class="btn-close" style="width:22px;height:22px;font-size:0.75rem;" onclick="document.getElementById('burbuja-ruta').classList.add('oculto')">✕</button>
    </div>
    <div class="ruta-compacta-stats">
      <span>🌳 ${porcentajeSombra}% sombra · ⏱️ ${minutosCaminando} min (${Math.round(metrosTotales)} m) · 🌡️ ${tempPromedioRuta}°C</span>
      <button class="btn-wsp-mini" id="btn-wsp-ruta">📲 WhatsApp</button>
    </div>
    ${badgeComparadorHtml}
  `;

  document.getElementById("btn-wsp-ruta").onclick = () => {
    compartirWhatsApp(destinoObj.nombre, porcentajeSombra, minutosCaminando, Math.round(metrosTotales), ahorroWhatsapp);
  };
}