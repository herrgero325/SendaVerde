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
              zonasStr.includes("noroeste de buenos aires")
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
      detectada = { nivel: "amarilla", texto: "Alerta amarilla por tormentas" };
    } else if (weatherCodeReal === 65 || weatherCodeReal === 82 || precip1hMm >= 2.0) {
      detectada = { nivel: "amarilla", texto: "Alerta amarilla por lluvias" };
    } else if (vientoKmh >= 50) {
      detectada = { nivel: "amarilla", texto: "Alerta amarilla por vientos" };
    } else if (maxCalor >= 35) {
      detectada = { nivel: "amarilla", texto: "Alerta amarilla por calor" };
    } else {
      detectada = { nivel: "ninguna", texto: "sin alertas" };
    }
  }

  alertaSMNActiva = detectada;
  actualizarBarraEstadoCompacta();

  const badgeEl = document.getElementById("clima-alerta-badge");
  if (badgeEl) {
    badgeEl.textContent = alertaSMNActiva.nivel === "ninguna" ? "Sin alerta" : alertaSMNActiva.texto;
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
  `;
}
