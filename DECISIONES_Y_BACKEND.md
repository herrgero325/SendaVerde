# Decisiones y pendientes

## 1. Decisiones ya tomadas

- **Radio de 200 m.** Para reportar agua, confirmarla o darla de baja hace falta GPS y estar a 200 m o menos de la cuadra. Lo hace cumplir el servidor (antes solo la app, con 450 m, y era salteable). El servidor calcula el punto publicado y ya no confía en las coordenadas que manda el cliente.
- **Modelo de sombra.** Manda el de la app (densidad de copa + proyección geométrica), que es también el que usa la API para los reportes de sombra de los vecinos. Se eliminó la fórmula "compartida" que nadie usaba, junto con sus vectores y tests.
- **Un solo vocabulario de niveles de agua**, el del servidor. Antes la app y la API usaban nombres distintos y todo reporte de agua fallaba con error 422. Un test de contrato lo vigila.
- **Un reporte nuevo nunca baja la gravedad** ya publicada en una cuadra (orden: cubre el cordón < pasa el tobillo < no pasa un auto < no se cruza a pie).
- **Código eliminado:** `backend/`, `shared/`, `frontend/sendaverde_ui.js`, los endpoints `/api/storms*` (nadie los usaba y cualquier vecino podía escribir en ellos), los envíos por Gmail SMTP y Resend (con Brevo configurado nunca se ejecutaban) y campos que el servidor recibía y descartaba.
- **Los vecinos corrigen al sistema.** Cada vecino tiene un voto por cuadra. El voto se traduce según dónde está el sol en ese momento (la mañana y la tarde son comparables) y se mezcla con la estimación satelital, que pesa como 1,5 votos. De día, un solo vecino que dice "menos sombra" baja el valor de 100% a ~68%, y con 3 vecinos queda en ~44%. De noche el voto pesa 10 veces menos. Un test lo vigila.
- **Alertas.** Se leen los feeds RSS oficiales del SMN (la lista está en `smn.gob.ar/rss`: alertas y advertencias, y temperaturas extremas), que enlazan a archivos CAP. El SMN indica la zona afectada como **polígono de coordenadas** (el campo con el nombre del lugar viene vacío), así que se verifica si el pueblo cae dentro del polígono; si una alerta trae nombre de zona, se usa como respaldo con filtro de homónimos (Comodoro Rivadavia, América del Sur, etc.). Solo se muestran alertas vigentes (con aviso de hasta 24 h de anticipación); una actualización o cancelación deja sin efecto a la anterior. Cada archivo CAP se descarga una sola vez, y el SMN se consulta como máximo cada 2 minutos sin importar cuántos usuarios haya. La app dice **"sin alertas"** solo cuando pudo leer el SMN completo; si no pudo, dice "sin avisos" y lo explica en el panel. Los avisos que calcula la propia app con el clima se llaman **"Aviso estimado"**, nunca "Alerta amarilla".
- **Carga.** `/api/estado` se arma una vez cada 5 segundos aunque lo pidan muchos a la vez, y se renueva al instante cuando alguien reporta. Con 60 usuarios simultáneos pasó de 72 a 342 pedidos por segundo.
- **Honestidad de los datos (paquete A, 06/12/2026).** Lo que la app muestra debe ser verdad o decir que es una estimación. Los 30 refugios figuran **"sin verificar"**: su horario, aire acondicionado y agua los asigna el generador por tipo de lugar (no son datos confirmados), así que ya no se muestran como "Abierto ahora" ni con la sigla AC/H2O hasta que alguien los confirme (se cargan con `verificado: true` y `verificado_fecha`). La sombra se muestra en **palabras** (mucha / media / poca / casi nada) porque el valor es un índice relativo estimado por satélite, no un porcentaje medido. Se sacó la frase fija "tu ruta a la plaza tiene 70% de sombra" (no se calculaba). La sección **Acerca de los datos** de Ajustes indica fuente y fecha de cada dato. Tests y prueba de navegador impiden que vuelva a pasar.
- **Administración por header** (`X-Admin-Key`). `/api/health` es público y mínimo; el detalle quedó en `/api/admin/estado`.

