"""Tests de la API (FastAPI + SQLite temporal). Se ejecutan desde la raiz del repo:

    pip install -r api/requirements.txt pytest httpx
    python -m pytest tests -q
"""
import math
import os
import re
import sys
import tempfile
import time
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
os.environ["SENDAVERDE_DB_PATH"] = str(Path(tempfile.mkdtemp()) / "test.db")
os.environ["SENDAVERDE_SECRET_KEY"] = "clave-de-prueba-solo-para-tests-0123456789"
os.environ.pop("DATABASE_URL", None)
sys.path.insert(0, str(RAIZ / "api"))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import main as m  # noqa: E402


@pytest.fixture(scope="module")
def client():
    m.limiter.enabled = False
    with TestClient(m.app) as c:
        yield c


def crear_vecino(email, username):
    h, s = m.hashear_password("secreta123")
    with m.get_db() as db:
        db.execute(
            "INSERT INTO usuarios (email, username, password_hash, salt, verificado, creado_ms) VALUES (?,?,?,?,1,?)",
            (email, username, h, s, int(time.time() * 1000)),
        )
    return {"Authorization": "Bearer " + m.crear_token_vecino(email, username)}


@pytest.fixture(scope="module")
def ana(client):
    return crear_vecino("ana@test.com", "ana")


@pytest.fixture(scope="module")
def beto(client):
    return crear_vecino("beto@test.com", "beto")


def calles(n):
    """n cuadras distintas con al menos 2 vertices y tramo > 20 m."""
    res = []
    for aid, info in m.ARISTAS_VALIDAS.items():
        c = info["c"]
        if len(c) >= 2 and m.distancia_metros(c[0][0], c[0][1], c[1][0], c[1][1]) > 20:
            res.append((aid, c))
        if len(res) == n:
            break
    return res


def punto_a(coords, metros):
    """Punto a `metros` de la cuadra, saliendo del primer vertice hacia afuera (distancia exacta)."""
    (la0, lo0), (la1, lo1) = coords[0], coords[1]
    ky, kx = 110_540.0, 111_320.0 * math.cos(math.radians(la0))
    dx, dy = (lo0 - lo1) * kx, (la0 - la1) * ky
    n = math.hypot(dx, dy)
    p = (la0 + dy / n * metros / ky, lo0 + dx / n * metros / kx)
    real = m.punto_mas_cercano_en_polilinea(p[0], p[1], coords)[0]
    assert abs(real - metros) < max(3.0, metros * 0.05), f"el punto de prueba quedo a {real} m, no a {metros} m"
    return p


def cuerpo(aid, coords, gps=None, nivel="cubre_el_cordon"):
    b = {"arista_id": aid, "direccion": "Calle de prueba 100", "lat": coords[0][0], "lon": coords[0][1], "nivel_agua": nivel}
    if gps:
        b["gps_lat"], b["gps_lon"] = gps
    return b


# ---------------- contrato frontend <-> servidor ----------------
def test_niveles_de_agua_del_frontend_son_los_del_servidor(client, ana):
    html = (RAIZ / "web" / "index.html").read_text(encoding="utf-8")
    bloque = re.search(r"<select[^>]*>(?:(?!</select>).)*?cubre_el_cordon.*?</select>", html, re.S)
    assert bloque, "no se encontro el desplegable de niveles de agua en index.html"
    del_html = set(re.findall(r'<option value="([a-z_]+)"', bloque.group(0)))
    js = (RAIZ / "web" / "js" / "01-estado.js").read_text(encoding="utf-8")
    del_js = set(re.findall(r"^\s+([a-z_]+):", re.search(r"const NIVELES_AGUA = \{(.*?)\};", js, re.S).group(1), re.M))
    assert del_html == del_js == set(m.ETIQUETAS_NIVEL_AGUA)
    calle = calles(40)
    for i, nivel in enumerate(sorted(del_html)):
        aid, c = calle[i]
        r = client.post("/api/reportes/agua", json=cuerpo(aid, c, punto_a(c, 10), nivel), headers=ana)
        assert r.status_code == 200, (nivel, r.text)


def test_nombres_viejos_de_niveles_siguen_aceptados(client, ana):
    aid, c = calles(40)[10]
    r = client.post("/api/reportes/agua", json=cuerpo(aid, c, punto_a(c, 10), "no_pasa_auto"), headers=ana)
    assert r.status_code == 200 and r.json()["nivelAgua"] == "no_pasa_un_auto"


# ---------------- radio de 200 m ----------------
def test_reporte_sin_gps_se_rechaza(client, ana):
    aid, c = calles(40)[11]
    r = client.post("/api/reportes/agua", json=cuerpo(aid, c), headers=ana)
    assert r.status_code == 422 and "ubicación" in r.json()["detail"]


def test_reporte_a_mas_de_200_m_se_rechaza_y_a_menos_se_acepta(client, ana):
    aid, c = calles(40)[12]
    lejos = client.post("/api/reportes/agua", json=cuerpo(aid, c, punto_a(c, 250)), headers=ana)
    assert lejos.status_code == 403 and "200 m" in lejos.json()["detail"]
    cerca = client.post("/api/reportes/agua", json=cuerpo(aid, c, punto_a(c, 150)), headers=ana)
    assert cerca.status_code == 200


def test_reporte_desde_2_km_no_se_acepta(client, ana):
    (aid, c), (_, c_otra) = calles(40)[13], calles(2000)[-1]
    r = client.post("/api/reportes/agua", json=cuerpo(aid, c, tuple(c_otra[0])), headers=ana)
    assert r.status_code == 403


