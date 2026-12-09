// --- CLIMA ---
async function obtenerClimaRealAmerica() {
  let vientoKmh = 0;
  let probTormentaProxima = false;
  try {
    const url =
      "https://api.open-meteo.com/v1/forecast?latitude=-35.4889&longitude=-62.9764" +
      "&current=temperature_2m,apparent_temperature,weather_code,is_day,wind_speed_10m,wind_gusts_10m,precipitation" +
      "&hourly=weather_code,precipitation,precipitation_probability&past_days=1&forecast_hours=4&timezone=America%2FArgentina%2FBuenos_Aires&_t=" +
      Date.now();
    const res = await fetch(url);
    const data = await res.json();
    if (data && data.current) {
      tempAmbienteReal = data.current.temperature_2m;
      termicaReal = data.current.apparent_temperature;
      weatherCodeReal = data.current.weather_code ?? 0;
      esDiaMeteorologico = data.current.is_day ?? 1;
      vientoKmh = Math.max(data.current.wind_speed_10m ?? 0, (data.current.wind_gusts_10m ?? 0) * 0.85);
      if (typeof data.current.precipitation === "number") {
        precip1hMm = Math.max(0, data.current.precipitation);
      }
    }
    if (data && data.hourly && Array.isArray(data.hourly.precipitation)) {
      const horasRain = data.hourly.precipitation.filter((v) => typeof v === "number" && !Number.isNaN(v));
      if (horasRain.length > 0) {
        precip24hMm = horasRain.slice(-24).reduce((acc, v) => acc + Math.max(0, v), 0);
        precip1hMm = Math.max(precip1hMm, horasRain.slice(-1)[0] || 0);
      }
    }
    if (data && data.hourly && Array.isArray(data.hourly.weather_code)) {
      probTormentaProxima = data.hourly.weather_code.slice(-4).some((c) => c >= 95 || c === 82);
    }
  } catch (_) {}

  await actualizarAlertaMeteorologicaAmerica(vientoKmh, probTormentaProxima);
  renderizarWidgetClima();
  renderizarTarjetaHoyAmerica();
  actualizarEstadoSolarYAlertas();
}

function renderizarWidgetClima() {
  document.getElementById("clima-temp-val").textContent = `${tempAmbienteReal.toFixed(1)}°C`;
  document.getElementById("clima-st-val").textContent = `Sensacion ${termicaReal.toFixed(0)}°C`;

  let colorTermo = "#10b981";
  if (tempAmbienteReal < 14) colorTermo = "#0284c7";
  else if (tempAmbienteReal < 22) colorTermo = "#0891b2";
  else if (tempAmbienteReal < 28) colorTermo = "#d97706";
  else if (tempAmbienteReal < 33) colorTermo = "#ea580c";
  else colorTermo = "#dc2626";

  const pct = Math.max(0.12, Math.min(1, (tempAmbienteReal - 5) / 37));
  const alturaBarra = Math.round(8 + pct * 28);
  const barra = document.getElementById("termo-barra");
  const bulbo = document.getElementById("termo-bulbo");
  if (barra && bulbo) {
    barra.setAttribute("y", 44 - alturaBarra);
    barra.setAttribute("height", alturaBarra);
    barra.setAttribute("fill", colorTermo);
    bulbo.setAttribute("fill", colorTermo);
  }

  const iconoCont = document.getElementById("clima-icono-svg");
  const descEl = document.getElementById("clima-desc-val");
  const code = weatherCodeReal;

  let svg = "";
  let desc = "Despejado";
  if (code >= 95) {
    desc = `Tormenta (${precip1hMm.toFixed(1)} mm/h)`;
    svg = `<svg width="20" height="20" viewBox="0 0 48 48"><path d="M14 31h20a8 8 0 0 0 1-15.9A11 11 0 0 0 13.5 13 9 9 0 0 0 14 31z" fill="#64748b"/><polygon points="24,29 19,38 24,38 21,46 31,35 26,35" fill="#facc15"/></svg>`;
  } else if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82) || precip1hMm >= 0.5) {
    desc = `Lluvia (${precip1hMm.toFixed(1)} mm/h)`;
    svg = `<svg width="20" height="20" viewBox="0 0 48 48"><path d="M14 29h20a8 8 0 0 0 1-15.9A11 11 0 0 0 13.5 11 9 9 0 0 0 14 29z" fill="#94a3b8"/></svg>`;
  } else if (code === 3 || code === 45 || code === 48) {
    desc = "Nublado";
    svg = `<svg width="20" height="20" viewBox="0 0 48 48"><path d="M13 33h22a8.5 8.5 0 0 0 1-16.9A11.5 11.5 0 0 0 13 14a9.5 9.5 0 0 0 0 19z" fill="#94a3b8"/></svg>`;
  } else if (code === 1 || code === 2) {
    desc = "Algo nublado";
    svg = `<svg width="20" height="20" viewBox="0 0 48 48"><circle cx="18" cy="18" r="8" fill="#f59e0b"/></svg>`;
  } else {
    desc = esDiaMeteorologico === 0 ? "Despejado" : "Soleado";
    svg = `<svg width="20" height="20" viewBox="0 0 48 48"><circle cx="24" cy="24" r="10" fill="#f59e0b"/></svg>`;
  }

  iconoCont.innerHTML = svg;
  descEl.textContent = desc;
}

