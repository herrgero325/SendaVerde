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
  return {
    punto: [ay + t * dy, ax + t * dx],
    t,
    distancia: distanciaHaversine([py, px], [ay + t * dy, ax + t * dx])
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

    const esNorteSur = Math.abs(maxLat - minLat) >= Math.abs(maxLon - minLon);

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
      esNorteSur ? b.inicioCoord[0] - a.inicioCoord[0] : a.inicioCoord[1] - b.inicioCoord[1]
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
          return Math.max(1, Math.round((acc + res.t * segLen) / 1.08));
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
    if (partes.length === 2 && dentroDeAmerica(partes[0], partes[1])) return partes;
    return null;
  };

  const cOrigen = parseCoord(oParam);
  const cDestino = parseCoord(dParam);

  if (cOrigen) {
    const { arista, distancia, puntoProyectado } = aristaMasCercana(cOrigen);
    establecerOrigen(arista && distancia < 70 ? arista.n : "Salida compartida", puntoProyectado[0], puntoProyectado[1], arista);
  }
  if (cDestino) {
    const { arista, distancia, puntoProyectado } = aristaMasCercana(cDestino);
    establecerDestino(arista && distancia < 70 ? arista.n : "Destino compartido", puntoProyectado[0], puntoProyectado[1], arista);
  }

  if (origenObj && destinoObj) {
    calcularYRutar(true);
    mostrarToast("Ruta compartida cargada en el mapa.");
  }
}

function construirUrlCompartible() {
  if (!origenObj || !destinoObj) return window.location.origin + window.location.pathname;
  const base = window.location.origin + window.location.pathname;
  return `${base}?o=${origenObj.lat.toFixed(5)},${origenObj.lon.toFixed(5)}&d=${destinoObj.lat.toFixed(5)},${destinoObj.lon.toFixed(5)}&m=${encodeURIComponent(modoRuta)}`;
}