def test_el_servidor_publica_el_punto_de_la_cuadra_y_no_el_del_cliente(client, ana):
    aid, c = calles(40)[14]
    b = cuerpo(aid, c, punto_a(c, 50))
    b["lat"], b["lon"] = m.BOUNDS_AMERICA["min_lat"] + 0.001, m.BOUNDS_AMERICA["min_lon"] + 0.001  # mentira del cliente
    assert client.post("/api/reportes/agua", json=b, headers=ana).status_code == 200
    activo = [a for a in client.get("/api/estado").json()["reportesAnegamientosActivos"] if a["aristaId"] == aid][0]
    assert m.distancia_metros(activo["lat"], activo["lon"], c[0][0], c[0][1]) < 1.0


def test_dos_vecinos_cercanos_confirman(client, ana, beto):
    aid, c = calles(40)[15]
    assert client.post("/api/reportes/agua", json=cuerpo(aid, c, punto_a(c, 30)), headers=ana).json()["confirmaciones"] == 1
    r = client.post(f"/api/anegamientos/{aid}/confirmar", json={"gps_lat": punto_a(c, 40)[0], "gps_lon": punto_a(c, 40)[1]}, headers=beto)
    assert r.status_code == 200 and r.json()["estadoConfirmacion"] == "confirmado"


def test_confirmar_y_bajar_exigen_gps_cercano(client, ana, beto):
    aid, c = calles(40)[16]
    client.post("/api/reportes/agua", json=cuerpo(aid, c, punto_a(c, 30)), headers=ana)
    sin_gps = client.post(f"/api/anegamientos/{aid}/bajo", headers=beto)
    assert sin_gps.status_code == 422
    lejos = punto_a(c, 400)
    assert client.post(f"/api/anegamientos/{aid}/bajo", json={"gps_lat": lejos[0], "gps_lon": lejos[1]}, headers=beto).status_code == 403
    assert client.post(f"/api/anegamientos/{aid}/confirmar", json={"gps_lat": lejos[0], "gps_lon": lejos[1]}, headers=beto).status_code == 403
    assert any(a["aristaId"] == aid for a in client.get("/api/estado").json()["reportesAnegamientosActivos"])
    cerca = punto_a(c, 20)
    assert client.post(f"/api/anegamientos/{aid}/bajo", json={"gps_lat": cerca[0], "gps_lon": cerca[1]}, headers=beto).status_code == 200
    assert not any(a["aristaId"] == aid for a in client.get("/api/estado").json()["reportesAnegamientosActivos"])
    # idempotente: dar de baja algo que ya no esta no falla
    assert client.post(f"/api/anegamientos/{aid}/bajo", json={"gps_lat": cerca[0], "gps_lon": cerca[1]}, headers=beto).status_code == 200


def test_un_reporte_mas_leve_no_baja_la_gravedad(client, ana, beto):
    aid, c = calles(40)[17]
    client.post("/api/reportes/agua", json=cuerpo(aid, c, punto_a(c, 20), "no_se_cruza_a_pie"), headers=ana)
    r = client.post("/api/reportes/agua", json=cuerpo(aid, c, punto_a(c, 25), "cubre_el_cordon"), headers=beto)
    assert r.json()["nivelAgua"] == "no_se_cruza_a_pie"
    activo = [a for a in client.get("/api/estado").json()["reportesAnegamientosActivos"] if a["aristaId"] == aid][0]
    assert activo["nivelAgua"] == "no_se_cruza_a_pie"
    # y uno mas grave si sube la gravedad
    aid2, c2 = calles(40)[18]
    client.post("/api/reportes/agua", json=cuerpo(aid2, c2, punto_a(c2, 20), "cubre_el_cordon"), headers=ana)
    r2 = client.post("/api/reportes/agua", json=cuerpo(aid2, c2, punto_a(c2, 20), "no_pasa_un_auto"), headers=beto)
    assert r2.json()["nivelAgua"] == "no_pasa_un_auto"


# ---------------- cuentas ----------------
def test_registrarse_de_nuevo_no_reinicia_el_limite_de_codigos(client, monkeypatch):
    enviados = []
    monkeypatch.setattr(m, "enviar_codigo_verificacion", lambda email, usr, codigo: enviados.append(email))
    cuerpo_reg = {"username": "victima1", "email": "victima@test.com", "password": "abcdef"}
    codigos = [client.post("/api/auth/register", json=cuerpo_reg).status_code for _ in range(m.MAX_OTP_REENVIOS_HORA + 2)]
    assert codigos[: m.MAX_OTP_REENVIOS_HORA] == [200] * m.MAX_OTP_REENVIOS_HORA
    assert set(codigos[m.MAX_OTP_REENVIOS_HORA :]) == {429}
    assert len(enviados) == m.MAX_OTP_REENVIOS_HORA


def test_login_de_usuario_inexistente_cuesta_lo_mismo_que_uno_real(client, monkeypatch):
    llamadas = []
    original = m.verificar_password
    monkeypatch.setattr(m, "verificar_password", lambda *a: llamadas.append(1) or original(*a))
    r = client.post("/api/auth/login", json={"identificador": "no_existe_zzz", "password": "mala123"})
    assert r.status_code == 401 and len(llamadas) == 1


# ---------------- administracion y superficie publica ----------------
def test_health_es_publico_y_minimo(client):
    r = client.get("/api/health")
    assert r.status_code == 200 and r.json() == {"status": "ok"}


