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

// --- COLA DE APORTES SIN CONEXION ---
// Si el vecino esta logueado y no hay internet (o el servidor no responde) al enviar un aporte,
// se guarda aca y se manda solo cuando vuelve la conexion. El token NO se guarda en la cola:
// se agrega recien al enviar. Los reportes de agua vencen a los 30 min (igual que en el mapa).
const COLA_OFFLINE_KEY = "sendaverde_cola_offline";
const COLA_OFFLINE_MAX = 20;
const COLA_EDAD_DEFAULT_MS = 24 * 60 * 60 * 1000;
let vaciandoColaOffline = false;

function leerColaOffline() {
  try {
    const q = JSON.parse(localStorage.getItem(COLA_OFFLINE_KEY) || "[]");
    return Array.isArray(q) ? q : [];
  } catch (_) {
    return [];
  }
}

function guardarColaOffline(cola) {
  try {
    localStorage.setItem(COLA_OFFLINE_KEY, JSON.stringify(cola.slice(-COLA_OFFLINE_MAX)));
  } catch (_) {}
}

function edadMaximaCola(url) {
  return /\/api\/(reportes\/agua|anegamientos\/)/.test(url) ? DURACION_ANEGAMIENTO_MS : COLA_EDAD_DEFAULT_MS;
}

function encolarAporte(url, options) {
  const cola = leerColaOffline();
  const item = { url, method: (options.method || "POST").toUpperCase(), body: options.body || null, ts: Date.now() };
  const repetido = cola.some((q) => q.url === item.url && q.method === item.method && q.body === item.body);
  if (!repetido) cola.push(item);
  guardarColaOffline(cola);
}

function refrescarCapasTrasSync() {
  try {
    verificarExpiracionAnegamientos();
    construirGrafoYCapas();
    dibujarCapaAnegamientos();
  } catch (_) {}
}

async function vaciarColaOffline() {
  if (vaciandoColaOffline || !navigator.onLine) return;
  if (!usuarioVecino || !usuarioVecino.token) return;
  const cola = leerColaOffline();
  if (cola.length === 0) return;

  vaciandoColaOffline = true;
  let enviados = 0;
  try {
    const ahora = Date.now();
    const restantes = [];
    for (let i = 0; i < cola.length; i++) {
      const it = cola[i];
      if (ahora - it.ts > edadMaximaCola(it.url)) continue; // vencido: se descarta
      try {
        const res = await fetch(it.url, {
          method: it.method,
          body: it.body,
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${usuarioVecino.token}` }
        });
        if (res.ok) {
          enviados++;
          continue;
        }
        if (res.status === 401 || res.status === 429 || res.status >= 500) {
          restantes.push(it, ...cola.slice(i + 1)); // reintentar mas tarde
          break;
        }
        // otro 4xx (validacion, duplicado, etc.): no tiene sentido reintentar, se descarta
      } catch (_) {
        restantes.push(it, ...cola.slice(i + 1));
        break;
      }
    }
    guardarColaOffline(restantes);
  } finally {
    vaciandoColaOffline = false;
  }
  if (enviados > 0) {
    await sincronizarDesdeServidor();
    refrescarCapasTrasSync();
    mostrarToast(enviados === 1 ? "Se envio 1 aporte pendiente." : `Se enviaron ${enviados} aportes pendientes.`);
  }
}

async function fetchAutenticado(url, options = {}) {
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {})
  };
  if (usuarioVecino && usuarioVecino.token) {
    headers["Authorization"] = `Bearer ${usuarioVecino.token}`;
  }
  const esEscritura = (options.method || "GET").toUpperCase() !== "GET";
  let res;
  try {
    if (esEscritura && !navigator.onLine) throw new TypeError("sin conexion");
    res = await fetch(url, { ...options, headers });
  } catch (err) {
    if (esEscritura && err instanceof TypeError && usuarioVecino && usuarioVecino.token) {
      encolarAporte(url, options);
      const e = new Error("Sin conexion: tu aporte quedo guardado y se enviara solo cuando vuelva internet.");
      e.encolado = true;
      throw e;
    }
    throw err;
  }
  if (res.status === 401) {
    usuarioVecino = null;
    localStorage.removeItem("sendaverde_usuario");
    actualizarUIUsuario();
    abrirModalLogin();
    throw new Error("Sesion vencida o no iniciada.");
  }
  return res;
}

// --- AVISO DE CONEXION / "SERVIDOR DESPERTANDO" ---
// La API gratuita de Render se duerme; la primera llamada puede tardar ~1 minuto.
// Mientras tanto el mapa sigue usable con los datos locales y mostramos un aviso claro.
let vigilandoServidor = false;

function mostrarAvisoServidor(texto) {
  const el = document.getElementById("aviso-servidor");
  if (!el) return;
  el.textContent = texto;
  el.classList.remove("oculto");
}

function ocultarAvisoServidor() {
  const el = document.getElementById("aviso-servidor");
  if (el) el.classList.add("oculto");
}

async function pingServidor(timeoutMs) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${API_BASE}/api/health?_t=${Date.now()}`, { signal: ctrl.signal, cache: "no-store" });
    return res.status < 500; // 5xx = el hosting todavia esta levantando la instancia
  } catch (_) {
    return false;
  } finally {
    clearTimeout(t);
  }
}

async function vigilarServidor() {
  if (vigilandoServidor) return;
  vigilandoServidor = true;
  const inicio = Date.now();
  let mostrado = false;
  const textoEspera = () =>
    navigator.onLine
      ? "Conectando con el servidor… la primera vez puede tardar hasta 1 minuto. Podes seguir usando el mapa."
      : "Sin conexion: se muestran los ultimos datos guardados.";
  const timerAviso = setTimeout(() => {
    mostrado = true;
    mostrarAvisoServidor(textoEspera());
  }, 2500);

  let ok = await pingServidor(8000);
  let espera = 3000;
  while (!ok && Date.now() - inicio < 120000) {
    mostrado = true;
    mostrarAvisoServidor(textoEspera());
    await new Promise((r) => setTimeout(r, espera));
    espera = Math.min(espera * 1.5, 10000);
    ok = await pingServidor(10000);
  }
  clearTimeout(timerAviso);
  vigilandoServidor = false;

  if (ok) {
    ocultarAvisoServidor();
    if (mostrado) {
      await sincronizarDesdeServidor();
      refrescarCapasTrasSync();
    }
    vaciarColaOffline();
  } else {
    mostrarAvisoServidor("No pudimos conectar con el servidor. El mapa funciona con los ultimos datos guardados.");
  }
}

window.addEventListener("offline", () => mostrarAvisoServidor("Sin conexion: se muestran los ultimos datos guardados."));
window.addEventListener("online", () => {
  ocultarAvisoServidor();
  vaciarColaOffline();
  vigilarServidor();
});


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
