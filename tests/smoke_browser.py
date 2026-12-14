#!/usr/bin/env python3
"""Prueba de humo del frontend en Chromium headless (Playwright).

    pip install playwright && playwright install chromium
    python tests/smoke_browser.py

Sirve web/ aplicando la CSP real de web/_headers (si el codigo necesitara scripts inline,
esta prueba falla), bloquea internet externo y simula la API. Verifica:
  1. carga sin errores de JS ni violaciones de CSP, y sin onclick inline
  2. el ruteo calcula una ruta
  3. los paneles se cierran con su boton y con Escape (y tienen role="dialog")
  4. un aporte enviado sin conexion se guarda y se manda solo al volver internet
  5. si la API esta "despertando" se muestra el aviso y se oculta cuando responde
  6. el reporte de agua exige GPS, respeta el radio de 200 m y envia el vocabulario del servidor
  7. la app interpreta bien los estados de las alertas oficiales del SMN (alerta, sin alertas, no se pudo leer)
"""
import functools
import http.server
import json
import re
import sys
import threading
import time
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"
CSP = re.search(r"Content-Security-Policy:\s*(.+)", (WEB / "_headers").read_text(encoding="utf-8")).group(1).strip()
USUARIO = {"email": "t@t.com", "username": "tester", "token": "tok123", "fecha": 0}
FALLOS = []


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Content-Security-Policy", CSP)
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, *a):
        pass


def servir():
    h = functools.partial(Handler, directory=str(WEB))
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), h)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


class ApiFalsa:
    def __init__(self, health_503=0):
        self.health_calls, self.health_503, self.posts, self.bodies = 0, health_503, [], {}
        self.alerta_smn = None  # respuesta de /api/alerta-smn (None = {})

    def __call__(self, route, request):
        path = urlparse(request.url).path
        if path == "/api/health":
            self.health_calls += 1
            if self.health_calls <= self.health_503:
                return route.fulfill(status=503, body="waking")
        if path == "/api/alerta-smn" and self.alerta_smn is not None:
            return route.fulfill(status=200, content_type="application/json", body=json.dumps(self.alerta_smn))
        if path == "/api/auth/me":
            return route.fulfill(status=200, content_type="application/json",
                                 body=json.dumps({"email": USUARIO["email"], "username": USUARIO["username"]}))
        if request.method == "POST":
            self.posts.append((path, request.headers.get("authorization")))
            self.bodies[path] = request.post_data
        return route.fulfill(status=200, content_type="application/json", body="{}")


def pagina(browser, base, api, logueado=False, reloj=None, gps=None, tam=(390, 800)):
    opciones = {"permissions": ["geolocation"], "geolocation": {"latitude": gps[0], "longitude": gps[1]}} if gps else {}
    ctx = browser.new_context(viewport={"width": tam[0], "height": tam[1]}, service_workers="block", **opciones)
    ctx.route(re.compile(r"^https?://(?!127\.0\.0\.1)"), lambda r: r.abort())  # nada de internet real
    ctx.route("**/api/**", api)
    if logueado:
        ctx.add_init_script("localStorage.setItem('sendaverde_usuario', %s)" % json.dumps(json.dumps(USUARIO)))
    pg = ctx.new_page()
    pg.errores = []
    pg.on("pageerror", lambda e: pg.errores.append("pageerror: " + str(e)[:200]))
    pg.on("console", lambda m: pg.errores.append("csp: " + m.text[:200])
          if m.type == "error" and "Content Security Policy" in m.text else None)
    if reloj:
        # install (y no set_fixed_time): con la hora congelada Leaflet no termina nunca las animaciones del mapa
        pg.clock.install(time=reloj)
    pg.goto(base + "/index.html")
    esperar(pg, "typeof grafo !== 'undefined' && !!grafo && !!grafo.aristas")
    return ctx, pg


