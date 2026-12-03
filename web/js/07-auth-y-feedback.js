// --- AUTENTICACION REAL CON USUARIO + EMAIL + CONTRASENA + OTP ---
function actualizarUIUsuario() {
  const btn = document.getElementById("btn-usuario-gmail");
  const label = document.getElementById("label-usuario-btn");
  if (usuarioVecino && usuarioVecino.email && usuarioVecino.token) {
    const nombreVisible = usuarioVecino.username || usuarioVecino.email.split("@")[0];
    if (label) label.textContent = `@${nombreVisible}`;
    btn.classList.add("verificado");
  } else {
    if (label) label.textContent = "Ingresar";
    btn.classList.remove("verificado");
  }
}

function exigirVecinoVerificado(callback) {
  if (usuarioVecino && usuarioVecino.email && usuarioVecino.token) {
    callback();
    return;
  }
  accionPendienteTrasLogin = callback;
  abrirModalLogin();
}

window.cambiarModoAuth = function (nuevoModo) {
  modoAuthModal = nuevoModo;
  abrirModalLogin();
};

function abrirModalLogin() {
  const modal = document.getElementById("modal-login-gmail");
  const zona = document.getElementById("zona-estado-usuario");
  modal.classList.remove("oculto");

  if (usuarioVecino && usuarioVecino.email && usuarioVecino.token) {
    const usr = usuarioVecino.username || usuarioVecino.email.split("@")[0];
    zona.innerHTML = `
      <div style="background:rgba(16,185,129,0.14);border:1.5px solid #10b981;padding:12px;border-radius:12px;font-size:0.86rem;margin-bottom:10px;">
        Sesion verificada como <strong>@${escapeHTML(usr)}</strong><br>
        <span style="font-size:0.78rem;opacity:0.85;">${escapeHTML(usuarioVecino.email)}</span>
      </div>
      <button class="btn-reporte" type="button" style="width:100%;" data-accion="cerrarSesionVecino">Cerrar sesion</button>
    `;
    return;
  }

  if (modoAuthModal === "verify") {
    zona.innerHTML = `
      <div style="background:rgba(2,132,199,0.12);border:1.5px solid #0284c7;padding:12px;border-radius:12px;font-size:0.84rem;margin-bottom:10px;">
        Enviamos un codigo de 6 digitos a <strong>${escapeHTML(emailPendienteOTP)}</strong>.
      </div>
      <div class="input-box modal-input-box">
        <input type="text" id="input-auth-otp" placeholder="Codigo de 6 digitos" inputmode="numeric" maxlength="6" style="letter-spacing:4px;font-weight:800;text-align:center;" />
      </div>
      <button id="btn-submit-otp" class="btn-ir-aqui" type="button" data-accion="verificarCodigoOTP">
        Confirmar codigo y activar cuenta
      </button>
      <div style="display:flex;justify-content:space-between;gap:8px;margin-top:10px;">
        <button type="button" class="btn-reporte" data-accion="reenviarCodigoOTP">Reenviar codigo</button>
        <button type="button" class="btn-reporte" data-accion="cambiarModoAuth" data-args='["register"]'>Volver</button>
      </div>
    `;
    return;
  }

  const esRegistro = modoAuthModal === "register";
  zona.innerHTML = `
    <div class="sub-criterio" style="margin-bottom:12px;">
      <button type="button" class="sub-btn ${!esRegistro ? "activo" : ""}" data-accion="cambiarModoAuth" data-args='["login"]'>Iniciar sesion</button>
      <button type="button" class="sub-btn ${esRegistro ? "activo" : ""}" data-accion="cambiarModoAuth" data-args='["register"]'>Crear cuenta</button>
    </div>
    ${
      esRegistro
        ? `<div class="input-box modal-input-box">
             <input type="text" id="input-auth-username" placeholder="Nombre de usuario" autocomplete="username" maxlength="24" />
           </div>
           <div class="input-box modal-input-box">
             <input type="email" id="input-auth-email" placeholder="tu.correo@gmail.com" autocomplete="email" maxlength="100" />
           </div>`
        : `<div class="input-box modal-input-box">
             <input type="text" id="input-auth-ident" placeholder="Usuario o correo electronico" autocomplete="username" maxlength="100" />
           </div>`
    }
    <div class="input-box modal-input-box">
      <input type="password" id="input-auth-password" placeholder="Contrasena (minimo 6 caracteres)" autocomplete="${esRegistro ? "new-password" : "current-password"}" maxlength="128" />
    </div>
    ${
      esRegistro
        ? `<div class="input-box modal-input-box">
             <input type="password" id="input-auth-password2" placeholder="Repeti tu contrasena" autocomplete="new-password" maxlength="128" />
           </div>`
        : ""
    }
    <button id="btn-submit-auth" class="btn-ir-aqui" type="button" data-accion="enviarFormularioAuth">
      ${esRegistro ? "Enviar codigo de verificacion" : "Iniciar sesion"}
    </button>
  `;
}

