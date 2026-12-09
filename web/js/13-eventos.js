function configurarEventos() {
  configurarAutocompletado(document.getElementById("input-origen"), document.getElementById("sugerencias-origen"), true);
  configurarAutocompletado(document.getElementById("input-destino"), document.getElementById("sugerencias-destino"), false);

  // 1. Expandir/contraer linea de estado
  document.getElementById("btn-estado-resumen").addEventListener("click", (e) => {
    e.stopPropagation();
    const panel = document.getElementById("panel-estado-expandido");
    const abierto = !panel.classList.contains("oculto");
    panel.classList.toggle("oculto");
    e.currentTarget.setAttribute("aria-expanded", String(!abierto));
    document.getElementById("flecha-estado-resumen").textContent = abierto ? "▾" : "▴";
  });

  // 1. Abrir/cerrar panel de Ajustes
  document.getElementById("btn-abrir-ajustes").addEventListener("click", (e) => {
    e.stopPropagation();
    document.getElementById("panel-ajustes").classList.toggle("oculto");
  });

  // 5. Cerrar tarjeta Hoy en America
  document.getElementById("btn-cerrar-hoy").addEventListener("click", () => {
    document.getElementById("tarjeta-hoy-america").classList.add("oculto");
  });

  // 6. Abrir Resumen semanal
  document.getElementById("btn-abrir-semanal").addEventListener("click", () => {
    renderizarResumenSemanal();
    document.getElementById("modal-resumen-semanal").classList.remove("oculto");
  });

  // 3. Deslizador de hora "¿Y a las 17 h?"
  const sliderHora = document.getElementById("slider-hora-sombra");
  const labelHora = document.getElementById("label-slider-hora");
  sliderHora.addEventListener("input", () => {
    const val = parseFloat(sliderHora.value);
    horaSimuladaDecimal = val;
    labelHora.textContent = `¿Y a las ${formatearHoraDecimal(val)}?`;
    actualizarEstadoSolarYAlertas();
    construirGrafoYCapas();
    if (origenObj && destinoObj) calcularYRutar(false);
  });

  document.getElementById("btn-hora-real").addEventListener("click", () => {
    const ahora = new Date();
    horaSimuladaDecimal = null;
    sliderHora.value = String(ahora.getHours() + ahora.getMinutes() / 60);
    labelHora.textContent = "Hora real";
    actualizarEstadoSolarYAlertas();
    construirGrafoYCapas();
    if (origenObj && destinoObj) calcularYRutar(false);
  });

  document.getElementById("btn-abrir-feedback")?.addEventListener("click", abrirModalFeedback);

  document.querySelectorAll(".fb-cat-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".fb-cat-btn").forEach((b) => b.classList.remove("activo"));
      btn.classList.add("activo");
      categoriaFeedbackActiva = btn.dataset.cat || "sugerencia";
    });
  });

  const taFeedback = document.getElementById("input-feedback-texto");
  const contFeedback = document.getElementById("contador-feedback");
  if (taFeedback && contFeedback) {
    taFeedback.addEventListener("input", () => {
      contFeedback.textContent = `${taFeedback.value.length} / 500`;
    });
  }

  const inputFotoAgua = document.getElementById("input-foto-agua");
  if (inputFotoAgua) {
    inputFotoAgua.addEventListener("change", () => {
      const file = inputFotoAgua.files && inputFotoAgua.files[0];
      const preview = document.getElementById("preview-foto-agua");
      if (!file || !preview) return;
      const reader = new FileReader();
      reader.onload = () => {
        preview.dataset.fotoUrl = typeof reader.result === "string" ? reader.result : "";
        preview.innerHTML = `<img src="${sanitizarUrlExterna(preview.dataset.fotoUrl)}" alt="Vista previa" style="max-height:90px;border-radius:8px;margin-top:6px;" />`;
      };
      reader.readAsDataURL(file);
    });
  }

  document.querySelectorAll(".quick-dest").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const encontrado = await geocodificarDireccionAmerica(btn.dataset.destino);
      if (encontrado) {
        establecerDestino(encontrado.nombre, encontrado.lat, encontrado.lon, encontrado.arista || null);
        if (origenObj) {
          calcularYRutar(true);
        } else {
          map.setView([encontrado.lat, encontrado.lon], 16);
          iniciarGPSVivo(true, () => {
            if (!origenObj) {
              activarModoSeleccionMapa("origen");
              mostrarToast(`Destino ${encontrado.nombre} listo. Toca tu salida en el mapa.`);
            }
          });
        }
      }
    });
  });

  document.querySelectorAll(".quick-filtro").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tipo = btn.dataset.filtro;
      if (filtroRapidoActivo === tipo) {
        filtroRapidoActivo = null;
        btn.classList.remove("activo");
      } else {
        filtroRapidoActivo = tipo;
        if (refugios.some((r) => r.verificado !== true)) mostrarToast("El aire y el agua de los refugios todavia no estan verificados. Confirma antes de ir.");
        document.querySelectorAll(".quick-filtro").forEach((b) => b.classList.remove("activo"));
        btn.classList.add("activo");
      }
      dibujarRefugiosAbiertos();
      dibujarComercios();
    });
  });

  const barraPasos = document.getElementById("barra-paso-a-paso");
  if (barraPasos) {
    barraPasos.style.cursor = "pointer";
    barraPasos.addEventListener("click", () => {
      if (pasosRutaActivos.length <= 1) return;
      listaPasosExpandida = !listaPasosExpandida;
      renderizarBarraPasoAPaso(pasosRutaActivos);
    });
  }

  document.getElementById("btn-brujula").addEventListener("click", () => {
    if (map && typeof map.setBearing === "function") {
      map.setBearing(0);
      actualizarBrujulaVisual();
      mostrarToast("Mapa orientado con el Norte arriba.");
    }
  });

  document.getElementById("btn-rotar-izq").addEventListener("click", () => {
    if (map && typeof map.setBearing === "function") {
      map.setBearing((map.getBearing() - 45 + 360) % 360);
      actualizarBrujulaVisual();
    }
  });

  document.getElementById("btn-rotar-der").addEventListener("click", () => {
    if (map && typeof map.setBearing === "function") {
      map.setBearing((map.getBearing() + 45) % 360);
      actualizarBrujulaVisual();
    }
  });

  document.getElementById("btn-noticias-clima").addEventListener("click", (e) => {
    e.stopPropagation();
    document.getElementById("panel-noticias-clima").classList.toggle("oculto");
  });

  document.getElementById("btn-cancelar-seleccion").addEventListener("click", () => activarModoSeleccionMapa(null));

  document.getElementById("btn-onboard-gps").addEventListener("click", () => {
    iniciarGPSVivo(true, () => {
      if (!origenObj) {
        activarModoSeleccionMapa("origen");
        mostrarToast("No pudimos acceder al GPS. Toca tu calle de salida en el mapa.");
      }
    });
  });

  document.getElementById("btn-usuario-gmail").addEventListener("click", abrirModalLogin);

  document.getElementById("modo-dia").addEventListener("click", () => {
    forzarVistaNocturna = false;
    actualizarEstadoSolarYAlertas();
    construirGrafoYCapas();
    if (origenObj && destinoObj) calcularYRutar(false);
  });

  document.getElementById("modo-noche").addEventListener("click", () => {
    forzarVistaNocturna = true;
    actualizarEstadoSolarYAlertas();
    construirGrafoYCapas();
    if (origenObj && destinoObj) calcularYRutar(false);
  });

  document.getElementById("toggle-mapa-actual").addEventListener("change", (e) => {
    mostrarRedCompleta = e.target.checked;
    const pillCriterio = document.getElementById("pill-criterio-red");
    if (mostrarRedCompleta) {
      map.addLayer(capaRedCompletaGroup);
      pillCriterio.classList.remove("oculto");
      construirGrafoYCapas();
    } else {
      map.removeLayer(capaRedCompletaGroup);
      pillCriterio.classList.add("oculto");
    }
  });

  document.getElementById("toggle-anegamientos").addEventListener("change", (e) => {
    mostrarAnegamientos = e.target.checked;
    if (mostrarAnegamientos) {
      map.addLayer(capaAnegamientosGroup);
      dibujarCapaAnegamientos();
    } else {
      map.removeLayer(capaAnegamientosGroup);
    }
  });

  document.getElementById("btn-abrir-reporte-agua").addEventListener("click", () => {
    exigirVecinoVerificado(() => document.getElementById("modal-reporte-agua").classList.toggle("oculto"));
  });

  document.getElementById("btn-mapa-agua").addEventListener("click", () => {
    activarModoSeleccionMapa(seleccionandoEnMapa === "agua" ? null : "agua");
  });

  document.getElementById("btn-confirmar-agua").addEventListener("click", async () => {
    const dir = document.getElementById("input-dir-agua").value;
    const nivelSel = document.getElementById("select-nivel-agua")?.value || "cubre_el_cordon";
    const fotoUrl = document.getElementById("preview-foto-agua")?.dataset?.fotoUrl || null;
    const encontrado = await geocodificarDireccionAmerica(dir);
    if (encontrado) {
      registrarReporteAnegamiento(encontrado.nombre, [encontrado.lat, encontrado.lon], nivelSel, fotoUrl);
      cerrarModalAgua();
    } else {
      mostrarToast("No encontramos esa calle. Toca 'Marcar mapa' para marcarla directo.");
    }
  });

  document.getElementById("capa-sombra").addEventListener("click", () => {
    modoVisualCalles = "sombra";
    document.getElementById("capa-sombra").classList.add("activo");
    document.getElementById("capa-calor").classList.remove("activo");
    construirGrafoYCapas();
  });

  document.getElementById("capa-calor").addEventListener("click", () => {
    modoVisualCalles = "calor";
    document.getElementById("capa-calor").classList.add("activo");
    document.getElementById("capa-sombra").classList.remove("activo");
    construirGrafoYCapas();
  });

  document.getElementById("btn-emergencia-sos").addEventListener("click", () => {
    document.getElementById("panel-sos").classList.toggle("oculto");
  });

  document.getElementById("btn-invertir-ab").addEventListener("click", () => {
    if (!origenObj || !destinoObj) return;
    detenerSeguimientoGPS();
    const temp = { ...origenObj };
    establecerOrigen(destinoObj.nombre, destinoObj.lat, destinoObj.lon, destinoObj.arista || null);
    establecerDestino(temp.nombre, temp.lat, temp.lon, temp.arista || null);
    calcularYRutar(true);
  });

  async function procesarInputOrigen() {
    document.getElementById("sugerencias-origen").classList.add("oculto");
    const encontrado = await geocodificarDireccionAmerica(document.getElementById("input-origen").value);
    if (encontrado) {
      detenerSeguimientoGPS();
      establecerOrigen(encontrado.nombre, encontrado.lat, encontrado.lon, encontrado.arista || null);
      map.setView([encontrado.lat, encontrado.lon], 16);
      if (destinoObj) calcularYRutar(true);
    } else {
      mostrarToast("No encontramos esa calle o altura de salida en America.");
    }
  }

  async function procesarInputDestino() {
    document.getElementById("sugerencias-destino").classList.add("oculto");
    const encontrado = await geocodificarDireccionAmerica(document.getElementById("input-destino").value);
    if (encontrado) {
      establecerDestino(encontrado.nombre, encontrado.lat, encontrado.lon, encontrado.arista || null);
      if (origenObj) {
        calcularYRutar(true);
      } else {
        map.setView([encontrado.lat, encontrado.lon], 16);
        iniciarGPSVivo(true, () => {
          if (!origenObj) {
            activarModoSeleccionMapa("origen");
            mostrarToast("Destino listo. Toca tu punto de salida en el mapa.");
          }
        });
      }
    } else {
      mostrarToast("No encontramos ese destino o altura en America.");
    }
  }

  document.getElementById("input-origen").addEventListener("keydown", (e) => {
    if (e.key === "Enter") procesarInputOrigen();
  });
  document.getElementById("input-destino").addEventListener("keydown", (e) => {
    if (e.key === "Enter") procesarInputDestino();
  });
  document.getElementById("btn-buscar-dir").addEventListener("click", procesarInputDestino);

  document.getElementById("btn-gps-origen").addEventListener("click", () => {
    if (gpsWatchId !== null) {
      detenerSeguimientoGPS();
      mostrarToast("Seguimiento GPS pausado.");
      return;
    }
    iniciarGPSVivo(true, () => {
      if (!origenObj) {
        activarModoSeleccionMapa("origen");
        mostrarToast("Sin senal GPS. Toca tu punto de salida en el mapa.");
      }
    });
  });

  document.getElementById("btn-mapa-origen").addEventListener("click", () => {
    activarModoSeleccionMapa(seleccionandoEnMapa === "origen" ? null : "origen");
  });

  document.getElementById("btn-mapa-destino").addEventListener("click", () => {
    activarModoSeleccionMapa(seleccionandoEnMapa === "destino" ? null : "destino");
  });

  map.on("click", (e) => {
    document.getElementById("panel-estado-expandido").classList.add("oculto");
    document.getElementById("btn-estado-resumen").setAttribute("aria-expanded", "false");
    document.getElementById("flecha-estado-resumen").textContent = "▾";
    document.getElementById("sugerencias-origen").classList.add("oculto");
    document.getElementById("sugerencias-destino").classList.add("oculto");
    document.getElementById("panel-noticias-clima").classList.add("oculto");
    cerrarDrawerDetalle();

    const coords = [e.latlng.lat, e.latlng.lng];
    const { arista, distancia, puntoProyectado } = aristaMasCercana(coords);
    const puntoExacto = arista && distancia < 75 ? puntoProyectado : coords;
    const alturaEst = arista && distancia < 75 ? estimarAlturaEnPunto(arista, puntoExacto) : null;
    const nombreCalle = arista && distancia < 75 ? (alturaEst ? `${arista.n} ~${alturaEst}` : arista.n) : "Punto en el mapa";

    if (seleccionandoEnMapa === "origen") {
      detenerSeguimientoGPS();
      establecerOrigen(nombreCalle, puntoExacto[0], puntoExacto[1], arista);
      activarModoSeleccionMapa(null);
      if (destinoObj) calcularYRutar(true);
    } else if (seleccionandoEnMapa === "destino") {
      establecerDestino(nombreCalle, puntoExacto[0], puntoExacto[1], arista);
      activarModoSeleccionMapa(null);
      if (origenObj) calcularYRutar(true);
    } else if (seleccionandoEnMapa === "agua") {
      document.getElementById("input-dir-agua").value = nombreCalle;
      document.getElementById("modal-reporte-agua").classList.remove("oculto");
      activarModoSeleccionMapa(null);
    } else if (arista && distancia < 75) {
      abrirInspectorCuadra(arista, puntoExacto);
    }
  });

  document.querySelectorAll(".mode-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".mode-pill").forEach((b) => b.classList.remove("activo"));
      btn.classList.add("activo");
      modoRuta = btn.dataset.modo;
      if (origenObj && destinoObj) calcularYRutar(false);
    });
  });

  document.getElementById("btn-refrescarme").addEventListener("click", () => {
    modoRuta = "fresca";
    document.querySelectorAll(".mode-pill").forEach((b) => b.classList.remove("activo"));
    document.getElementById("modo-fresca").classList.add("activo");

    const buscarRefugioMasCercano = () => {
      if (!origenObj) {
        activarModoSeleccionMapa("origen");
        mostrarToast("Toca donde estas en el mapa para llevarte al refugio fresco mas cercano.");
        return;
      }
      const abiertos = refugios.filter(estaAbiertoAhora).map((r) => ({ nombre: r.nombre, lat: r.lat, lon: r.lon, verificado: r.verificado === true }));
      comercios.forEach((c) => {
        if (reportesClimaComercios[c.id] === "si") abiertos.push({ nombre: `${c.n} (Climatizado)`, lat: c.lat, lon: c.lon, verificado: true }); // lo confirmo un vecino
      });
      if (abiertos.length === 0) return;

      let mejorRefugio = abiertos[0];
      let menorDist = Infinity;
      for (const r of abiertos) {
        const d = distanciaHaversine([origenObj.lat, origenObj.lon], [r.lat, r.lon]);
        if (d < menorDist) {
          menorDist = d;
          mejorRefugio = r;
        }
      }
      const { arista } = aristaMasCercana([mejorRefugio.lat, mejorRefugio.lon]);
      establecerDestino(mejorRefugio.verificado ? mejorRefugio.nombre : `${mejorRefugio.nombre} (sin verificar)`, mejorRefugio.lat, mejorRefugio.lon, arista);
      if (!mejorRefugio.verificado) mostrarToast("Refugio sin verificar: confirma que este abierto y con aire antes de ir.");
      calcularYRutar(true);
    };

    if (!origenObj) iniciarGPSVivo(false, buscarRefugioMasCercano);
    else buscarRefugioMasCercano();
  });
}