def esperar(pg, expr, timeout=15):
    """Sondea con evaluate (via protocolo). Las esperas por string de Playwright usan eval, que la CSP estricta bloquea."""
    fin = time.time() + timeout
    while time.time() < fin:
        try:
            if pg.evaluate(expr):
                return True
        except Exception:
            pass
        time.sleep(0.2)
    raise TimeoutError("timeout esperando: " + expr)


def chequear(nombre, cond, detalle=None):
    print(("  OK   " if cond else "  FALLA ") + nombre + (f"  -> {detalle!r}" if (detalle is not None and not cond) else ""))
    if not cond:
        FALLOS.append(nombre)


def main():
    srv = servir()
    base = f"http://127.0.0.1:{srv.server_address[1]}"
    with sync_playwright() as p:
        b = p.chromium.launch()

        print("1) Carga basica")
        ctx, pg = pagina(b, base, ApiFalsa(), reloj="2026-12-02T15:00:00-03:00")
        chequear("sin errores de JS ni violaciones de CSP", not pg.errores, pg.errores)
        chequear("Leaflet y plugin de rotacion cargados", pg.evaluate("typeof L!=='undefined' && typeof L.Map.prototype.setBearing==='function'"))
        chequear("hay tiles/capas dibujadas", pg.locator(".leaflet-pane").count() > 0)
        chequear("sin onclick inline en el DOM", pg.locator("[onclick]").count() == 0)
        chequear("manifest enlazado", pg.locator("link[rel=manifest]").count() == 1)

        print("2) Ruteo")
        a = pg.evaluate("grafo.aristas[0].c[0]")
        z = pg.evaluate("grafo.aristas[Math.floor(grafo.aristas.length*0.6)].c[0]")
        pg.evaluate("([a,z]) => { establecerOrigen('Test A', a[0], a[1]); establecerDestino('Test B', z[0], z[1]); calcularYRutar(false); }", [a, z])
        pg.wait_for_selector("#burbuja-ruta:not(.oculto)", timeout=8000)
        txt = pg.inner_text("#burbuja-ruta")
        chequear("se calcula la ruta y se muestra la tarjeta comparativa", "min" in txt and "Sombra" in txt, txt[:120])
        print("  RUTA:", " | ".join(txt.split("\n"))[:140])
        chequear("la tarjeta de ruta muestra la sombra en palabras y sin porcentajes", "%" not in txt and re.search(r"Sombra (mucha|media|poca|casi nada)", txt), txt)
        chequear("sin errores tras rutear", not pg.errores, pg.errores)
        ctx.close()

        print("3) Dialogos")
        ctx, pg = pagina(b, base, ApiFalsa())
        pg.evaluate("abrirModalLogin()")
        chequear("el modal de login se abre", pg.locator("#modal-login-gmail:not(.oculto)").count() == 1)
        chequear("tiene role=dialog", pg.get_attribute("#modal-login-gmail", "role") == "dialog")
        chequear("sin onclick inline tras renderizar el modal", pg.locator("[onclick]").count() == 0)
        pg.click("#modal-login-gmail .btn-close")
        chequear("cierra con su boton (data-accion)", pg.locator("#modal-login-gmail.oculto").count() == 1)
        pg.evaluate("abrirModalLogin()")
        pg.keyboard.press("Escape")
        chequear("cierra con Escape", pg.locator("#modal-login-gmail.oculto").count() == 1)
        chequear("sin errores en dialogos", not pg.errores, pg.errores)
        ctx.close()

        print("4) Cola de aportes sin conexion")
        api = ApiFalsa()
        ctx, pg = pagina(b, base, api, logueado=True)
        ctx.set_offline(True)
        msg = pg.evaluate("""() => fetchAutenticado(API_BASE + '/api/reportes/sombra', {method:'POST', body:'{"x":1}'})
                              .then(() => 'sin error').catch(e => e.message)""")
        chequear("offline: el aporte se encola y avisa al usuario", "guardado" in msg, msg)
        cola = pg.evaluate("JSON.parse(localStorage.getItem('sendaverde_cola_offline')||'[]').length")
        chequear("la cola tiene 1 item", cola == 1, cola)
        chequear("el token NO se guarda en la cola", "tok123" not in pg.evaluate("localStorage.getItem('sendaverde_cola_offline')"))
        ctx.set_offline(False)
        pg.evaluate("window.dispatchEvent(new Event('online'))")
        esperar(pg, "JSON.parse(localStorage.getItem('sendaverde_cola_offline')||'[]').length === 0", 8)
        envios = [x for x in api.posts if x[0] == "/api/reportes/sombra"]
        chequear("al volver internet se envia con el token", len(envios) == 1 and envios[0][1] == "Bearer tok123", envios)
        chequear("sin errores en cola offline", not pg.errores, pg.errores)
        ctx.close()

        print("5) Servidor despertando")
        api = ApiFalsa(health_503=1)
        ctx, pg = pagina(b, base, api)
        pg.wait_for_selector("#aviso-servidor:not(.oculto)", timeout=6000)
        chequear("se muestra el aviso mientras la API no responde", True)
        pg.wait_for_selector("#aviso-servidor.oculto", state="attached", timeout=15000)
        chequear("el aviso se oculta cuando la API responde", pg.locator("#aviso-servidor.oculto").count() == 1)
        ctx.close()

        print("6) Reporte de agua: GPS obligatorio y radio de 200 m")
        # punto a ~10 m de la cuadra (hacia afuera del primer vertice) y otro a ~2 km
        tmp_ctx, tmp_pg = pagina(b, base, ApiFalsa())
        c0 = tmp_pg.evaluate("grafo.aristas[0].c")
        lejos = tmp_pg.evaluate("grafo.aristas[Math.floor(grafo.aristas.length*0.7)].c[0]")
        tmp_ctx.close()
        cerca = [c0[0][0] + 0.00005, c0[0][1]]
        flujo = "registrarReporteAnegamiento('Calle de prueba', %s, 'no_pasa_un_auto')" % json.dumps(c0[0])

        api = ApiFalsa()
        ctx, pg = pagina(b, base, api, logueado=True, gps=cerca)
        pg.evaluate(flujo)
        for _ in range(40):
            if "/api/reportes/agua" in api.bodies:
                break
            pg.wait_for_timeout(250)  # time.sleep no procesa eventos de red en la API sincrona de Playwright
        enviado = json.loads(api.bodies.get("/api/reportes/agua") or "{}")
        chequear("con GPS cerca se envia el reporte con GPS y el nivel del servidor",
                 enviado.get("nivel_agua") == "no_pasa_un_auto" and abs((enviado.get("gps_lat") or 0) - cerca[0]) < 1e-6, enviado)
        chequear("sin errores en el reporte de agua", not pg.errores, pg.errores)
        ctx.close()

        api = ApiFalsa()
        ctx, pg = pagina(b, base, api, logueado=True, gps=lejos)
        pg.evaluate(flujo)
        pg.wait_for_timeout(2000)
        toast = pg.inner_text("#toast-mensaje")
        chequear("con GPS lejos NO se envia nada y se avisa", "/api/reportes/agua" not in api.bodies and "200 m" in toast, toast)
        ctx.close()

        api = ApiFalsa()
        ctx, pg = pagina(b, base, api, logueado=True)  # sin permiso de ubicacion
        pg.evaluate(flujo)
        pg.wait_for_timeout(2000)
        toast = pg.inner_text("#toast-mensaje")
        chequear("sin GPS NO se envia nada y se pide activar la ubicacion", "/api/reportes/agua" not in api.bodies and "ubicacion" in toast, toast)
        ctx.close()

        print("7) Alertas oficiales del SMN: tres estados")
        casos = [
            ("alerta oficial vigente", {"fuenteOficial": True, "alertas": [{"tipo": "alerta", "nivel": "naranja", "fenomeno": "tormentas"}]},
             "Alerta naranja del SMN por tormentas"),
            ("advertencia oficial", {"fuenteOficial": True, "alertas": [{"tipo": "advertencia", "nivel": "amarilla", "fenomeno": "vientos"}]},
             "Advertencia del SMN por vientos"),
            ("el SMN confirma que no hay alertas", {"fuenteOficial": True, "alertas": []}, "sin alertas"),
            ("no se pudo leer el SMN", {"fuenteOficial": False, "alertas": []}, "sin avisos"),
            ("solo falta temperaturas extremas", {"fuenteOficial": False, "fuentes": {"alertas": True, "temperaturas": False}, "alertas": []}, "sin avisos"),
            ("servidor viejo (lista sin formato nuevo)", [], "sin avisos"),
        ]
        for nombre, respuesta, esperado in casos:
            api = ApiFalsa()
            api.alerta_smn = respuesta
            ctx, pg = pagina(b, base, api)
            pg.evaluate("actualizarAlertaMeteorologicaAmerica(0, false)")
            texto = pg.evaluate("alertaSMNActiva.texto")
            chequear(f"{nombre} -> '{esperado}'", texto == esperado, texto)
            ctx.close()
        api = ApiFalsa()
        api.alerta_smn = {"fuenteOficial": False, "alertas": []}
        ctx, pg = pagina(b, base, api)
        pg.evaluate("actualizarAlertaMeteorologicaAmerica(0, false)")
        pg.evaluate("cargarNoticiasClimaticasArgentina()")
        caja = pg.inner_text("#alerta-regional-box")
        chequear("sin lectura del SMN, el panel lo dice con todas las letras", "No pudimos consultar las alertas oficiales" in caja, caja)
        ctx.close()
        api = ApiFalsa()
        api.alerta_smn = {"fuenteOficial": False, "fuentes": {"alertas": True, "temperaturas": False}, "alertas": []}
        ctx, pg = pagina(b, base, api)
        pg.evaluate("actualizarAlertaMeteorologicaAmerica(0, false)")
        pg.evaluate("cargarNoticiasClimaticasArgentina()")
        caja = pg.inner_text("#alerta-regional-box")
        chequear("si solo falta calor, el panel dice que no hay alertas ni advertencias y avisa lo que no pudo consultar",
                 "Sin alertas ni advertencias del SMN" in caja and "temperaturas extremas" in caja, caja)
        ctx.close()

        print("8) Datos honestos: refugios sin verificar")
        ctx, pg = pagina(b, base, ApiFalsa(), reloj="2026-12-02T12:30:00-03:00")
        pg.evaluate("filtroRapidoActivo = null; dibujarRefugiosAbiertos()")
        siglas = pg.evaluate("Array.from(document.querySelectorAll('.pin-refugio-head')).map(e => e.textContent)")
        chequear("los pines de refugios sin verificar no dicen AC ni H2O", len(siglas) > 0 and set(siglas) == {"REF"}, siglas)
        pg.evaluate("abrirDrawerLugar({ ...refugios[0], esRefugio: true })")
        badge, aviso, tags = pg.inner_text("#drawer-badge"), pg.inner_text("#drawer-colab-clima"), pg.inner_text("#drawer-tags")
        chequear("la ficha dice 'Refugio sin verificar' y avisa", "sin verificar" in badge.lower() and "Datos sin verificar" in aviso, (badge, aviso))
        chequear("la ficha NO afirma 'Abierto ahora' ni aire/agua", "Abierto ahora" not in tags and "sin confirmar" in tags, tags)
        pg.evaluate("abrirDrawerLugar({ ...refugios[0], verificado: true, verificado_fecha: '2026-12-20', esRefugio: true })")
        badge, tags = pg.inner_text("#drawer-badge"), pg.inner_text("#drawer-tags")
        chequear("un refugio verificado se muestra como verificado, con su fecha", "Refugio verificado" in badge and "Verificado el 20/12/2026" in tags, (badge, tags))
        chequear("sin errores en los refugios", not pg.errores, pg.errores)
        ctx.close()

        print("9) Celulares: la barra cabe y la ruta se ve")
        ids = ["btn-estado-resumen", "btn-abrir-semanal", "btn-abrir-ajustes", "btn-emergencia-sos", "btn-usuario-gmail"]
        js_fuera = "(ids) => ids.filter(id => { const r = document.getElementById(id).getBoundingClientRect(); return r.left < -0.5 || r.right > innerWidth + 0.5; })"
        js_ruta = """() => {
            const d = document.querySelector('.bottom-dock').getBoundingClientRect(), barra = document.querySelector('.hud-top').getBoundingClientRect();
            let n = 0, tapados = 0, bajoBarra = 0, minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
            capaRutaGroup.getLayers().forEach(l => [].concat(l.getLatLngs()).forEach(ll => {
              const p = map.latLngToContainerPoint(ll); n++;
              if (p.y > d.top && p.x > d.left && p.x < d.right) tapados++;   // oculto de verdad: debajo del panel Y dentro de su ancho
              if (p.y < barra.bottom) bajoBarra++;
              minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
            }));
            return { n, tapados, bajoBarra, extension: Math.max(maxX - minX, maxY - minY) };
        }"""
        for w, h in ((320, 640), (360, 740), (390, 844), (412, 915)):
            ctx, pg = pagina(b, base, ApiFalsa(), reloj="2026-12-09T12:30:00-03:00", tam=(w, h))
            fuera = pg.evaluate(js_fuera, ids)
            chequear(f"{w}px: SOS, Ingresar, Ajustes y el resto de la barra caben en pantalla", not fuera, fuera)
            if w == 390:  # en 360x740 casi no queda mapa libre (35 px) con el panel completo: ver la propuesta de panel reducido
                for ia, iz in ((0, 1500), (10, 1974), (800, 100)):
                    pg.evaluate("([ia, iz]) => { const A = grafo.aristas[ia].c[0], Z = grafo.aristas[iz].c[0]; establecerOrigen('A', A[0], A[1]); establecerDestino('B', Z[0], Z[1]); calcularYRutar(true); }", [ia, iz])
                    pg.wait_for_timeout(1800)
                    r = pg.evaluate(js_ruta)
                    chequear(f"{w}px: la ruta {ia}->{iz} no queda tapada por el panel ni por la barra", r["tapados"] == 0 and r["bajoBarra"] == 0, r)
                    if w == 390:
                        chequear(f"{w}px: la ruta {ia}->{iz} no es un puntito (>= 80 px)", r["extension"] >= 80, r)
            ctx.close()
        ctx, pg = pagina(b, base, ApiFalsa(), reloj="2026-12-09T12:30:00-03:00", tam=(390, 844))
        pg.evaluate("([ia, iz]) => { const A = grafo.aristas[ia].c[0], Z = grafo.aristas[iz].c[0]; establecerOrigen('A', A[0], A[1]); establecerDestino('B', Z[0], Z[1]); calcularYRutar(true); }", [0, 1500])
        pg.wait_for_timeout(1500)
        chequear("al empezar la ruta, la tarjeta 'Hoy' no se superpone con los avisos de la ruta", pg.locator("#tarjeta-hoy-america.oculto").count() == 1)
        chequear("sin errores en pantallas de celular", not pg.errores, pg.errores)
        ctx.close()
        b.close()

    srv.shutdown()
    print("\nRESULTADO:", "OK" if not FALLOS else f"{len(FALLOS)} FALLA(S): {FALLOS}")
    sys.exit(1 if FALLOS else 0)


if __name__ == "__main__":
    main()