window.enviarFormularioAuth = async function () {
  const password = document.getElementById("input-auth-password")?.value || "";
  if (password.length < 6) {
    mostrarToast("La contrasena debe tener al menos 6 caracteres.");
    return;
  }

  const btn = document.getElementById("btn-submit-auth");
  if (btn) btn.disabled = true;

  try {
    if (modoAuthModal === "register") {
      const username = (document.getElementById("input-auth-username")?.value || "").trim();
      const email = (document.getElementById("input-auth-email")?.value || "").trim().toLowerCase();
      const password2 = document.getElementById("input-auth-password2")?.value || "";

      if (!/^[a-zA-Z0-9_.-]{3,24}$/.test(username)) {
        mostrarToast("Usuario invalido (3 a 24 caracteres).");
        if (btn) btn.disabled = false;
        return;
      }
      if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email)) {
        mostrarToast("Ingresa un correo electronico valido.");
        if (btn) btn.disabled = false;
        return;
      }
      if (password !== password2) {
        mostrarToast("Las contrasenas no coinciden.");
        if (btn) btn.disabled = false;
        return;
      }

      const res = await fetch(`${API_BASE}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, email, password })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        mostrarToast(data.detail || "No se pudo iniciar el registro.");
        if (btn) btn.disabled = false;
        return;
      }
      emailPendienteOTP = data.email;
      modoAuthModal = "verify";
      abrirModalLogin();
      mostrarToast("Codigo enviado. Revisa tu casilla de correo.");
      return;
    }

    const identificador = (document.getElementById("input-auth-ident")?.value || "").trim();
    if (!identificador) {
      mostrarToast("Ingresa tu usuario o correo.");
      if (btn) btn.disabled = false;
      return;
    }

    const res = await fetch(`${API_BASE}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identificador, password })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const detalle = String(data.detail || "");
      if (detalle.startsWith("PENDIENTE_OTP:")) {
        emailPendienteOTP = detalle.split(":")[1];
        modoAuthModal = "verify";
        abrirModalLogin();
        mostrarToast("Cuenta pendiente de verificacion.");
        return;
      }
      mostrarToast(detalle || "Credenciales incorrectas.");
      if (btn) btn.disabled = false;
      return;
    }

    usuarioVecino = { email: data.email, username: data.username, token: data.token, fecha: Date.now() };
    localStorage.setItem("sendaverde_usuario", JSON.stringify(usuarioVecino));
    actualizarUIUsuario();
    cerrarModalLogin();
    mostrarToast(`Bienvenido/a, @${data.username}`);

    if (typeof accionPendienteTrasLogin === "function") {
      const fn = accionPendienteTrasLogin;
      accionPendienteTrasLogin = null;
      fn();
    }
  } catch (_) {
    mostrarToast("Error de conexion con el servidor.");
  } finally {
    if (btn) btn.disabled = false;
  }
};

window.verificarCodigoOTP = async function () {
  const codigo = (document.getElementById("input-auth-otp")?.value || "").trim();
  if (!/^\d{6}$/.test(codigo)) {
    mostrarToast("Ingresa los 6 digitos del codigo.");
    return;
  }
  try {
    const res = await fetch(`${API_BASE}/api/auth/verify-otp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: emailPendienteOTP, codigo })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      mostrarToast(data.detail || "Codigo invalido.");
      return;
    }
    usuarioVecino = { email: data.email, username: data.username, token: data.token, fecha: Date.now() };
    localStorage.setItem("sendaverde_usuario", JSON.stringify(usuarioVecino));
    modoAuthModal = "login";
    actualizarUIUsuario();
    cerrarModalLogin();
    mostrarToast(`Cuenta verificada. Bienvenido/a, @${data.username}`);
    if (typeof accionPendienteTrasLogin === "function") {
      const fn = accionPendienteTrasLogin;
      accionPendienteTrasLogin = null;
      fn();
    }
  } catch (_) {
    mostrarToast("Error al verificar el codigo.");
  }
};

window.reenviarCodigoOTP = async function () {
  if (!emailPendienteOTP) return;
  try {
    const res = await fetch(`${API_BASE}/api/auth/resend-otp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: emailPendienteOTP })
    });
    const data = await res.json().catch(() => ({}));
    mostrarToast(res.ok ? "Nuevo codigo enviado." : data.detail || "No se pudo reenviar.");
  } catch (_) {
    mostrarToast("Error de red.");
  }
};

window.cerrarSesionVecino = function () {
  usuarioVecino = null;
  modoAuthModal = "login";
  localStorage.removeItem("sendaverde_usuario");
  actualizarUIUsuario();
  cerrarModalLogin();
  mostrarToast("Sesion cerrada.");
};

window.cerrarModalLogin = function () {
  document.getElementById("modal-login-gmail").classList.add("oculto");
};

// --- FEEDBACK ---
window.abrirModalFeedback = function () {
  document.getElementById("modal-feedback").classList.remove("oculto");
  document.getElementById("input-feedback-texto")?.focus();
};

window.cerrarModalFeedback = function () {
  document.getElementById("modal-feedback").classList.add("oculto");
};

window.enviarFeedbackVecino = function () {
  const ta = document.getElementById("input-feedback-texto");
  const mensaje = (ta?.value || "").trim();
  if (mensaje.length < 5) {
    mostrarToast("Escribi al menos 5 caracteres.");
    return;
  }
  exigirVecinoVerificado(async () => {
    try {
      const res = await fetchAutenticado(`${API_BASE}/api/feedback`, {
        method: "POST",
        body: JSON.stringify({ categoria: categoriaFeedbackActiva, mensaje })
      });
      if (!res.ok) {
        mostrarToast(await extraerDetalleError(res, "No se pudo enviar el mensaje."));
        return;
      }
      if (ta) ta.value = "";
      const cont = document.getElementById("contador-feedback");
      if (cont) cont.textContent = "0 / 500";
      cerrarModalFeedback();
      mostrarToast("Gracias por tu aporte.");
    } catch (e) {
      mostrarToast(e.message || "Error al enviar.");
    }
  });
};