def test_admin_solo_con_header(client, monkeypatch):
    monkeypatch.setattr(m, "ADMIN_KEY", "clave-admin-de-prueba")
    assert client.get("/api/admin/estado").status_code == 403
    assert client.get("/api/admin/estado", headers={"X-Admin-Key": "otra-clave"}).status_code == 403
    ok = client.get("/api/admin/estado", headers={"X-Admin-Key": "clave-admin-de-prueba"})
    assert ok.status_code == 200 and "vecinos_verificados" in ok.json()
    assert client.get("/api/admin/logs?key=clave-admin-de-prueba").status_code == 403  # por URL ya no
    assert client.get("/api/admin/logs", headers={"X-Admin-Key": "clave-admin-de-prueba"}).status_code == 200


def test_endpoints_de_tormentas_ya_no_existen(client):
    assert client.get("/api/storms").status_code == 404
    assert client.get("/api/storms/summary").status_code == 404


# ---------------- IP del cliente (limite de tasa) ----------------
def _pedido(xff):
    from starlette.requests import Request
    return Request({"type": "http", "method": "GET", "path": "/", "query_string": b"",
                    "headers": [(b"x-forwarded-for", xff.encode())], "client": ("10.0.0.1", 1234)})


def test_ip_del_cliente_no_se_puede_falsear_con_x_forwarded_for(monkeypatch):
    cadena_real = "186.141.137.9, 172.71.147.51, 10.193.141.150"  # cliente, Cloudflare, Render (log real)
    monkeypatch.setattr(m, "TRUSTED_PROXY_HOPS", 2)
    assert m.obtener_ip_cliente(_pedido(cadena_real)) == "186.141.137.9"
    assert m.obtener_ip_cliente(_pedido("9.9.9.9, " + cadena_real)) == "186.141.137.9"  # IP inventada: se ignora
    assert m.obtener_ip_cliente(_pedido("1.1.1.1, 2.2.2.2, 3.3.3.3, " + cadena_real)) == "186.141.137.9"


def test_sin_proxies_configurados_se_usa_la_ip_del_servidor(monkeypatch):
    monkeypatch.setattr(m, "TRUSTED_PROXY_HOPS", 0)
    assert m.obtener_ip_cliente(_pedido("9.9.9.9, 8.8.8.8")) == "10.0.0.1"


# ---------------- alertas del SMN ----------------
@pytest.mark.parametrize("alerta, esperado", [
    ({"title": "Alerta amarilla por tormentas", "zones": ["Buenos Aires: Rivadavia, Trenque Lauquen"]}, True),
    ({"title": "Alerta", "zones": ["Buenos Aires: América"]}, True),
    ({"title": "Alerta naranja", "zones": ["Noroeste de la provincia de Buenos Aires"]}, True),
    ({"title": "Alerta", "zones": ["Chubut: Comodoro Rivadavia"]}, False),            # homonimo en otra provincia
    ({"title": "Alerta", "zones": ["Salta: Rivadavia"]}, False),                        # Rivadavia sin Buenos Aires
    ({"title": "Tormenta en el centro y norte de América del Sur"}, False),            # no es el pueblo
    ({"title": "Alerta", "zones": ["Chubut: Comodoro Rivadavia", "Buenos Aires: Rivadavia"]}, True),  # lista mixta
    ({"station": "Comodoro Rivadavia Aero", "temp": 21.0}, False),                       # registro de clima, no alerta
    ({"title": "Alerta", "zones": ["Mendoza: Capital"]}, False),
])
def test_filtro_de_alertas_locales(alerta, esperado):
    assert m.alerta_es_local(alerta) is esperado


def _reloj(monkeypatch, valor):
    monkeypatch.setattr(m.time, "monotonic", lambda: valor[0])


def test_smn_se_consulta_una_vez_aunque_entren_muchos_usuarios(monkeypatch):
    valor = [1000.0]
    _reloj(monkeypatch, valor)
    m._SMN_CACHE.update(ts=0.0, ok_ts=0.0, ok=False, data=[])
    llamadas = []
    monkeypatch.setattr(m, "_consultar_alertas_smn", lambda: (llamadas.append(1) or [{"title": "Rivadavia, Buenos Aires"}], True))
    for _ in range(100):
        assert m.obtener_alertas_smn_cacheadas() == [{"title": "Rivadavia, Buenos Aires"}]
    assert len(llamadas) == 1
    valor[0] += m.SMN_TTL_OK_S + 1                      # pasa el tiempo de validez: se vuelve a consultar (en segundo plano)
    m.obtener_alertas_smn_cacheadas()
    m._SMN_HILO.join(2)
    assert len(llamadas) == 2


def test_smn_caido_no_deja_alertas_viejas_para_siempre(monkeypatch):
    valor = [5000.0]
    _reloj(monkeypatch, valor)
    m._SMN_CACHE.update(ts=0.0, ok_ts=0.0, ok=False, data=[])
    monkeypatch.setattr(m, "_consultar_alertas_smn", lambda: ([{"title": "Rivadavia, Buenos Aires"}], True))
    assert m.obtener_alertas_smn_cacheadas()                     # hay alerta
    def caido():
        raise TimeoutError("SMN no responde")
    monkeypatch.setattr(m, "_consultar_alertas_smn", caido)
    valor[0] += m.SMN_TTL_OK_S + 1
    assert m.obtener_alertas_smn_cacheadas()                     # SMN caido: se conserva el ultimo dato bueno...
    m._SMN_HILO.join(2)
    valor[0] += m.SMN_MAX_ANTIGUEDAD_S + 1
    assert m.obtener_alertas_smn_cacheadas() == []               # ...pero vence a los 30 min: nunca una alerta vieja
    m._SMN_HILO.join(2)


