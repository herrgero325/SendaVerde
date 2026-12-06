let map;
let capaSatelite, capaEtiquetasSat;
let capaRedCompletaGroup, capaAnegamientosGroup, capaComerciosGroup, capaRefugiosGroup, capaRutaGroup;
let renderizadorCanvas; // 4. Renderizador Canvas de Leaflet para ~2200 aristas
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
let horaSimuladaDecimal = null; // 3. null = hora real; numero 0..23.5 = simulada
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
let tempAmbienteReal = 26.0;
let termicaReal = 26.0;
let weatherCodeReal = 0;
let esDiaMeteorologico = 1;
let precip1hMm = 0.0;
let precip24hMm = 0.0;
let alertaSMNActiva = { nivel: "ninguna", texto: "sin avisos" };
let smnFuenteOficial = false; // true solo si el servidor pudo leer las alertas oficiales del SMN completas
let smnFuentes = { alertas: false, temperaturas: false }; // que producto del SMN se pudo leer: alertas y advertencias / temperaturas extremas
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
const INTERVALO_SOMBRA_MS = 5 * 60 * 1000; // 4. Recalculo de sombra cada 5 minutos
const BOUNDS_AMERICA = { minLat: -35.53, maxLat: -35.45, minLon: -63.03, maxLon: -62.92 };

// Debe coincidir con RADIO_MAX_REPORTE_METROS en api/main.py (el servidor es quien lo hace cumplir).
const RADIO_REPORTE_METROS = 200;

const NIVELES_AGUA = {
  cubre_el_cordon: "Cubre el cordon",
  pasa_el_tobillo: "Pasa el tobillo",
  no_se_cruza_a_pie: "No se cruza a pie",
  no_pasa_un_auto: "No pasa un auto"
};

const API_BASE =
  window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1"
    ? ""
    : "https://sendaverde-api.onrender.com";

let toastTimer = null;
