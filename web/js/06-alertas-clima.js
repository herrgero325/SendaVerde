// --- ALERTAS SMN Y NOTICIAS CLIMATICAS ---
async function actualizarAlertaMeteorologicaAmerica(vientoKmh = 0, probTormentaProxima = false) {
  let detectada = null;

  try {
    const resSMN = await fetch(`${API_BASE}/api/alerta-smn?_t=` + Date.now());
    if (resSMN.ok) {
      const alertas = await resSMN.json();
      if (Array.isArray(alertas) && alertas.length > 0) {
        // El servidor ya filtra: solo llegan alertas que nombran a Rivadavia/America/noroeste bonaerense.
        const relevante = alertas[0];

        if (relevante) {
          const tituloRaw = JSON.stringify(relevante).toLowerCase();
          const lvl = Number(relevante.level || 0);
          let nivel = "amarilla";
          let prefijo = "Alerta amarilla del SMN";
          if (tituloRaw.includes("roja") || lvl === 5) {
            nivel = "roja";
            prefijo = "Alerta roja del SMN";
          } else if (tituloRaw.includes("naranja") || lvl === 4) {
            nivel = "naranja";
            prefijo = "Alerta naranja del SMN";
          }

          let fenomeno = "por tormentas";
          if (tituloRaw.includes("lluvia")) fenomeno = "por lluvias";
          else if (tituloRaw.includes("viento")) fenomeno = "por vientos";
          else if (tituloRaw.includes("calor")) fenomeno = "por calor extremo";

          detectada = { nivel, texto: `${prefijo} ${fenomeno}` };
        }
      }
    }
  } catch (_) {}

  if (!detectada) {
    const maxCalor = Math.max(tempAmbienteReal, termicaReal);
    if (weatherCodeReal >= 95 || probTormentaProxima || precip1hMm >= 5.0) {
      detectada = { nivel: "amarilla", texto: "Aviso estimado: tormenta probable" };
    } else if (weatherCodeReal === 65 || weatherCodeReal === 82 || precip1hMm >= 2.0) {
      detectada = { nivel: "amarilla", texto: "Aviso estimado: lluvia fuerte" };
    } else if (vientoKmh >= 50) {
      detectada = { nivel: "amarilla", texto: "Aviso estimado: viento fuerte" };
    } else if (maxCalor >= 35) {
      detectada = { nivel: "amarilla", texto: "Aviso estimado: calor intenso" };
    } else {
      detectada = { nivel: "ninguna", texto: "sin avisos" };
    }
  }

  alertaSMNActiva = detectada;
  actualizarBarraEstadoCompacta();

  const badgeEl = document.getElementById("clima-alerta-badge");
  if (badgeEl) {
    badgeEl.textContent = alertaSMNActiva.nivel === "ninguna" ? "Sin avisos" : alertaSMNActiva.texto;
    badgeEl.className = "clima-alerta-pill";
    if (alertaSMNActiva.nivel === "amarilla") badgeEl.classList.add("alerta-amarilla");
    else if (alertaSMNActiva.nivel === "naranja" || alertaSMNActiva.nivel === "roja") badgeEl.classList.add("alerta-roja");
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
    alertaBox.innerHTML = `<strong>America - Partido de Rivadavia:</strong> Sin avisos estimados (${escapeHTML(lluviaResumen)}). Las alertas oficiales estan en el mapa del SMN (mas abajo).`;
  }

  listaEl.innerHTML = `
    <a class="noticia-item" href="https://www.smn.gob.ar/alertas" target="_blank" rel="noopener noreferrer">
      <div class="noticia-titulo">Sistema de Alerta Temprana (SAT) - Servicio Meteorologico Nacional</div>
      <div class="noticia-meta">Consulta el mapa oficial de alertas para Buenos Aires y todo el pais</div>
    </a>
  `;
}