// Geometria solar alineada con America, Buenos Aires
function calcularGeometriaSolar(fechaObjetivo) {
  const partes = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Argentina/Buenos_Aires",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  }).formatToParts(fechaObjetivo);

  const getPart = (tipo) => Number(partes.find((p) => p.type === tipo)?.value || 0);
  const anio = getPart("year");
  const mes = getPart("month");
  const dia = getPart("day");
  const hora = getPart("hour") % 24;
  const minuto = getPart("minute");
  const segundo = getPart("second");

  const horaDecimal = hora + minuto / 60.0 + segundo / 3600.0;
  const inicioAnio = Date.UTC(anio, 0, 1);
  const hoyUtc = Date.UTC(anio, mes - 1, dia);
  const diaAnio = Math.floor((hoyUtc - inicioAnio) / 86400000) + 1;

  const bRad = ((2.0 * Math.PI) / 365.0) * (diaAnio - 81);
  const eotMin = 9.87 * Math.sin(2.0 * bRad) - 7.53 * Math.cos(bRad) - 1.5 * Math.sin(bRad);
  const declinacion = 23.44 * Math.sin(bRad);

  const mediodiaSolar = 13.20 - eotMin / 60.0;
  const anguloHorario = (horaDecimal - mediodiaSolar) * 15.0;

  const latRad = (-35.4889 * Math.PI) / 180.0;
  const decRad = (declinacion * Math.PI) / 180.0;
  const haRad = (anguloHorario * Math.PI) / 180.0;

  const sinElev = Math.max(
    -1.0,
    Math.min(1.0, Math.sin(latRad) * Math.sin(decRad) + Math.cos(latRad) * Math.cos(decRad) * Math.cos(haRad))
  );
  const elevacion = Math.max(0.0, (Math.asin(sinElev) * 180.0) / Math.PI);

  let azimut;
  if (elevacion > 0.1) {
    const cosAz = Math.max(
      -1.0,
      Math.min(1.0, (Math.sin(decRad) - Math.sin(latRad) * sinElev) / (Math.cos(latRad) * Math.cos((elevacion * Math.PI) / 180.0)))
    );
    azimut = (Math.acos(cosAz) * 180.0) / Math.PI;
    if (anguloHorario > 0) azimut = 360.0 - azimut;
  } else {
    azimut = anguloHorario < 0 ? 90.0 : 270.0;
  }

  return { elevacion, azimut };
}

