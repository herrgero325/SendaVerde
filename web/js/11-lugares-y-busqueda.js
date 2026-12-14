function estaAbiertoAhora(refugio) {
  const hora = new Date().getHours();
  return refugio.horario.some(([inicio, fin]) => hora >= inicio && hora < fin);
}

function dibujarRefugiosAbiertos() {
  capaRefugiosGroup.clearLayers();
  let abiertos = refugios.filter(estaAbiertoAhora);
  if (filtroRapidoActivo === "agua") abiertos = abiertos.filter((r) => Boolean(r.agua));
  else if (filtroRapidoActivo === "aire") abiertos = abiertos.filter((r) => Boolean(r.aire));

  abiertos.forEach((r) => {
    const sigla = r.verificado === true ? (r.aire ? "AC" : r.agua ? "H2O" : "REF") : "REF"; // AC/H2O solo si el dato esta verificado
    const icono = L.divIcon({
      className: "pin-refugio-wrap",
      html: `<div class="pin-refugio-head">${sigla}</div><span class="pin-refugio-tag">${escapeHTML(r.nombre)}</span>`,
      iconSize: [30, 30],
      iconAnchor: [14, 28]
    });
    const marker = L.marker([r.lat, r.lon], { icon: icono, zIndexOffset: 900 }).addTo(capaRefugiosGroup);
    marker.on("click", (e) => {
      L.DomEvent.stopPropagation(e);
      abrirDrawerLugar({ ...r, esRefugio: true });
    });
  });
}

function dibujarComercios() {
  capaComerciosGroup.clearLayers();
  const coloresTipo = { salud: "#dc2626", gastro: "#ea580c", club: "#059669", comercio: "#0284c7" };

  comercios.forEach((c) => {
    const estadoClima = reportesClimaComercios[c.id];
    if (filtroRapidoActivo === "aire" && estadoClima !== "si") return;
    if (filtroRapidoActivo === "agua") return;

    const colorPin = estadoClima === "si" ? "#0284c7" : coloresTipo[c.t] || "#0284c7";
    const sufijo = estadoClima === "si" ? " (Climatizado)" : "";

    const icon = L.divIcon({
      className: "poi-comercio",
      html: `<span class="poi-pin-mini" style="background:${colorPin}"></span><span class="poi-label">${escapeHTML(c.n)}${sufijo}</span>`,
      iconSize: [185, 22],
      iconAnchor: [7, 14]
    });
    const marker = L.marker([c.lat, c.lon], { icon, interactive: true, zIndexOffset: 600 }).addTo(capaComerciosGroup);
    marker.on("click", (e) => {
      L.DomEvent.stopPropagation(e);
      abrirDrawerLugar({ id: c.id, nombre: c.n, categoria: "Comercio / Espacio local", lat: c.lat, lon: c.lon, esRefugio: false });
    });
  });
  actualizarVisibilidadComercios();
}

function actualizarVisibilidadComercios() {
  if (!map) return;
  if (map.getZoom() >= 14) {
    if (!map.hasLayer(capaComerciosGroup)) map.addLayer(capaComerciosGroup);
  } else if (map.hasLayer(capaComerciosGroup)) {
    map.removeLayer(capaComerciosGroup);
  }
}

function construirCatalogoBuscable() {
  catalogoBuscable = [];
  refugios.filter(estaAbiertoAhora).forEach((r) => {
    catalogoBuscable.push({ label: `Refugio: ${r.nombre} (${r.categoria})`, nombre: r.nombre, lat: r.lat, lon: r.lon, esLugar: true });
  });
  comercios.forEach((c) => {
    catalogoBuscable.push({ label: `Lugar: ${c.n}`, nombre: c.n, lat: c.lat, lon: c.lon, esLugar: true });
  });
  callesIndexadas.forEach((info) => {
    const tramoMedio = info.tramos[Math.floor(info.tramos.length / 2)];
    const mid = tramoMedio.coords[Math.floor(tramoMedio.coords.length / 2)];
    catalogoBuscable.push({ label: `Calle: ${info.nombre}, America`, nombre: info.nombre, lat: mid[0], lon: mid[1], arista: tramoMedio.arista, esLugar: false });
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

    sugerencias.push(...catalogoBuscable.filter((item) => normalizarTexto(item.label).includes(qNorm)).slice(0, 6));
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
      return { nombre: `${calleEncontrada.nombre} ${altura}`, lat: resAltura.lat, lon: resAltura.lon, arista: resAltura.arista };
    }
  }

  return (
    catalogoBuscable.find((item) => normalizarTexto(item.nombre) === norm) ||
    catalogoBuscable.find((item) => item.esLugar && normalizarTexto(item.nombre).includes(norm)) ||
    catalogoBuscable.find((item) => normalizarTexto(item.nombre).includes(norm)) ||
    null
  );
}