def test_el_endpoint_del_smn_devuelve_lista(client, monkeypatch):
    m._SMN_CACHE.update(ts=0.0, ok_ts=0.0, ok=False, data=[])
    monkeypatch.setattr(m, "_consultar_alertas_smn", lambda: ([], True))
    r = client.get("/api/alerta-smn")
    assert r.status_code == 200 and r.json() == {"fuenteOficial": True, "fuentes": {"alertas": True, "temperaturas": True}, "alertas": [], "detalle": []}


# ---------------- cache de /api/estado ----------------
def test_estado_se_arma_una_vez_por_ventana_y_un_reporte_se_ve_al_instante(client, ana, monkeypatch):
    m.invalidar_cache_estado()
    construidas = []
    original = m._construir_estado
    monkeypatch.setattr(m, "_construir_estado", lambda: construidas.append(1) or original())
    for _ in range(50):
        assert client.get("/api/estado").status_code == 200
    assert len(construidas) == 1                                 # 50 usuarios, 1 consulta a la base
    aid, c = calles(60)[40]
    r = client.post("/api/reportes/agua", json=cuerpo(aid, c, punto_a(c, 20)), headers=ana)
    assert r.status_code == 200
    activos = client.get("/api/estado").json()["reportesAnegamientosActivos"]
    assert any(a["aristaId"] == aid for a in activos)            # el reporte aparece de inmediato (cache invalidada)
    assert len(construidas) == 2


# ---------------- contrato: toda ruta que llama el frontend existe ----------------
def test_toda_ruta_que_llama_el_frontend_existe_en_el_servidor():
    patrones = [re.compile("^" + re.sub(r"\{[^}]+\}", "[^/]+", r.path) + "$") for r in m.app.routes if r.path.startswith("/api")]
    llamadas = set()
    for js in (RAIZ / "web" / "js").glob("*.js"):
        for mt in re.finditer(r"(?:`\$\{API_BASE\}|API_BASE \+ [\"'])(/api/[^`\"'?]*)", js.read_text(encoding="utf-8")):
            llamadas.add(re.sub(r"\$\{[^}]+\}", "x", mt.group(1)))
    assert llamadas, "no se encontraron llamadas a la API en el frontend (cambio el formato?)"
    faltan = sorted(r for r in llamadas if not any(p.match(r) for p in patrones))
    assert not faltan, f"el frontend llama a rutas que el servidor no tiene: {faltan}"


# ---------------- la promesa del proyecto: los vecinos corrigen la sombra ----------------
def test_los_vecinos_corrigen_la_sombra_de_dia_mucho_mas_que_de_noche(client, ana, beto, monkeypatch):
    from datetime import datetime as dt_real

    class Reloj(dt_real):
        ahora = None

        @classmethod
        def now(cls, tz=None):
            return cls.ahora

    monkeypatch.setattr(m, "datetime", Reloj)
    arboladas = [aid for aid, info in m.ARISTAS_VALIDAS.items() if float(info.get("s", 0)) >= 0.8][:2]
    dia, noche = arboladas
    base_dia, base_noche = float(m.ARISTAS_VALIDAS[dia]["s"]), float(m.ARISTAS_VALIDAS[noche]["s"])

    Reloj.ahora = dt_real(2026, 12, 2, 12, 30, tzinfo=m.TZ_AR)
    assert client.post("/api/reportes/sombra", json={"arista_id": dia, "valor": 0.15}, headers=ana).status_code == 200
    Reloj.ahora = dt_real(2026, 12, 2, 23, 0, tzinfo=m.TZ_AR)
    assert client.post("/api/reportes/sombra", json={"arista_id": noche, "valor": 0.15}, headers=ana).status_code == 200

    m.invalidar_cache_estado()
    consenso = client.get("/api/estado").json()["reportesVecinos"]
    assert consenso[dia] < base_dia - 0.25, "un vecino que dice 'menos sombra' de dia tiene que mover el valor de forma visible"
    assert base_noche - consenso[noche] < 0.1, "de noche nadie puede juzgar la sombra: el voto pesa mucho menos"
    # un segundo vecino que coincide sigue bajando el valor
    Reloj.ahora = dt_real(2026, 12, 2, 12, 30, tzinfo=m.TZ_AR)
    client.post("/api/reportes/sombra", json={"arista_id": dia, "valor": 0.15}, headers=beto)
    m.invalidar_cache_estado()
    assert client.get("/api/estado").json()["reportesVecinos"][dia] < consenso[dia]


def test_diagnostico_del_smn_es_solo_para_admin(client, monkeypatch):
    monkeypatch.setattr(m, "ADMIN_KEY", "clave-admin-de-prueba")
    monkeypatch.setattr(m, "_probar_url_smn", lambda etiqueta, url, ua: {"prueba": etiqueta, "url": url, "estado": 403})
    monkeypatch.setattr(m, "_consultar_alertas_smn", lambda: ([], True))
    assert client.get("/api/admin/smn").status_code == 403
    ok = client.get("/api/admin/smn", headers={"X-Admin-Key": "clave-admin-de-prueba"})
    assert ok.status_code == 200 and len(ok.json()["pruebas"]) == 3 and "ultimo_error" in ok.json()["cache"]


def test_el_error_del_smn_queda_registrado_con_su_codigo(monkeypatch, capsys):
    import urllib.error
    valor = [9000.0]
    monkeypatch.setattr(m.time, "monotonic", lambda: valor[0])
    m._SMN_CACHE.update(ts=0.0, ok_ts=0.0, ok=False, data=[], error="")

    def prohibido():
        raise urllib.error.HTTPError(m.SMN_URLS_RSS[0], 403, "Forbidden", {}, None)

    monkeypatch.setattr(m, "_consultar_alertas_smn", prohibido)
    assert m.obtener_alertas_smn_cacheadas() == []
    assert "HTTPError HTTP 403" in capsys.readouterr().out and m._SMN_CACHE["error"] == "HTTPError HTTP 403"


