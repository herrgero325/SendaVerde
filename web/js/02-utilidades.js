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

// Para IDs que se insertan dentro de data-args='["${id}"]' (JSON en un atributo HTML).
// escapeHTML no alcanza: una comilla o un caracter raro romperia el JSON. Dejamos solo
// caracteres seguros (los IDs del proyecto son alfanumericos con - _ . :).
function idSeguroJs(id) {
  return String(id ?? "").replace(/[^A-Za-z0-9_\-.:]/g, "");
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

function formatearHoraDecimal(val) {
  const totalMin = Math.round(Number(val) * 60);
  const h = Math.floor(totalMin / 60) % 24;
  const m = totalMin % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")} h`;
}

function construirFechaDesdeHoraDecimal(val) {
  const ahora = new Date();
  const totalMin = Math.round(Number(val) * 60);
  const h = Math.floor(totalMin / 60) % 24;
  const m = totalMin % 60;
  return new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate(), h, m, 0);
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
      this.heap[idx] = parent;
      this.heap[parentIdx] = element;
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

function mostrarToast(texto, duracionMs = 3600) {
  const el = document.getElementById("toast-mensaje");
  if (!el) return;
  el.textContent = texto;
  el.classList.remove("oculto");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.add("oculto");
  }, duracionMs);
}

// --- DELEGACION DE EVENTOS: reemplaza los onclick="..." inline (permite CSP sin 'unsafe-inline') ---
// Los botones llevan data-accion="nombreDeFuncionGlobal" y, opcional, data-args='["a", 1]'.
const ACCIONES_PERMITIDAS = new Set(["cambiarModoAuth", "cerrarDrawerDetalle", "cerrarInspector", "cerrarModalAgua", "cerrarModalFeedback", "cerrarModalLogin", "cerrarPanelAjustes", "cerrarResumenSemanal", "cerrarSesionVecino", "confirmarSigueInundada", "enviarFeedbackVecino", "enviarFormularioAuth", "marcarYaBajoAgua", "ocultarElemento", "reenviarCodigoOTP", "reportarClimaComercio", "reportarCuadra", "verificarCodigoOTP"]);

window.ocultarElemento = function (id) {
  const el = document.getElementById(id);
  if (el) el.classList.add("oculto");
};

document.addEventListener("click", (ev) => {
  const el = ev.target instanceof Element ? ev.target.closest("[data-accion]") : null;
  if (!el) return;
  const nombre = el.getAttribute("data-accion");
  if (!ACCIONES_PERMITIDAS.has(nombre) || typeof window[nombre] !== "function") return;
  let args = [];
  try {
    const crudo = el.getAttribute("data-args");
    if (crudo) args = JSON.parse(crudo);
  } catch (_) {}
  window[nombre](...(Array.isArray(args) ? args : []));
});