## Pendientes de producto en el backend

- **Verificar los refugios** con la planilla `Verificacion_refugios_SendaVerde.xlsx` (llamar o visitar cada lugar). Mientras tanto, "Refugio cercano" elige el más cercano "abierto" según un horario supuesto, sin exigir aire acondicionado: ahora avisa "sin verificar"; cuando haya datos reales debería elegir solo entre lugares verificados y con aire.
- **Calidad de la sombra y del relieve.** El 56% de las cuadras tiene un valor de sombra fijado por regla (0,05 "rural" en 726 y 0,85 "zona verde" en 506), y el relieve es un modelo de 90 m con error vertical de varios metros, sin resolución para diferencias de decímetros. Se revisa después de la caminata de validación (fin de año) y con los datos que aporten Defensa Civil, Bomberos y la Municipalidad.
- **Alertas del SMN:** el feed vigente de alertas (`rss_alertaCAP_nuevo_2026.xml`) responde y, cuando no hay alertas, viene sin ningún `<item>` (verificado el 05/12/2026). El feed viejo (`ws.smn.gob.ar`) y el índice `CAP/AR.php` daban 503. **Para saber qué falló en cualquier momento basta con abrir `/api/alerta-smn`: el campo `detalle` dice qué feed o archivo falló y con qué error** (sin claves ni datos sensibles). La app dice "sin alertas" solo si se leyeron todos los feeds; si alguno falla, dice "sin avisos" y lo explica. Todavía no vimos un feed con una alerta real: conviene confirmar la primera que aparezca. Supuestos: el color se toma del texto ("alerta amarilla/naranja/roja") o de la severidad CAP (Moderate = amarilla, Severe = naranja, Extreme = roja). El nombre del feed incluye el año: si en 2027 cambia, se corrige con `SMN_RSS_ALERTAS_URL`. No se leen los "avisos a muy corto plazo". **Los feeds son CC BY 4.0: la app cita al SMN como fuente en el panel de alertas.** **Las alertas se actualizan en segundo plano:** los vecinos reciben siempre el último dato bueno al instante (si tiene menos de 30 minutos) y, si el SMN está lento, nadie espera. Antes, con el SMN lento, todos los usuarios esperaban lo mismo que tardaba el SMN, ocupando hilos del servidor. Cada archivo de alerta se reintenta una vez con 12 segundos de paciencia; si falla, `/api/alerta-smn` informa su nombre (trae el fenómeno y la zona, p. ej. `..._Zonda_Cordillera_...`). **Cada producto cuenta por separado:** desde Render el feed de temperaturas extremas se cuelga a menudo y el de alertas y advertencias responde, así que `/api/alerta-smn` informa `fuentes: {alertas, temperaturas}`. Si solo falta calor, el panel dice "Sin alertas ni advertencias del SMN para la zona. No pudimos consultar el aviso de temperaturas extremas" (el indicador chico sigue diciendo "sin avisos", a propósito). Cada feed se lee con 12 s de paciencia y un reintento, y si falla un momento se usa lo último leído de él (menos de 30 min). No se usa la API interna de la web del SMN (`ws1.smn.gob.ar/v1/warning/...`): no está documentada, restringe el acceso a su propio sitio y identifica las zonas con números internos (`area_id`) en vez de coordenadas; el canal oficial para desarrolladores es el RSS/CAP.
- **Los votos de sombra no vencen.** Los árboles cambian con las estaciones y las podas. Conviene que un voto pese menos con el tiempo o que se pueda renovar.
- **Dar de baja un reporte:** hoy alcanza con un solo vecino a menos de 200 m. ¿Se exige que lo confirmen dos, como para publicar?
- **Mejoras parciales del agua:** si el nivel baja de "no pasa un auto" a "cubre el cordón", hoy el mapa mantiene el más grave hasta que vence el reporte (30 min sin confirmaciones). ¿Se admite bajar el nivel con la confirmación de dos vecinos?
- **Confirmación por nombre de calle:** dos reportes en cuadras distintas con el mismo nombre de calle se "confirman" entre sí. Conviene acotarlo a cuadras cercanas.
- **Reportes de sombra y de comercios:** no tienen radio. ¿Se les aplica el mismo criterio de 200 m?
- **Contraseña mínima de 6 caracteres:** conviene subirla a 8 (hay que cambiar la app y la API a la vez).
- **Datos:** los logs y eventos guardan el correo del vecino y no se borran nunca. Falta una política de retención. La tabla `storm_events` quedó sin uso en Neon: se puede borrar con `DROP TABLE storm_events;`.
- **Sesiones:** el token dura 30 días y no se puede revocar. Opciones: acortarlo o agregar un contador de versión por usuario.

