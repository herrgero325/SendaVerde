import json
import math
import os
import statistics
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Optional

BASE_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = BASE_DIR.parent

CANDIDATE_GRAFO_PATHS = [
    PROJECT_ROOT / "web" / "grafo_america.json",
    BASE_DIR / "web" / "grafo_america.json",
    BASE_DIR / "grafo_america.json",
]


def resolver_grafo_path() -> Path:
    for candidate in CANDIDATE_GRAFO_PATHS:
        if candidate.exists():
            return candidate
    return CANDIDATE_GRAFO_PATHS[0]


GRAFO_PATH = resolver_grafo_path()

OPEN_METEO_URL = "https://api.open-meteo.com/v1/elevation"
BATCH_SIZE = 100
MAX_REINTENTOS = 4
MAX_FRACCION_FALTANTES = 0.05
RADIO_VECINDAD_M = 350.0
MIN_VECINAS_VALIDAS = 5
COTA_MIN_PLAUSIBLE_M = 70.0
COTA_MAX_PLAUSIBLE_M = 160.0
MAD_TO_SIGMA = 1.4826


def distancia_metros(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r_tierra = 6_371_000.0
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * (math.sin(dl / 2.0) ** 2)
    return 2.0 * r_tierra * math.asin(min(1.0, math.sqrt(a)))


def _tiempo_espera_retry(exc: Exception, intento: int) -> float:
    if isinstance(exc, urllib.error.HTTPError) and exc.headers:
        retry_after = exc.headers.get("Retry-After", "").strip()
        if retry_after.isdigit():
            return min(60.0, float(retry_after))
    return min(30.0, 2.0 ** intento)


def consultar_cotas_open_meteo(puntos: list[tuple[float, float]]) -> list[Optional[float]]:
    """Consulta Open-Meteo respetando Retry-After y capturando errores de red/lectura."""
    cotas: list[Optional[float]] = [None] * len(puntos)
    for inicio in range(0, len(puntos), BATCH_SIZE):
        lote = puntos[inicio : inicio + BATCH_SIZE]
        lats = ",".join(f"{lat:.6f}" for lat, _ in lote)
        lons = ",".join(f"{lon:.6f}" for _, lon in lote)
        url = f"{OPEN_METEO_URL}?latitude={lats}&longitude={lons}"

        for intento in range(1, MAX_REINTENTOS + 1):
            try:
                req = urllib.request.Request(url, headers={"User-Agent": "SendaVerdeDEM/2.2"})
                with urllib.request.urlopen(req, timeout=18) as resp:
                    raw = resp.read().decode("utf-8")
                    data = json.loads(raw)
                elevaciones = data.get("elevation")
                if isinstance(elevaciones, list) and len(elevaciones) == len(lote):
                    for idx, val in enumerate(elevaciones):
                        if isinstance(val, (int, float)) and not math.isnan(val) and not math.isinf(val):
                            z = float(val)
                            if COTA_MIN_PLAUSIBLE_M <= z <= COTA_MAX_PLAUSIBLE_M:
                                cotas[inicio + idx] = round(z, 2)
                    break
            except (urllib.error.URLError, OSError, TimeoutError, ValueError, KeyError) as exc:
                if intento == MAX_REINTENTOS:
                    print(f"[warn] Lote {inicio}-{inicio + len(lote)} sin respuesta tras {MAX_REINTENTOS} intentos: {exc}")
                else:
                    espera = _tiempo_espera_retry(exc, intento)
                    print(f"[retry] Lote {inicio}-{inicio + len(lote)} intento {intento}/{MAX_REINTENTOS}, esperando {espera:.1f}s...")
                    time.sleep(espera)
        time.sleep(0.25)
    return cotas


def ajustar_plano_tendencia(muestras: list[tuple[float, float, float]]) -> tuple[float, float, float]:
    """Ajusta z_plano(lat, lon) = a + b*dlat + c*dlon por mínimos cuadrados para quitar pendiente regional."""
    if len(muestras) < 4:
        media = sum(z for _, _, z in muestras) / max(1, len(muestras))
        return media, 0.0, 0.0

    lat0 = sum(lat for lat, _, _ in muestras) / len(muestras)
    lon0 = sum(lon for _, lon, _ in muestras) / len(muestras)

    s00 = float(len(muestras))
    s01 = s02 = s11 = s12 = s22 = 0.0
    b0 = b1 = b2 = 0.0
    for lat, lon, z in muestras:
        x = lat - lat0
        y = lon - lon0
        s01 += x
        s02 += y
        s11 += x * x
        s12 += x * y
        s22 += y * y
        b0 += z
        b1 += x * z
        b2 += y * z

    a_mat = [
        [s00, s01, s02],
        [s01, s11, s12],
        [s02, s12, s22],
    ]
    rhs = [b0, b1, b2]

    for col in range(3):
        pivote = max(range(col, 3), key=lambda r: abs(a_mat[r][col]))
        if abs(a_mat[pivote][col]) < 1e-12:
            media = b0 / max(1.0, s00)
            return media, 0.0, 0.0
        a_mat[col], a_mat[pivote] = a_mat[pivote], a_mat[col]
        rhs[col], rhs[pivote] = rhs[pivote], rhs[col]
        div = a_mat[col][col]
        for j in range(col, 3):
            a_mat[col][j] /= div
        rhs[col] /= div
        for r in range(3):
            if r != col and a_mat[r][col] != 0.0:
                factor = a_mat[r][col]
                for j in range(col, 3):
                    a_mat[r][j] -= factor * a_mat[col][j]
                rhs[r] -= factor * rhs[col]

    return rhs[0], rhs[1], rhs[2]


def estimar_sigma_robusto(valores: list[float]) -> float:
    """Estima dispersión robusta vía MAD * 1.4826 con piso mínimo para evitar umbrales degenerados."""
    if len(valores) < 5:
        return 0.75
    mediana = statistics.median(valores)
    desviaciones = [abs(v - mediana) for v in valores]
    mad = statistics.median(desviaciones)
    sigma = mad * MAD_TO_SIGMA
    return max(0.45, sigma)


def extraer_nodos(nodos_raw) -> list[tuple[str, float, float]]:
    """Soporta tanto nodos en formato dict {id: [lat, lon]} como lista de objetos."""
    extraidos: list[tuple[str, float, float]] = []
    if isinstance(nodos_raw, dict):
        for nid, coords in nodos_raw.items():
            if isinstance(coords, (list, tuple)) and len(coords) >= 2:
                lat, lon = coords[0], coords[1]
                if isinstance(lat, (int, float)) and isinstance(lon, (int, float)):
                    extraidos.append((str(nid), float(lat), float(lon)))
    elif isinstance(nodos_raw, list):
        for n in nodos_raw:
            if not isinstance(n, dict):
                continue
            nid = str(n.get("id", ""))
            lat = n.get("lat")
            lon = n.get("lon")
            if nid and isinstance(lat, (int, float)) and isinstance(lon, (int, float)):
                extraidos.append((nid, float(lat), float(lon)))
    return extraidos


def calcular_anegamientos() -> None:
    grafo_path = resolver_grafo_path()
    if not grafo_path.exists():
        rutas_probadas = "\n  - ".join(str(p) for p in CANDIDATE_GRAFO_PATHS)
        raise FileNotFoundError(
            f"No se encontró grafo_america.json. Rutas verificadas:\n  - {rutas_probadas}"
        )

    print(f"[dem] Usando grafo: {grafo_path}")
    with open(grafo_path, "r", encoding="utf-8") as f:
        grafo = json.load(f)

    nodos_raw = grafo.get("nodos", {})
    aristas = grafo.get("aristas", [])
    nodos_extraidos = extraer_nodos(nodos_raw)

    ids_nodos = [nid for nid, _, _ in nodos_extraidos]
    coords_nodos = [(lat, lon) for _, lat, lon in nodos_extraidos]

    cotas_raw = consultar_cotas_open_meteo(coords_nodos)
    faltantes = sum(1 for z in cotas_raw if z is None)
    unicos = sorted({z for z in cotas_raw if z is not None})
    print(f"[dem] Nodos: {len(cotas_raw)} | Faltantes: {faltantes} | Cotas únicas: {len(unicos)}")

    if coords_nodos and (faltantes / len(coords_nodos)) > MAX_FRACCION_FALTANTES:
        raise RuntimeError(
            f"Abortado: faltan {faltantes}/{len(coords_nodos)} cotas (supera el {MAX_FRACCION_FALTANTES * 100:.0f}%)."
        )

    cota_por_nodo: dict[str, Optional[float]] = {}
    lat_por_nodo: dict[str, float] = {}
    lon_por_nodo: dict[str, float] = {}
    muestras_plano: list[tuple[float, float, float]] = []

    for nid, (lat, lon), z in zip(ids_nodos, coords_nodos, cotas_raw):
        cota_por_nodo[nid] = z
        lat_por_nodo[nid] = lat
        lon_por_nodo[nid] = lon
        if z is not None:
            muestras_plano.append((lat, lon, z))

    lat0 = sum(lat for lat, _, _ in muestras_plano) / max(1, len(muestras_plano))
    lon0 = sum(lon for _, lon, _ in muestras_plano) / max(1, len(muestras_plano))
    c0, bx, by = ajustar_plano_tendencia(muestras_plano)

    residuo_por_nodo: dict[str, Optional[float]] = {}
    for nid, z in cota_por_nodo.items():
        if z is None:
            residuo_por_nodo[nid] = None
        else:
            esperado_plano = c0 + bx * (lat_por_nodo[nid] - lat0) + by * (lon_por_nodo[nid] - lon0)
            residuo_por_nodo[nid] = round(z - esperado_plano, 3)

    if isinstance(nodos_raw, dict):
        grafo["cotas_nodos"] = {
            nid: {"cota_m": cota_por_nodo.get(nid), "residuo_m": residuo_por_nodo.get(nid)}
            for nid in ids_nodos
        }
    elif isinstance(nodos_raw, list):
        for n in nodos_raw:
            if isinstance(n, dict):
                nid = str(n.get("id", ""))
                if nid in cota_por_nodo:
                    n["cota_m"] = cota_por_nodo[nid]
                    n["residuo_m"] = residuo_por_nodo[nid]

    grupos_no_dirigidos: dict[frozenset[str], list[dict]] = {}
    representantes: list[tuple[frozenset[str], str, str, dict]] = []
    for a in aristas:
        u = str(a.get("u", ""))
        v = str(a.get("v", ""))
        if not u or not v:
            continue
        clave = frozenset((u, v))
        if clave not in grupos_no_dirigidos:
            grupos_no_dirigidos[clave] = [a]
            representantes.append((clave, u, v, a))
        else:
            grupos_no_dirigidos[clave].append(a)

    tramos_info: list[dict] = []
    for clave, u, v, rep in representantes:
        ru = residuo_por_nodo.get(u)
        rv = residuo_por_nodo.get(v)
        if ru is None and rv is None:
            cota_tramo = None
        elif ru is not None and rv is not None:
            cota_tramo = (ru + rv) / 2.0
        else:
            cota_tramo = ru if ru is not None else rv

        zu = cota_por_nodo.get(u)
        zv = cota_por_nodo.get(v)
        if zu is not None and zv is not None:
            elev_abs = round((zu + zv) / 2.0, 2)
        else:
            elev_abs = zu if zu is not None else zv

        coords_a = rep.get("c") or []
        if coords_a:
            lat_a = sum(pt[0] for pt in coords_a) / len(coords_a)
            lon_a = sum(pt[1] for pt in coords_a) / len(coords_a)
        else:
            lat_a = (lat_por_nodo.get(u, lat0) + lat_por_nodo.get(v, lat0)) / 2.0
            lon_a = (lon_por_nodo.get(u, lon0) + lon_por_nodo.get(v, lon0)) / 2.0

        tramos_info.append(
            {
                "clave": clave,
                "cota": cota_tramo,
                "elev_abs": elev_abs,
                "lat": lat_a,
                "lon": lon_a,
            }
        )

    depresiones_crudas: dict[frozenset[str], Optional[float]] = {}
    elev_por_clave: dict[frozenset[str], Optional[float]] = {}
    muestras_depresion: list[float] = []

    for idx_i, info_i in enumerate(tramos_info):
        elev_por_clave[info_i["clave"]] = info_i["elev_abs"]
        cota_i = info_i["cota"]
        if cota_i is None:
            depresiones_crudas[info_i["clave"]] = None
            continue

        vecinas: list[float] = []
        for idx_j, info_j in enumerate(tramos_info):
            if idx_i == idx_j or info_j["cota"] is None:
                continue
            if distancia_metros(info_i["lat"], info_i["lon"], info_j["lat"], info_j["lon"]) <= RADIO_VECINDAD_M:
                vecinas.append(info_j["cota"])

        if len(vecinas) < MIN_VECINAS_VALIDAS:
            depresiones_crudas[info_i["clave"]] = None
            continue

        depresion = (sum(vecinas) / len(vecinas)) - cota_i
        depresiones_crudas[info_i["clave"]] = depresion
        muestras_depresion.append(depresion)

    sigma_robusto = estimar_sigma_robusto(muestras_depresion)
    umbral_mod = 2.0 * sigma_robusto
    umbral_alto = 3.0 * sigma_robusto
    print(f"[dem] sigma_robusto={sigma_robusto:.3f} m | mod={umbral_mod:.3f} m | alto={umbral_alto:.3f} m")

    for clave, dep in depresiones_crudas.items():
        if dep is None:
            riesgo_val = None
            nivel_val = "sin_dato"
        elif dep >= umbral_alto:
            riesgo_val = round(min(1.0, dep / (4.0 * sigma_robusto)), 2)
            nivel_val = "zona_baja_orientativa"
        elif dep >= umbral_mod:
            riesgo_val = round(min(0.65, dep / (4.0 * sigma_robusto)), 2)
            nivel_val = "zona_baja_moderada"
        else:
            riesgo_val = 0.0
            nivel_val = "normal"

        elev_abs = elev_por_clave.get(clave)
        for arista_dirigida in grupos_no_dirigidos[clave]:
            arista_dirigida["riesgo_dem"] = riesgo_val
            arista_dirigida["nivel_dem"] = nivel_val
            arista_dirigida["riesgo_agua"] = riesgo_val if riesgo_val is not None else 0.0
            if elev_abs is not None:
                arista_dirigida["elev_m"] = elev_abs

    grafo["fuente_dem"] = "open_meteo_copernicus_residuo_planar_mad"
    grafo["nota_metodologica"] = (
        "Señal orientativa débil de zona baja relativa en llanura; calibrada con dispersión robusta (MAD) y "
        "subordinada a reportes vecinales y red pluvial local."
    )

    tmp_path = grafo_path.with_suffix(".json.tmp")
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump(grafo, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp_path, grafo_path)
    print(f"Grafo actualizado de forma atómica: {len(ids_nodos)} nodos, {len(aristas)} aristas.")


if __name__ == "__main__":
    calcular_anegamientos()