function actualizarEstadoSolarYAlertas() {
  const ahora = new Date();
  // 3. Usa fecha simulada si el usuario movio el deslizador horario
  const fechaCalculo =
    horaSimuladaDecimal !== null ? construirFechaDesdeHoraDecimal(horaSimuladaDecimal) : ahora;

  const solarCalculado = calcularGeometriaSolar(fechaCalculo);
  const esDeNocheEnFecha = solarCalculado.elevacion <= 4;

  const cinta = document.getElementById("cinta-salud");
  const horaActual = fechaCalculo.getHours();
  const maxCalor = Math.max(tempAmbienteReal, termicaReal);

  if (maxCalor >= 31 || (horaActual >= 12 && horaActual < 16 && maxCalor >= 28)) {
    cinta.classList.remove("oculto");
    cinta.classList.add("alerta-pico");
    cinta.textContent = `Calor intenso (${maxCalor.toFixed(0)}°C) - Evita el sol directo de 12 a 16 hs, hidrate y usa protector.`;
  } else if (maxCalor >= 27) {
    cinta.classList.remove("oculto");
    cinta.classList.remove("alerta-pico");
    cinta.textContent = `Temperatura alta (${maxCalor.toFixed(0)}°C) - Lleva agua y busca veredas arboladas.`;
  } else {
    cinta.classList.add("oculto");
  }

  const modoEfectivoNoche = forzarVistaNocturna !== null ? forzarVistaNocturna : esDeNocheEnFecha;
  let texto = "";

  if (modoEfectivoNoche) {
    texto = horaSimuladaDecimal !== null
      ? `Simulado ${formatearHoraDecimal(horaSimuladaDecimal)} · Noche`
      : "Noche - Sin radiacion solar";
  } else if (horaSimuladaDecimal !== null) {
    texto = `Simulado ${formatearHoraDecimal(horaSimuladaDecimal)} · Sol ${Math.round(solarCalculado.elevacion)}°`;
  } else {
    const horaStr = ahora.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" });
    texto = `En vivo ${horaStr} - Sol ${Math.round(solarCalculado.elevacion)}°`;
  }

  estadoSolar = {
    elevacion: solarCalculado.elevacion,
    azimut: solarCalculado.azimut,
    esDeNocheReal: esDeNocheEnFecha,
    modoEfectivoNoche,
    texto
  };

  document.getElementById("info-solar").textContent = texto;
  document.getElementById("modo-dia").classList.toggle("activo", !modoEfectivoNoche);
  document.getElementById("modo-noche").classList.toggle("activo", modoEfectivoNoche);

  document.body.classList.toggle("tema-noche", modoEfectivoNoche);
  document.body.classList.toggle("tema-dia", !modoEfectivoNoche);

  const contenedorSat = capaSatelite ? capaSatelite.getContainer() : null;
  if (contenedorSat) {
    contenedorSat.classList.toggle("satelite-nocturno", modoEfectivoNoche);
  }
}

// El "porcentaje" de sombra es un indice relativo estimado por satelite (no una medicion): se muestra en palabras.
function describirSombra(pct) {
  if (pct >= 70) return "mucha";
  if (pct >= 40) return "media";
  if (pct >= 15) return "poca";
  return "casi nada";
}

function fraseComparacionSombra(pctRutaSombra, pctRutaDirecta) {
  const dif = pctRutaSombra - pctRutaDirecta;
  if (dif >= 15) return "Bastante mas sombra que la ruta directa (estimado)";
  if (dif >= 5) return "Algo mas de sombra que la ruta directa (estimado)";
  return "Sombra similar a la ruta directa (estimado)";
}

function calcularSombraArborea(arista) {
  const densidadCopa =
    reportesVecinos[arista.id] !== undefined ? reportesVecinos[arista.id] : arista.s;

  if (estadoSolar.modoEfectivoNoche) return 1.0;

  const factorElev = Math.min(1.0, Math.max(0.0, (estadoSolar.elevacion - 4.0) / 14.0));
  const alturaCopa = 3 + densidadCopa * 9;
  const elevRad = (Math.max(8, estadoSolar.elevacion) * Math.PI) / 180;
  const longitudSombra = alturaCopa / Math.tan(elevRad);

  const factorPerpendicular = Math.abs(
    Math.sin(((estadoSolar.azimut - (arista.az || 0)) * Math.PI) / 180)
  );
  const bonoProyeccion =
    Math.min(0.24, (longitudSombra / 22) * factorPerpendicular * densidadCopa) * factorElev;

  return Math.max(0.02, Math.min(1.0, densidadCopa + bonoProyeccion));
}

function calcularFrescuraTermica(arista, sombraArb) {
  if (estadoSolar.modoEfectivoNoche) return 1.0;
  const cemento = arista.k || 0.5;
  const indiceCalor = cemento * 0.62 + (1 - sombraArb) * 0.38;
  return Math.max(0.02, Math.min(1.0, 1 - indiceCalor));
}

function estimarTemperaturaPunto(sombraArb, cemento) {
  if (estadoSolar.modoEfectivoNoche) {
    return tempAmbienteReal + cemento * 0.6;
  }
  const factorSol = Math.sin((Math.max(8, estadoSolar.elevacion) * Math.PI) / 180);
  return tempAmbienteReal + cemento * 3.8 * factorSol - sombraArb * 3.6 * (0.4 + 0.6 * factorSol);
}