## 2. Métricas de uso (requiere backend + decisión de privacidad)

Hoy no sabemos cuánta gente usa la app. Propuesta mínima y sin datos personales:

- `POST /api/metricas` con `{"evento": "ruta_calculada" | "app_instalada" | "reporte_enviado" | "visita"}`. Sin IP, sin usuario, sin ubicación. El servidor solo incrementa un contador por día y evento.
- `GET /api/metricas/resumen` protegido (token de admin) que devuelve los contadores por día.
- Frontend: ~20 líneas con `navigator.sendBeacon` (puedo hacerlo apenas exista el endpoint).

**Decisiones:** qué eventos medir, cuánto tiempo guardarlos, y si se agrega una línea de transparencia en la app ("contamos usos anónimos para mejorar el servicio").

## 3. Notificaciones push de anegamiento (requiere backend + decisión de producto)

El frontend ya es instalable como PWA, que es el requisito para recibir push (en iPhone solo funcionan con la app instalada, iOS 16.4+).

Backend: claves VAPID, tabla de suscripciones, `POST /api/push/suscribir` y un proceso que envíe el aviso cuando un anegamiento pasa a **confirmado** (la lógica de confirmación por vecinos ya existe en `api/main.py` (`calcular_confirmacion_anegamiento`)). Frontend: pedir permiso en contexto (nunca al abrir la app) y un manejador `push` en `sw.js`.

**Decisiones:** qué dispara un aviso, a quién (todo el pueblo o por cercanía), límite de frecuencia, texto del mensaje y quién es responsable si un aviso es erróneo.

## 4. Moderación de reportes colaborativos (requiere backend + definir responsables)

Hoy cualquier vecino verificado puede publicar y no hay forma de bajar un reporte falso. Propuesta: campo `rol` en usuarios (`vecino` / `moderador`), `POST /api/moderacion/reportes/{id}/ocultar` con registro de quién y cuándo, y una pantalla mínima para moderadores.

**Decisión:** quién modera (¿la municipalidad, un grupo de vecinos?) y con qué criterio.

## 5. Seguridad y accesibilidad: lo que sigue pendiente

- **Token de sesión en `localStorage`.** Ahora la CSP bloquea scripts inline y externos, lo que reduce mucho el riesgo de robo por XSS, pero la opción más sólida es cookie `HttpOnly; SameSite`, que requiere cambios en la API (CORS con credenciales). Decisión conjunta con quien lleve el backend.
- **`style-src 'unsafe-inline'` sigue activo:** hay ~28 atributos `style="..."` repartidos en el HTML y las plantillas. Moverlos a clases CSS permitiría cerrarlo del todo. Riesgo bajo (no ejecuta código), pero es el último paso para una CSP estricta.
- **Accesibilidad:** ya están los roles de diálogo, el foco, Escape, el zoom habilitado y `prefers-reduced-motion`. Falta una revisión de contraste de colores, probar con lector de pantalla (TalkBack/VoiceOver) en un celular real, y diseñar el layout de escritorio (hoy hay una sola media query).
- **Siguiente paso técnico:** convertir `web/js/` en módulos ES con `import`/`export` reales, eliminando las variables globales compartidas. Hoy es una división en archivos por responsabilidad; el paso a módulos reales es un cambio mayor que conviene hacer con los tests de CI ya en funcionamiento.
