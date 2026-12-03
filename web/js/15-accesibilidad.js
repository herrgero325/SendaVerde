// --- ACCESIBILIDAD: roles de dialogo, foco y tecla Escape ---
// Funciona sobre todos los paneles flotantes sin tocar la logica de abrir/cerrar de cada uno:
// observa cuando pierden o ganan la clase "oculto".
(function () {
  const SELECTOR_DIALOGOS = ".floating-modal, .panel-noticias-clima, #drawer-detalle, #inspector-punto";
  const MODALES_DE_FORMULARIO = new Set(["modal-login-gmail", "modal-feedback", "modal-reporte-agua"]);
  const focoPrevio = new WeakMap();

  function etiquetaDe(el) {
    const t = el.querySelector(".modal-titulo, .drawer-titulo, #drawer-titulo");
    return (t && t.textContent.trim()) || "Panel";
  }

  function prepararDialogo(el) {
    el.setAttribute("role", "dialog");
    if (MODALES_DE_FORMULARIO.has(el.id)) el.setAttribute("aria-modal", "true");
    if (el.id === "drawer-detalle") {
      el.setAttribute("aria-labelledby", "drawer-titulo"); // el titulo cambia segun el lugar
    } else if (el.id === "inspector-punto") {
      el.setAttribute("aria-label", "Detalle del punto en el mapa"); // su contenido se genera al abrir
    } else if (!el.getAttribute("aria-label") && !el.getAttribute("aria-labelledby")) {
      el.setAttribute("aria-label", etiquetaDe(el));
    }
    el.setAttribute("tabindex", "-1");
    // Estado inicial segun si arranca visible o no.
    if (!el.classList.contains("oculto")) el.dataset.a11yAbierto = "1";
    new MutationObserver(() => alCambiarVisibilidad(el)).observe(el, { attributes: true, attributeFilter: ["class"] });
  }

  function alCambiarVisibilidad(el) {
    const visible = !el.classList.contains("oculto");
    if (visible && !el.dataset.a11yAbierto) {
      el.dataset.a11yAbierto = "1";
      focoPrevio.set(el, document.activeElement);
      // Foco al contenedor (no a un input) para no abrir el teclado del celular de golpe.
      setTimeout(() => el.focus({ preventScroll: true }), 0);
    } else if (!visible && el.dataset.a11yAbierto) {
      delete el.dataset.a11yAbierto;
      const previo = focoPrevio.get(el);
      if (previo && typeof previo.focus === "function" && document.contains(previo)) {
        previo.focus({ preventScroll: true });
      }
    }
  }

  function dialogosVisibles() {
    return Array.from(document.querySelectorAll(SELECTOR_DIALOGOS)).filter((el) => !el.classList.contains("oculto"));
  }

  document.addEventListener("DOMContentLoaded", () => {
    document.querySelectorAll(SELECTOR_DIALOGOS).forEach(prepararDialogo);
  });

  document.addEventListener("keydown", (ev) => {
    if (ev.key !== "Escape" || ev.defaultPrevented) return;
    const abiertos = dialogosVisibles();
    if (abiertos.length === 0) return;
    const ultimo = abiertos[abiertos.length - 1];
    const cerrar = ultimo.querySelector(".btn-close");
    if (cerrar) {
      ev.preventDefault();
      cerrar.click();
    }
  });
})();
