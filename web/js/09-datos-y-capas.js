async function cargarDatos() {
  try {
    const [resGrafo, resRefugios, resComercios] = await Promise.all([
      fetch("grafo_america.json?v=50"),
      fetch("refugios.json?v=50"),
      fetch("comercios.json?v=50").catch(() => ({ ok: false }))
    ]);
    grafo = await resGrafo.json();
    refugios = await resRefugios.json();
    if (resComercios.ok) {
      comercios = await resComercios.json();
    }

    await sincronizarDesdeServidor();

    indexarCallesPorEje();
    construirGrafoYCapas();
    dibujarRefugiosAbiertos();
    dibujarComercios();
    dibujarCapaAnegamientos();
    construirCatalogoBuscable();
  } catch (err) {
    mostrarToast("Error cargando datos del mapa: " + err.message);
  }
}

function colorPorValor(val) {
  if (estadoSolar.modoEfectivoNoche) return "#059669";
  if (val >= 0.58) return "#059669";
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
    const demInfo = obtenerInfoDEMArista(a);
    const esTierra = esSuperficieTierra(a);

    // 4. Usa renderizador Canvas en todas las aristas del grafo
    if (mostrarRedCompleta) {
      L.polyline(a.c, {
        renderer: renderizadorCanvas,
        color: haloColor,
        weight: 4.5,
        opacity: 0.55,
        lineCap: "round",
        lineJoin: "round",
        interactive: false
      }).addTo(capaRedCompletaGroup);

      L.polyline(a.c, {
        renderer: renderizadorCanvas,
        color,
        weight: 2.6,
        opacity: 0.96,
        lineCap: "round",
        lineJoin: "round",
        interactive: false
      }).addTo(capaRedCompletaGroup);
    }

    const edgeBase = {
      id: a.id,
      d: a.d,
      s: sombraArb,
      k: a.k || 0.5,
      inundada: estaInundada,
      riesgoAgua: demInfo.valor,
      nivelDem: demInfo.nivel,
      esTierra,
      n: a.n
    };

    if (adyacencia[a.u]) adyacencia[a.u].push({ ...edgeBase, to: a.v, c: a.c });
    if (adyacencia[a.v]) adyacencia[a.v].push({ ...edgeBase, to: a.u, c: [...a.c].reverse() });
  }
}

function capturarGPSOpcional() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 3500, maximumAge: 15000 }
    );
  });
}

// Para reportar/confirmar/dar de baja agua el GPS es obligatorio: el servidor verifica que el vecino
// este a menos de RADIO_REPORTE_METROS de la cuadra.
async function exigirGPSParaReporte() {
  const gps = await capturarGPSOpcional();
  if (!gps) {
    mostrarToast("Para reportar necesitamos tu ubicacion. Activa el GPS y el permiso de ubicacion del navegador, y proba de nuevo.");
  }
  return gps;
}
