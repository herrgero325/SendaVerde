// --- ALERTAS SMN Y NOTICIAS CLIMATICAS ---
async function actualizarAlertaMeteorologicaAmerica(vientoKmh = 0, probTormentaProxima = false) {
  let detectada = null;

  try {
    const resSMN = await fetch(`${API_BASE}/api/alerta-smn?_t=` + Date.now());
    if (resSMN.ok) {
      const datos = await resSMN.json();
      const alertas = Array.isArray(datos) ? datos : datos.alertas || [];
      smnFuenteOficial = !Array.isArray(datos) && datos.fuenteOficial === true;
      const f = !Array.isArray(datos) && datos.fuentes ? datos.fuentes : {};
      smnFuentes = smnFuenteOficial ? { alertas: true, temperaturas: true } : { alertas: f.alertas === true, temperaturas: f.temperaturas === true };
      if (alertas.length > 0) {
        // El servidor ya filtra: solo llegan alertas vigentes cuya zona incluye a America (por coordenadas).
        const al = alertas[0];
        const nivel = ["roja", "naranja", "amarilla"].includes(al.nivel) ? al.nivel : "amarilla";
        const fenomeno = al.fenomeno || "fenomenos meteorologicos";
        const texto =
          al.tipo === "advertencia"
            ? `Advertencia del SMN por ${fenomeno}`
            : `Alerta ${nivel} del SMN por ${fenomeno}`;
        detectada = { nivel, texto };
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
      detectada = { nivel: "ninguna", texto: smnFuenteOficial ? "sin alertas" : "sin avisos" };
    }
  }

  alertaSMNActiva = detectada;
  actualizarBarraEstadoCompacta();

  const badgeEl = document.getElementById("clima-alerta-badge");
  if (badgeEl) {
    badgeEl.textContent = alertaSMNActiva.nivel === "ninguna" ? (smnFuenteOficial ? "Sin alertas" : "Sin avisos") : alertaSMNActiva.texto;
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
    alertaBox.innerHTML = `<strong>America - Partido de Rivadavia:</strong> ${smnFuenteOficial ? "Sin alertas oficiales del SMN para la zona" : smnFuentes.alertas ? "Sin alertas ni advertencias del SMN para la zona. No pudimos consultar el aviso de temperaturas extremas" : "No pudimos consultar las alertas oficiales del SMN en este momento. Sin avisos estimados"} (${escapeHTML(lluviaResumen)}). El mapa oficial esta mas abajo.`;
  }

  listaEl.innerHTML = `
    <a class="noticia-item" href="https://www.smn.gob.ar/alertas" target="_blank" rel="noopener noreferrer">
      <div class="noticia-titulo">Sistema de Alerta Temprana (SAT) - Servicio Meteorologico Nacional</div>
      <div class="noticia-meta">Consulta el mapa oficial de alertas para Buenos Aires y todo el pais</div>
    </a>
  `;
}
