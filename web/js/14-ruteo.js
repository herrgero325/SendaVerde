function distanciaHaversine([lat1, lon1], [lat2, lon2]) {
  const R = 6371000;
  const toRad = (g) => (g * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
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

function ejecutarDijkstraConPoliticaAgua(inicioId, finId, tipo, excluirAguaActiva) {
  const dist = {};
  const prev = {};
  const visitados = new Set();
  const pq = new MinHeap();

  for (const id of Object.keys(grafo.nodos)) dist[id] = Infinity;
  dist[inicioId] = 0;
  pq.push(inicioId, 0);

  const superaUmbralLluvia = precip1hMm >= 2.0 || precip24hMm >= 10.0;
  const factorLluvia = superaUmbralLluvia ? Math.min(2.5, Math.max(0.5, precip1hMm / 6.0 + precip24hMm / 25.0)) : 0.0;

  while (pq.size > 0) {
    const u = pq.pop().node;
    if (visitados.has(u)) continue;
    if (u === finId) break;
    visitados.add(u);

    for (const arista of adyacencia[u] || []) {
      if (visitados.has(arista.to)) continue;
      if (excluirAguaActiva && arista.inundada) continue;

      const penalizacionAguaActiva = !excluirAguaActiva && arista.inundada ? 12.0 : 0.0;
      const esZonaBaja =
        arista.nivelDem === "zona_baja_orientativa" ||
        arista.nivelDem === "zona_baja_moderada" ||
        (arista.riesgoAgua || 0) >= 0.5;
      const penalizacionDEM = superaUmbralLluvia && esZonaBaja ? (arista.riesgoAgua || 0) * 0.8 * factorLluvia : 0.0;
      const penalizacionTierra = superaUmbralLluvia && arista.esTierra ? 1.4 * factorLluvia : 0.0;
      const penalizacionHidrica = penalizacionAguaActiva + penalizacionDEM + penalizacionTierra;

      let peso = arista.d;
      if (tipo === "directa") peso = arista.d * (1 + penalizacionHidrica);
      else if (tipo === "sombra") peso = arista.d * (1 + 3.2 * (1 - arista.s) + penalizacionHidrica);
      else if (tipo === "fresca") peso = arista.d * (1 + 2.4 * (1 - arista.s) + 1.4 * arista.k + penalizacionHidrica);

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
  return { camino, alcanzoDestino: curr === inicioId || inicioId === finId };
}

function dijkstra(inicioId, finId, tipo) {
  const sinAgua = ejecutarDijkstraConPoliticaAgua(inicioId, finId, tipo, true);
  if (sinAgua.alcanzoDestino && sinAgua.camino.length > 0) {
    return { tramos: sinAgua.camino, cruzaAguaActiva: false };
  }
  const conAgua = ejecutarDijkstraConPoliticaAgua(inicioId, finId, tipo, false);
  return { tramos: conAgua.camino, cruzaAguaActiva: conAgua.camino.some((a) => a.inundada) };
}

function resumirMetricasTramos(tramos) {
  let metros = 0;
  let sombraPond = 0;
  let tempPond = 0;

  for (const t of tramos) {
    metros += t.d;
    sombraPond += t.s * t.d;
    tempPond += estimarTemperaturaPunto(t.s, t.k) * t.d;
  }

  if (metros === 0) {
    return { metros: 0, pctSombra: 0, minutos: 1, tempMedia: tempAmbienteReal };
  }

  return {
    metros,
    pctSombra: Math.round((sombraPond / metros) * 100),
    minutos: Math.max(1, Math.round(metros / 75)),
    tempMedia: tempPond / metros
  };
}

function calcularRumbo([lat1, lon1], [lat2, lon2]) {
  const toRad = (g) => (g * Math.PI) / 180;
  const dLon = toRad(lon2 - lon1);
  const y = Math.sin(dLon) * Math.cos(toRad(lat2));
  const x = Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) - Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function generarPasosNavegacion(tramos) {
  if (!tramos || tramos.length === 0) return [];
  const grupos = [];
  for (const t of tramos) {
    const nombre = t.n || "calle";
    const rumbo = calcularRumbo(t.c[0], t.c[t.c.length - 1]);
    if (grupos.length > 0 && grupos[grupos.length - 1].nombre === nombre) {
      grupos[grupos.length - 1].metros += t.d;
      grupos[grupos.length - 1].rumboSalida = rumbo;
      grupos[grupos.length - 1].inundada = grupos[grupos.length - 1].inundada || Boolean(t.inundada);
    } else {
      grupos.push({ nombre, metros: t.d, rumboEntrada: rumbo, rumboSalida: rumbo, inundada: Boolean(t.inundada) });
    }
  }

  const pasos = [];
  for (let i = 0; i < grupos.length; i++) {
    const actual = grupos[i];
    const distRed = Math.max(10, Math.round(actual.metros / 10) * 10);
    const avisoAgua = actual.inundada ? " · ATENCION: agua reportada" : "";
    if (i < grupos.length - 1) {
      const sig = grupos[i + 1];
      const delta = ((sig.rumboEntrada - actual.rumboSalida + 540) % 360) - 180;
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
        principal: `Segui ${distRed} m por ${actual.nombre} y ${giroTexto} en ${sig.nombre}${avisoAgua}`,
        secundario: `Paso ${i + 1} de ${grupos.length} - Toca para ${listaPasosExpandida ? "contraer" : "ver todos los giros"}`
      });
    } else {
      pasos.push({
        icono: "LLEGADA",
        principal: `Camina ${distRed} m por ${actual.nombre} hasta destino${avisoAgua}`,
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
  const tarjetaHoy = document.getElementById("tarjeta-hoy-america");
  if (tarjetaHoy) tarjetaHoy.classList.add("oculto"); // los avisos de la ruta ocupan su lugar: no se pisan
  document.getElementById("paso-icono").textContent = pasos[0].icono;
  document.getElementById("paso-principal").textContent = pasos[0].principal;
  const secEl = document.getElementById("paso-secundario");
  secEl.innerHTML =
    listaPasosExpandida && pasos.length > 1
      ? `<div style="margin-top:4px;line-height:1.45;">${pasos.slice(1).map((p) => `[${p.icono}] ${escapeHTML(p.principal)}`).join("<br>")}</div>`
      : escapeHTML(pasos[0].secundario);
  barra.classList.remove("oculto");
}

window.compartirWhatsApp = function (nombreDestino, porcentajeSombra, minutos, metros) {
  const texto = `SendaVerde America : Recorrido desde ${origenObj.nombre} hasta ${nombreDestino} (${metros} m - ~${minutos} min - sombra ${describirSombra(porcentajeSombra)}). Ver ruta en el mapa: ${construirUrlCompartible()}`;
  window.open(`https://wa.me/?text=${encodeURIComponent(texto)}`, "_blank", "noopener,noreferrer");
};

function construirPuntosDeTramos(tramos, inicio, fin) {
  const pts = [[inicio.lat, inicio.lon]];
  for (const t of tramos) pts.push(...t.c);
  pts.push([fin.lat, fin.lon]);
  return pts;
}

// --- 2. RUTAS DIRECTA Y SOMBRA EN COLORES DISTINTOS + TARJETA COMPARATIVA ---
const ZOOM_MINIMO_RUTA = 13; // por debajo de esto el mapa deja de mostrar calles

// Encuadra la ruta en la parte del mapa que realmente se ve: debajo de la barra superior y de los avisos, y por encima
// del panel inferior. (Antes el margen era fijo y pensado para escritorio: en un celular la ruta quedaba diminuta y tapada.)
function rellenoParaEncuadre() {
  const visible = (sel) => {
    const el = document.querySelector(sel);
    return el && !el.classList.contains("oculto") && el.getClientRects().length > 0 ? el.getBoundingClientRect() : null;
  };
  const barra = visible(".hud-top");
  const aviso = visible("#barra-paso-a-paso");
  const panel = visible(".bottom-dock");
  const arriba = Math.max(barra ? barra.bottom : 56, aviso ? aviso.bottom : 0) + 14;
  const abajo = (panel ? window.innerHeight - panel.top : 24) + 14;
  return { arriba, abajo, lados: 24 };
}

function encuadrarRuta(pts) {
  const { arriba, abajo, lados } = rellenoParaEncuadre();
  const limites = L.polyline(pts).getBounds();
  const zoomQueEntra = map.getBoundsZoom(limites, false, L.point(lados * 2, arriba + abajo));
  if (zoomQueEntra >= ZOOM_MINIMO_RUTA) {
    map.fitBounds(limites, { paddingTopLeft: [lados, arriba], paddingBottomRight: [lados, abajo], maxZoom: 17 });
  } else {
    // En pantallas muy chicas casi no queda mapa libre: no alejamos el mapa hasta que no se vea nada;
    // se mantiene una escala de barrio y se centra la ruta en la parte visible.
    map.setView(limites.getCenter(), ZOOM_MINIMO_RUTA, { animate: false });
    map.panBy([0, (abajo - arriba) / 2], { animate: false });
  }
}

function calcularYRutar(ajustarZoom = true) {
  if (!origenObj || !destinoObj || !grafo) return;

  const nodoInicio = elegirNodoEntradaYSalida(origenObj);
  const nodoFin = elegirNodoEntradaYSalida(destinoObj);

  const resSombra = dijkstra(nodoInicio, nodoFin, modoRuta === "fresca" ? "fresca" : "sombra");
  const resDirecta = dijkstra(nodoInicio, nodoFin, "directa");

  const statsSombra = resumirMetricasTramos(resSombra.tramos);
  const statsDirecta = resumirMetricasTramos(resDirecta.tramos);

  const diffMin = statsSombra.minutos - statsDirecta.minutos;
  const diffMinTxt = diffMin >= 0 ? `+${diffMin} min` : `${diffMin} min`;

  const ptsDirecta = construirPuntosDeTramos(resDirecta.tramos, origenObj, destinoObj);
  const ptsSombra = construirPuntosDeTramos(resSombra.tramos, origenObj, destinoObj);

  capaRutaGroup.clearLayers();

  // Ruta directa en ambar/naranja (Canvas)
  L.polyline(ptsDirecta, {
    renderer: renderizadorCanvas,
    color: "#d97706",
    weight: 5,
    opacity: 0.85,
    dashArray: "8, 6",
    lineCap: "round",
    lineJoin: "round"
  }).addTo(capaRutaGroup);

  // Ruta de sombra en verde esmeralda (Canvas)
  L.polyline(ptsSombra, {
    renderer: renderizadorCanvas,
    color: "#059669",
    weight: 7,
    opacity: 0.96,
    lineCap: "round",
    lineJoin: "round"
  }).addTo(capaRutaGroup);

  const tramosActivos = modoRuta === "directa" ? resDirecta.tramos : resSombra.tramos;
  const cruzaAguaActiva = modoRuta === "directa" ? resDirecta.cruzaAguaActiva : resSombra.cruzaAguaActiva;
  const metricasActivas = modoRuta === "directa" ? statsDirecta : statsSombra;

  pasosRutaActivos = generarPasosNavegacion(tramosActivos);
  renderizarBarraPasoAPaso(pasosRutaActivos);

  cerrarInspector();

  const alertaAguaHtml = cruzaAguaActiva
    ? `<div style="font-size:0.78rem;font-weight:800;padding:6px 8px;border-radius:8px;background:rgba(220,38,38,0.18);color:#b91c1c;">Advertencia: el trayecto cruza un tramo con agua reportada.</div>`
    : "";

  const burbuja = document.getElementById("burbuja-ruta");
  burbuja.classList.remove("oculto");
  burbuja.innerHTML = `
    <div class="ruta-compacta-top">
      <span><strong>${escapeHTML(origenObj.nombre)}</strong> → <strong>${escapeHTML(destinoObj.nombre)}</strong></span>
      <button class="btn-close" type="button" data-accion="ocultarElemento" data-args='["burbuja-ruta"]'>Cerrar</button>
    </div>
    <div class="comparativa-rutas-box">
      <div class="comp-fila">
        <span class="comp-swatch" style="background:#059669;"></span>
        <span>Sombra ${describirSombra(statsSombra.pctSombra)} · ${statsSombra.minutos} min · ${diffMinTxt}</span>
      </div>
      <div class="comp-fila">
        <span class="comp-swatch" style="background:#d97706;"></span>
        <span>Directa ${describirSombra(statsDirecta.pctSombra)} · ${statsDirecta.minutos} min</span>
      </div>
      <div class="comp-fila comp-nota"><span>${fraseComparacionSombra(statsSombra.pctSombra, statsDirecta.pctSombra)}</span></div>
    </div>
    ${alertaAguaHtml}
    <div class="ruta-compacta-stats">
      <span>~${metricasActivas.tempMedia.toFixed(1)}°C est. (${Math.round(metricasActivas.metros)} m)</span>
      <button class="btn-wsp-mini" type="button" id="btn-wsp-ruta">Compartir WhatsApp</button>
    </div>
  `;

  document.getElementById("btn-wsp-ruta").onclick = () => {
    compartirWhatsApp(destinoObj.nombre, metricasActivas.pctSombra, metricasActivas.minutos, Math.round(metricasActivas.metros));
  };

  if (ajustarZoom) encuadrarRuta([...ptsSombra, ...ptsDirecta]); // las dos rutas; despues de dibujar el panel, que es cuando tiene su altura final
}