def test_la_app_solo_dice_sin_alertas_si_pudo_leer_el_smn():
    for js in (RAIZ / "web" / "js").glob("*.js"):
        for n, linea in enumerate(js.read_text(encoding="utf-8").splitlines(), 1):
            if re.search(r"sin alertas", linea, re.I):
                assert "smnFuenteOficial" in linea, f"{js.name}:{n} afirma 'sin alertas' sin depender de que el SMN se haya podido leer"
    assert not re.search(r"sin alertas?\b", (RAIZ / "web" / "index.html").read_text(encoding="utf-8"), re.I)


def test_clave_admin_con_caracteres_no_ascii_no_rompe_con_error_500(client, monkeypatch):
    monkeypatch.setattr(m, "ADMIN_KEY", "clave\u00a0con-espacio-especial")  # p. ej. pegado con un espacio raro
    for ruta in ("/api/admin/estado", "/api/admin/logs", "/api/admin/smn"):
        assert client.get(ruta, headers={"X-Admin-Key": "otra-clave"}).status_code == 403, ruta
        assert client.get(ruta).status_code == 403, ruta


def test_si_una_prueba_del_diagnostico_falla_igual_responde(client, monkeypatch):
    monkeypatch.setattr(m, "ADMIN_KEY", "clave-admin-de-prueba")

    def roto(etiqueta, url, ua):
        raise ConnectionResetError("el SMN corto la conexion")

    monkeypatch.setattr(m, "_probar_url_smn", roto)
    monkeypatch.setattr(m, "_consultar_alertas_smn", lambda: ([], True))
    r = client.get("/api/admin/smn", headers={"X-Admin-Key": "clave-admin-de-prueba"})
    assert r.status_code == 200 and all(p["error"] == "ConnectionResetError" for p in r.json()["pruebas"])


# ---------------- alertas oficiales del SMN (formato CAP real: la zona viene como POLIGONO) ----------------
import http.server  # noqa: E402
import threading  # noqa: E402
from datetime import datetime, timedelta  # noqa: E402

POLI_AMERICA = "-35.2,-63.3 -35.2,-62.6 -35.8,-62.6 -35.8,-63.3"            # rodea al pueblo
POLI_CORDILLERA = "-28.8,-69.26 -28.68,-69.22 -28.52,-69.14 -28.44,-69 -28.6,-68.72"  # poligono real de una alerta de zonda


def cap_xml(poligono=POLI_AMERICA, evento="Tormenta", severidad="Severe", desde=None, hasta=None, estado="Actual",
            tipo="Alert", ident="urn:oid:A1", refs="", area_desc="", titulo=None):
    ahora = datetime.now(m.TZ_AR)
    desde = desde or ahora - timedelta(hours=1)
    hasta = hasta or ahora + timedelta(hours=6)
    poli = f"<polygon>{poligono}</polygon>" if poligono else ""
    ref = f"<references>{refs}</references>" if refs else ""
    return (
        f'<?xml version="1.0"?><alert xmlns="urn:oasis:names:tc:emergency:cap:1.2"><identifier>{ident}</identifier>'
        f"<sender>smn@smn.gob.ar</sender><sent>{ahora.isoformat()}</sent><status>{estado}</status><msgType>{tipo}</msgType>"
        f"<scope>Public</scope>{ref}<info><language>es-AR</language><category>Met</category><event>{evento}</event>"
        f"<urgency>Future</urgency><severity>{severidad}</severity><certainty>Likely</certainty><onset>{desde.isoformat()}</onset>"
        f"<expires>{hasta.isoformat()}</expires><senderName>Servicio Meteorologico Nacional</senderName>"
        f"<headline>{titulo or evento}</headline><description>El area sera afectada</description>"
        f"<area><areaDesc>{area_desc}</areaDesc>{poli}</area></info></alert>"
    )


def locales(*xmls):
    alertas = []
    for x in xmls:
        alertas += m._parsear_alertas_cap(m._xml_seguro(x.encode("utf-8")), "https://ssl.smn.gob.ar/feeds/CAP/xml_generados/x.xml")
    return m._alertas_vigentes_y_locales(alertas, datetime.now(m.TZ_AR))


def test_alerta_con_poligono_que_incluye_al_pueblo_se_muestra():
    r = locales(cap_xml())
    assert len(r) == 1 and r[0]["nivel"] == "naranja" and r[0]["fenomeno"] == "tormentas" and r[0]["tipo"] == "alerta"


def test_alerta_con_poligono_lejano_no_se_muestra():
    assert locales(cap_xml(POLI_CORDILLERA, evento="Viento Zonda")) == []


def test_alertas_vencidas_futuras_lejanas_o_de_prueba_no_se_muestran():
    ahora = datetime.now(m.TZ_AR)
    assert locales(cap_xml(hasta=ahora - timedelta(minutes=5))) == []
    assert locales(cap_xml(desde=ahora + timedelta(days=2), hasta=ahora + timedelta(days=3))) == []
    assert locales(cap_xml(estado="Test")) == []
    assert len(locales(cap_xml(desde=ahora + timedelta(hours=5), hasta=ahora + timedelta(hours=20)))) == 1  # empieza hoy: si


