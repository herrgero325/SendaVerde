// --- ARRANQUE DE LA APP ---
// El precache offline lo hace el service worker (sw.js, lista CORE_ASSETS).
async function prepararRespaldoOffline() {
  if ("serviceWorker" in navigator) {
    try {
      await navigator.serviceWorker.register("sw.js?v=50");
    } catch (_) {}
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  await prepararRespaldoOffline();
  vigilarServidor(); // no bloquea: muestra aviso si la API esta despertando
  if (localStorage.getItem("sendaverde_onboarding_done") === "1") {
    const ob = document.getElementById("banner-onboarding");
    if (ob) ob.classList.add("oculto");
  }

  iniciarMapa();
  actualizarUIUsuario();
  validarSesionGuardada();
  actualizarBarraEstadoCompacta();
  actualizarEstadoSolarYAlertas();
  renderizarTarjetaHoyAmerica();
  await obtenerClimaRealAmerica();
  await cargarDatos();
  configurarEventos();
  aplicarParametrosURL();
  verificarExpiracionAnegamientos();
  cargarNoticiasClimaticasArgentina();

  // 4. Recalcular sombra y capas cada 5 minutos
  setInterval(async () => {
    await sincronizarDesdeServidor();
    actualizarEstadoSolarYAlertas();
    actualizarBarraEstadoCompacta();
    renderizarTarjetaHoyAmerica();
    verificarExpiracionAnegamientos();
    construirGrafoYCapas();
    dibujarComercios();
    dibujarCapaAnegamientos();
    dibujarRefugiosAbiertos();
    if (origenObj && destinoObj) calcularYRutar(false);
  }, INTERVALO_SOMBRA_MS);

  setInterval(async () => {
    await obtenerClimaRealAmerica();
    cargarNoticiasClimaticasArgentina();
  }, INTERVALO_SOMBRA_MS);
});
