# Decisiones pendientes y especificación para backend

Este documento reúne lo que **no se pudo resolver solo desde el frontend**: necesita una decisión de producto o trabajo en la API.

## 1. Hay dos fórmulas de sombra distintas (decisión de producto, prioridad alta)

| Dónde | Modelo |
|---|---|
| `web/js/08-clima-y-sol.js` (`calcularSombraArborea`, `calcularFrescuraTermica`) — **lo que ve el usuario hoy** | densidad de copa + proyección geométrica de la sombra + carga térmica del cemento |
| `backend/sendaverde_core.py` y `frontend/sendaverde_ui.js` (no se carga en `index.html`) | factor por altura solar + retención de calor |

Además, los **vectores de prueba compartidos** (`shared/shared_vectors.json`) no coinciden con ninguna de las dos implementaciones del segundo modelo: backend y UI dan exactamente lo mismo entre sí (ahora lo verifica `tests/parity_shade.mjs` sobre 1.440 combinaciones), pero difieren de los valores "esperados" del archivo (ej.: `mediodia_arbol_alto` espera frescura 0.785 y ambos dan 0.759). Antes de este cambio esos tests ni siquiera corrían (apuntaban a un archivo con otro nombre). Hoy el test de vectores figura como **falla conocida** en el CI.

**Qué hace falta decidir:** cuál es el modelo correcto.
- **A)** El de la app es el bueno → portarlo al backend, regenerar los vectores desde él y que `sendaverde_ui.js` desaparezca o se use de verdad.
- **B)** El compartido es el bueno → migrar `app.js` a él (cambiaría los resultados visibles del ruteo; habría que revalidar con gente que conozca las calles).

Mientras no se decida, nada de esto afecta al usuario: la app usa solo su modelo propio.

## 2. Métricas de uso (requiere backend + decisión de privacidad)

Hoy no sabemos cuánta gente usa la app. Propuesta mínima y sin datos personales:

- `POST /api/metricas` con `{"evento": "ruta_calculada" | "app_instalada" | "reporte_enviado" | "visita"}`. Sin IP, sin usuario, sin ubicación. El servidor solo incrementa un contador por día y evento.
- `GET /api/metricas/resumen` protegido (token de admin) que devuelve los contadores por día.
- Frontend: ~20 líneas con `navigator.sendBeacon` (puedo hacerlo apenas exista el endpoint).

**Decisiones:** qué eventos medir, cuánto tiempo guardarlos, y si se agrega una línea de transparencia en la app ("contamos usos anónimos para mejorar el servicio").

## 3. Notificaciones push de anegamiento (requiere backend + decisión de producto)

El frontend ya es instalable como PWA, que es el requisito para recibir push (en iPhone solo funcionan con la app instalada, iOS 16.4+).

Backend: claves VAPID, tabla de suscripciones, `POST /api/push/suscribir` y un proceso que envíe el aviso cuando un anegamiento pasa a **confirmado** (la lógica de confirmación por vecinos ya existe en `backend/sendaverde_core.py`). Frontend: pedir permiso en contexto (nunca al abrir la app) y un manejador `push` en `sw.js`.

**Decisiones:** qué dispara un aviso, a quién (todo el pueblo o por cercanía), límite de frecuencia, texto del mensaje y quién es responsable si un aviso es erróneo.

## 4. Moderación de reportes colaborativos (requiere backend + definir responsables)

Hoy cualquier vecino verificado puede publicar y no hay forma de bajar un reporte falso. Propuesta: campo `rol` en usuarios (`vecino` / `moderador`), `POST /api/moderacion/reportes/{id}/ocultar` con registro de quién y cuándo, y una pantalla mínima para moderadores.

**Decisión:** quién modera (¿la municipalidad, un grupo de vecinos?) y con qué criterio.

## 5. Seguridad y accesibilidad: lo que sigue pendiente

- **Token de sesión en `localStorage`.** Ahora la CSP bloquea scripts inline y externos, lo que reduce mucho el riesgo de robo por XSS, pero la opción más sólida es cookie `HttpOnly; SameSite`, que requiere cambios en la API (CORS con credenciales). Decisión conjunta con quien lleve el backend.
- **`style-src 'unsafe-inline'` sigue activo:** hay ~28 atributos `style="..."` repartidos en el HTML y las plantillas. Moverlos a clases CSS permitiría cerrarlo del todo. Riesgo bajo (no ejecuta código), pero es el último paso para una CSP estricta.
- **Accesibilidad:** ya están los roles de diálogo, el foco, Escape, el zoom habilitado y `prefers-reduced-motion`. Falta una revisión de contraste de colores, probar con lector de pantalla (TalkBack/VoiceOver) en un celular real, y diseñar el layout de escritorio (hoy hay una sola media query).
- **Siguiente paso técnico:** convertir `web/js/` en módulos ES con `import`/`export` reales, eliminando las variables globales compartidas. Hoy es una división en archivos por responsabilidad; el paso a módulos reales es un cambio mayor que conviene hacer con los tests de CI ya en funcionamiento.