def test_una_actualizacion_o_cancelacion_deja_sin_efecto_a_la_alerta_anterior():
    original = cap_xml(ident="urn:oid:A1")
    assert locales(original, cap_xml(ident="urn:oid:A2", tipo="Cancel", refs="smn@smn.gob.ar,urn:oid:A1,2026-12-04T10:00:00-03:00")) == []
    actualizada = cap_xml(ident="urn:oid:A2", tipo="Update", severidad="Extreme", refs="smn@smn.gob.ar,urn:oid:A1,2026-12-04T10:00:00-03:00")
    r = locales(original, actualizada)
    assert len(r) == 1 and r[0]["nivel"] == "roja"


def test_si_el_texto_dice_el_color_se_respeta_y_si_no_se_usa_la_severidad():
    assert locales(cap_xml(severidad="Severe", titulo="Alerta amarilla por tormentas"))[0]["nivel"] == "amarilla"
    assert locales(cap_xml(severidad="Moderate"))[0]["nivel"] == "amarilla"
    assert locales(cap_xml(severidad="Extreme"))[0]["nivel"] == "roja"


def test_respaldo_por_nombre_de_zona_cuando_no_hay_poligono():
    assert len(locales(cap_xml(poligono="", area_desc="Buenos Aires: Rivadavia, Trenque Lauquen"))) == 1
    assert locales(cap_xml(poligono="", area_desc="Chubut: Comodoro Rivadavia")) == []


def test_un_xml_con_entidades_externas_se_rechaza():
    with pytest.raises(ValueError):
        m._xml_seguro(b'<?xml version="1.0"?><!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>')