function abrirDrawerLugar(lugar) {
  const drawer = document.getElementById("drawer-detalle");
  const badge = document.getElementById("drawer-badge");
  const tags = document.getElementById("drawer-tags");
  const colabBox = document.getElementById("drawer-colab-clima");

  badge.textContent = lugar.esRefugio ? (lugar.verificado === true ? "Refugio verificado" : "Refugio sin verificar") : "Comercio / Espacio local";
  badge.className = lugar.esRefugio ? (lugar.verificado === true ? "drawer-badge" : "drawer-badge sin-verificar") : "drawer-badge comercio";
  document.getElementById("drawer-titulo").textContent = lugar.nombre;
  document.getElementById("drawer-subtitulo").textContent = lugar.categoria;

  if (lugar.esRefugio) {
    if (lugar.verificado === true) {
      const [aa, mm, dd] = String(lugar.verificado_fecha || "").split("-");
      tags.innerHTML = `
        ${lugar.aire ? '<span class="tag-item">Ambiente climatizado</span>' : ""}
        ${lugar.agua ? '<span class="tag-item">Agua potable disponible</span>' : ""}
        <span class="tag-item">${estaAbiertoAhora(lugar) ? "Abierto ahora" : "Cerrado ahora"}</span>
        ${dd ? `<span class="tag-item">Verificado el ${escapeHTML(`${dd}/${mm}/${aa}`)}</span>` : ""}
      `;
      colabBox.innerHTML = lugar.nota ? `<p class="refugio-aviso">${escapeHTML(lugar.nota)}</p>` : "";
    } else {
      tags.innerHTML = `
        <span class="tag-item tag-pendiente">Horario estimado</span>
        <span class="tag-item tag-pendiente">Aire acondicionado: sin confirmar</span>
        <span class="tag-item tag-pendiente">Agua: sin confirmar</span>
      `;
      colabBox.innerHTML = `<p class="refugio-aviso"><strong>Datos sin verificar.</strong> El horario y los servicios de este lugar son estimados por tipo de lugar. ${escapeHTML(lugar.nota || "Confirma antes de ir.")}</p>`;
    }
  } else {
    const estado = reportesClimaComercios[lugar.id];
    const idSeguro = idSeguroJs(lugar.id);
    tags.innerHTML = `<span class="tag-item">${
      estado === "si" ? "Climatizado (vecino verificado)" : estado === "no" ? "Sin climatizar" : "Climatizacion sin confirmar"
    }</span>`;
    colabBox.innerHTML = `
      <button class="btn-colab-clima ${estado === "si" ? "activo-si" : ""}" type="button" data-accion="reportarClimaComercio" data-args='["${idSeguro}", "si"]'>Esta climatizado</button>
      <button class="btn-colab-clima ${estado === "no" ? "activo-no" : ""}" type="button" data-accion="reportarClimaComercio" data-args='["${idSeguro}", "no"]'>No esta climatizado</button>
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
        body: JSON.stringify({ comercio_id: idComercio, estado })
      });
      if (!res.ok) {
        mostrarToast(await extraerDetalleError(res, "No se pudo actualizar."));
        return;
      }
      await sincronizarDesdeServidor();
    } catch (e) {
      mostrarToast(e.message);
      return;
    }
    dibujarComercios();
    const c = comercios.find((item) => item.id === idComercio);
    if (c) abrirDrawerLugar({ id: c.id, nombre: c.n, categoria: "Comercio / Espacio local", lat: c.lat, lon: c.lon, esRefugio: false });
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