class _FeedFalso:
    """Servidor local que imita el RSS del SMN y sus archivos CAP, y cuenta los pedidos."""

    def __init__(self, archivos):
        self.archivos, self.pedidos = archivos, {}
        falso = self

        class H(http.server.BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_GET(self):
                falso.pedidos[self.path] = falso.pedidos.get(self.path, 0) + 1
                cuerpo = falso.archivos.get(self.path)
                if cuerpo is None:
                    self.send_response(404)
                    self.end_headers()
                    return
                self.send_response(200)
                self.end_headers()
                self.wfile.write(cuerpo.encode("utf-8"))

        self.srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.base = f"http://127.0.0.1:{self.srv.server_address[1]}"

    def cerrar(self):
        self.srv.shutdown()


def _rss(base, rutas):
    items = "".join(f"<item><title>Alerta</title><link>{base}{r}</link></item>" for r in rutas)
    return f'<?xml version="1.0"?><rss version="2.0"><channel><title>SMN</title>{items}</channel></rss>'


def test_lectura_completa_del_feed_descarga_cada_archivo_una_sola_vez(monkeypatch):
    ahora = datetime.now(m.TZ_AR)
    nuevo = f"/xml_generados/CAP_{ahora.strftime('%Y%m%d%H%M%S')}_Tormenta_Zona_alertas_alertas_1.xml"
    viejo = f"/xml_generados/CAP_{(ahora - timedelta(days=10)).strftime('%Y%m%d%H%M%S')}_Zonda_Cordillera_alertas_alertas_1.xml"
    falso = _FeedFalso({nuevo: cap_xml(), viejo: cap_xml(POLI_CORDILLERA)})
    falso.archivos["/rss.xml"] = _rss(falso.base, [nuevo, viejo])
    try:
        monkeypatch.setattr(m, "SMN_URLS_RSS", [falso.base + "/rss.xml"])
        m._CAP_CACHE.clear()
        alertas, completo = m._consultar_alertas_smn()
        assert completo is True and len(alertas) == 1 and alertas[0]["fenomeno"] == "tormentas"
        m._consultar_alertas_smn()
        assert falso.pedidos[nuevo] == 1, "un archivo CAP ya leido no se vuelve a descargar"
        assert viejo not in falso.pedidos, "los archivos de mas de 5 dias no se descargan"
    finally:
        falso.cerrar()


def test_si_el_rss_no_responde_la_fuente_no_es_oficial_y_si_un_archivo_falla_la_lectura_es_incompleta(monkeypatch):
    ahora = datetime.now(m.TZ_AR)
    nuevo = f"/xml_generados/CAP_{ahora.strftime('%Y%m%d%H%M%S')}_Tormenta_Zona_alertas_alertas_2.xml"
    roto = f"/xml_generados/CAP_{ahora.strftime('%Y%m%d%H%M%S')}_Lluvia_Zona_alertas_alertas_3.xml"  # el servidor da 404
    falso = _FeedFalso({nuevo: cap_xml()})
    falso.archivos["/rss.xml"] = _rss(falso.base, [nuevo, roto])
    try:
        monkeypatch.setattr(m, "SMN_URLS_RSS", [falso.base + "/rss.xml"])
        m._CAP_CACHE.clear()
        alertas, completo = m._consultar_alertas_smn()
        assert len(alertas) == 1 and completo is False       # muestra lo que pudo leer, pero no afirma "sin alertas"
        monkeypatch.setattr(m, "SMN_URLS_RSS", [falso.base + "/no-existe.xml"])
        with pytest.raises(Exception):
            m._consultar_alertas_smn()
    finally:
        falso.cerrar()


def test_la_huella_de_la_clave_admin_coincide_con_la_que_calcula_el_usuario():
    import hashlib

    clave = "una-clave-de-prueba-de-64-caracteres-0123456789abcdef0123456789abcdef"
    assert m.huella_clave_admin(clave) == hashlib.sha256(clave.encode()).hexdigest()[:8]
    assert len(m.huella_clave_admin(clave)) == 8 and clave not in m.huella_clave_admin(clave)


# El feed REAL de alertas del SMN en un momento sin alertas: solo metadatos del canal, ningun <item>.
RSS_REAL_VACIO = """<?xml-stylesheet type="text/xsl" href="https://ssl.smn.gob.ar/feeds/CAP/estilo_cap_2026.xsl"?>
<rss xmlns:geo="http://www.w3.org/2003/01/geo/wgs84_pos#" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:atom="http://www.w3.org/2005/Atom" version="2.0">
<channel><title>Ultimos Avisos publicados por el Servicio Meteorologico Nacional (SMN) de Argentina</title>
<link>https://ssl.smn.gob.ar/CAP/AR-12.php/</link><description>Alertas CAP publicadas por el SMN</description>
<dc:publisher>Servicio Meteorologico Nacional (SMN) de Argentina</dc:publisher><language>es</language>
<copyright>Copyright 2025 SMN | Licencia CC BY 4.0.</copyright>
<atom:link href="https://ssl.smn.gob.ar/CAP/AR-12.php" rel="self" type="application/rss+xml"/>
<pubDate>Sat, 05 Dec 2026 21:00:01 GMT</pubDate><lastBuildDate>Sat, 05 Dec 2026 21:00:01 GMT</lastBuildDate></channel></rss>"""


def test_el_feed_real_vacio_se_lee_como_sin_alertas_confirmado_por_el_smn(monkeypatch):
    falso = _FeedFalso({"/rss.xml": RSS_REAL_VACIO})
    try:
        monkeypatch.setattr(m, "SMN_URLS_RSS", [falso.base + "/rss.xml"])
        m._CAP_CACHE.clear()
        assert m._consultar_alertas_smn() == ([], True)
    finally:
        falso.cerrar()


def test_si_un_feed_secundario_falla_se_informa_cual_y_no_se_afirma_sin_alertas(client, monkeypatch):
    falso = _FeedFalso({"/principal.xml": RSS_REAL_VACIO})  # /calor.xml no existe: el servidor responde 404
    try:
        monkeypatch.setattr(m, "SMN_URLS_RSS", [falso.base + "/principal.xml", falso.base + "/calor.xml"])
        m._CAP_CACHE.clear()
        m._SMN_CACHE.update(ts=0.0, ok_ts=0.0, ok=False, completo=False, data=[], error="", problemas=[])
        r = client.get("/api/alerta-smn").json()
        assert r["fuenteOficial"] is False and r["alertas"] == []
        assert r["fuentes"] == {"alertas": True, "temperaturas": False}  # alertas y advertencias OK; temperaturas extremas no
        assert r["detalle"] == ["calor.xml: HTTPError HTTP 404"], r["detalle"]
    finally:
        falso.cerrar()
        m._SMN_CACHE.update(ts=0.0, ok_ts=0.0, ok=False, completo=False, data=[], error="", problemas=[])


def test_la_app_cita_la_fuente_de_las_alertas_cc_by():
    html = (RAIZ / "web" / "index.html").read_text(encoding="utf-8")
    assert "Servicio Meteorologico Nacional (SMN), licencia CC BY 4.0" in html


def test_con_el_smn_lento_los_usuarios_no_quedan_esperando(monkeypatch):
    valor = [20000.0]
    _reloj(monkeypatch, valor)
    m._SMN_CACHE.update(ts=0.0, ok_ts=0.0, ok=False, completo=False, data=[], error="", problemas=[])
    monkeypatch.setattr(m, "_consultar_alertas_smn", lambda: ([{"x": 1}], True))
    assert m.obtener_alertas_smn_cacheadas() == [{"x": 1}]
    m._SMN_HILO.join(2)
    soltar = threading.Event()
    monkeypatch.setattr(m, "_consultar_alertas_smn", lambda: (soltar.wait(5), ([{"x": 2}], True))[1])  # SMN "lento"
    valor[0] += m.SMN_TTL_OK_S + 1
    inicio = time.perf_counter()
    datos = [m.obtener_alertas_smn_cacheadas() for _ in range(30)]  # 30 usuarios mientras el SMN no responde
    assert time.perf_counter() - inicio < 0.5, "los usuarios no pueden quedar esperando al SMN"
    assert all(d == [{"x": 1}] for d in datos)                       # reciben el ultimo dato bueno al instante
    soltar.set()
    m._SMN_HILO.join(3)
    assert m.obtener_alertas_smn_cacheadas() == [{"x": 2}]


def test_un_archivo_cap_lento_se_reintenta_y_si_falla_se_informa_su_nombre(monkeypatch):
    ahora = datetime.now(m.TZ_AR)
    nombre = f"CAP_{ahora.strftime('%Y%m%d%H%M%S')}_Zonda_Cordillera_alertas_alertas_1.xml"
    falso = _FeedFalso({})
    falso.archivos["/rss.xml"] = _rss(falso.base, ["/xml_generados/" + nombre])  # el archivo CAP da 404
    try:
        monkeypatch.setattr(m, "SMN_URLS_RSS", [falso.base + "/rss.xml"])
        m._CAP_CACHE.clear()
        alertas, completo = m._consultar_alertas_smn()
        assert alertas == [] and completo is False
        assert m._SMN_PROBLEMAS == [f"{nombre}: HTTPError HTTP 404"], m._SMN_PROBLEMAS
        assert falso.pedidos["/xml_generados/" + nombre] == 2, "debe reintentar una vez"
    finally:
        falso.cerrar()


def test_el_precalentamiento_lee_el_smn_al_arrancar_sin_bloquear(monkeypatch):
    m._SMN_CACHE.update(ts=0.0, ok_ts=0.0, ok=False, completo=False, data=[], error="", problemas=[])
    monkeypatch.setattr(m, "_consultar_alertas_smn", lambda: ([{"x": 9}], True))
    inicio = time.perf_counter()
    m.precalentar_alertas_smn()
    assert time.perf_counter() - inicio < 0.5
    m._SMN_HILO.join(2)
    assert m.obtener_alertas_smn_cacheadas() == [{"x": 9}]


def test_si_el_feed_principal_anda_y_el_de_calor_se_cuelga_se_sabe_que_solo_falta_el_calor(monkeypatch):
    falso = _FeedFalso({"/principal.xml": RSS_REAL_VACIO})
    try:
        monkeypatch.setattr(m, "SMN_URLS_RSS", [falso.base + "/principal.xml", falso.base + "/calor.xml"])
        m._CAP_CACHE.clear()
        m._FEED_CACHE.clear()
        alertas, completo = m._consultar_alertas_smn()
        assert alertas == [] and completo is False
        assert m._SMN_FUENTES == {"alertas": True, "temperaturas": False}
        assert falso.pedidos["/calor.xml"] == 2, "cada feed se reintenta una vez"
    finally:
        falso.cerrar()


def test_un_archivo_de_alerta_que_falla_invalida_solo_su_producto(monkeypatch):
    ahora = datetime.now(m.TZ_AR)
    nombre = f"/xml_generados/CAP_{ahora.strftime('%Y%m%d%H%M%S')}_Temperatura_Zona_alertas_alertas_1.xml"
    falso = _FeedFalso({"/principal.xml": RSS_REAL_VACIO})                      # sin alertas
    falso.archivos["/calor.xml"] = _rss(falso.base, [nombre])                   # una alerta de calor cuyo archivo da 404
    try:
        monkeypatch.setattr(m, "SMN_URLS_RSS", [falso.base + "/principal.xml", falso.base + "/calor.xml"])
        m._CAP_CACHE.clear()
        m._FEED_CACHE.clear()
        _, completo = m._consultar_alertas_smn()
        assert completo is False and m._SMN_FUENTES == {"alertas": True, "temperaturas": False}
    finally:
        falso.cerrar()


def test_una_falla_pasajera_de_un_feed_usa_lo_ultimo_leido_por_menos_de_30_minutos(monkeypatch):
    valor = [50000.0]
    _reloj(monkeypatch, valor)
    falso = _FeedFalso({"/principal.xml": RSS_REAL_VACIO, "/calor.xml": RSS_REAL_VACIO})
    try:
        monkeypatch.setattr(m, "SMN_URLS_RSS", [falso.base + "/principal.xml", falso.base + "/calor.xml"])
        m._CAP_CACHE.clear()
        m._FEED_CACHE.clear()
        assert m._consultar_alertas_smn() == ([], True)
        del falso.archivos["/calor.xml"]                       # el feed de calor deja de responder un rato
        valor[0] += 10 * 60
        alertas, completo = m._consultar_alertas_smn()
        assert completo is True and "se usan datos de hace 10 min" in m._SMN_PROBLEMAS[0]
        valor[0] += 25 * 60                                    # ...pero pasada la media hora ya no se confia en el dato viejo
        assert m._consultar_alertas_smn()[1] is False
    finally:
        falso.cerrar()


# ---------------- honestidad de los datos que ve la gente ----------------
def test_los_refugios_sin_confirmar_estan_marcados_y_con_nota_de_cautela():
    import json

    sys.path.insert(0, str(RAIZ / "scripts"))
    from refugios_notas import anotar_refugio

    refugios = json.loads((RAIZ / "web" / "refugios.json").read_text(encoding="utf-8"))
    assert len(refugios) >= 1
    for r in refugios:
        assert isinstance(r.get("verificado"), bool), f"{r['id']}: falta el campo 'verificado'"
        assert r.get("nota"), f"{r['id']}: falta la nota de cautela"
        if r["verificado"]:
            assert r.get("verificado_fecha"), f"{r['id']}: un refugio verificado necesita la fecha de verificacion"
    # el generador y el archivo dicen lo mismo (regenerar los datos no pierde las notas)
    for r in refugios:
        if not r["verificado"]:
            base = {k: v for k, v in r.items() if k not in ("verificado", "fuente", "nota")}
            assert anotar_refugio(dict(base))["nota"] == r["nota"], r["id"]


def test_la_app_no_muestra_porcentajes_de_sombra_inventados_ni_falsos():
    archivos = list((RAIZ / "web" / "js").glob("*.js")) + [RAIZ / "web" / "index.html"]
    for f in archivos:
        txt = f.read_text(encoding="utf-8")
        assert "70% de sombra" not in txt, f"{f.name}: frase con un porcentaje de sombra escrito a mano"
        assert not re.search(r"\}%\s*sombra", txt, re.I), f"{f.name}: muestra un porcentaje de sombra como si fuera una medicion"
        assert not re.search(r"Sombra\s*\$\{[^}]*\}%", txt), f"{f.name}: muestra un porcentaje de sombra como si fuera una medicion"
    html = (RAIZ / "web" / "index.html").read_text(encoding="utf-8")
    assert "Acerca de los datos" in html and "OpenStreetMap" in html and "Sentinel-2" in html


def test_un_refugio_no_se_presenta_como_abierto_ahora_si_no_esta_verificado():
    js = (RAIZ / "web" / "js" / "11-lugares-y-busqueda.js").read_text(encoding="utf-8")
    assert "Abierto ahora" in js and "lugar.verificado === true" in js
    assert not re.search(r'tag-item">Abierto ahora</span>\s*`;\s*colabBox', js), "el 'Abierto ahora' escrito a mano volvio"
