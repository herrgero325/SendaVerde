import json
import math
import time
import urllib.error
import urllib.request
from pathlib import Path

RUTA_GRAFO = Path(__file__).resolve().parent.parent / "web" / "grafo_america.json"
BATCH_SIZE = 85  # Límite seguro por consulta


def distancia_haversine(c1, c2):
    r = 6371000.0
    lat1, lon1 = math.radians(c1[0]), math.radians(c1[1])
    lat2, lon2 = math.radians(c2[0]), math.radians(c2[1])
    dlat = lat2 - lat1
    dlon = lon2 - lon1
    a = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def consultar_open_meteo(coords_list):
    lats = ",".join(f"{c[0]:.6f}" for c in coords_list)
    lons = ",".join(f"{c[1]:.6f}" for c in coords_list)
    url = f"https://api.open-meteo.com/v1/elevation?latitude={lats}&longitude={lons}"
    req = urllib.request.Request(url, headers={"User-Agent": "SendaVerde-America-DEM/1.1"})
    with urllib.request.urlopen(req, timeout=25) as resp:
        data = json.loads(resp.read().decode("utf-8"))
        elevs = data.get("elevation", [])
        if len(elevs) == len(coords_list):
            return [float(e) for e in elevs]
    raise RuntimeError("Respuesta incompleta de Open-Meteo")


def consultar_open_elevation(coords_list):
    payload = json.dumps({
        "locations": [{"latitude": round(c[0], 6), "longitude": round(c[1], 6)} for c in coords_list]
    }).encode("utf-8")
    req = urllib.request.Request(
        "https://api.open-elevation.com/api/v1/lookup",
        data=payload,
        headers={
            "Content-Type": "application/json",
            "User-Agent": "SendaVerde-America-DEM/1.1"
        },
        method="POST"
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        data = json.loads(resp.read().decode("utf-8"))
        resultados = data.get("results", [])
        if len(resultados) == len(coords_list):
            return [float(r["elevation"]) for r in resultados]
    raise RuntimeError("Respuesta incompleta de Open-Elevation")


def obtener_elevaciones_con_reintento(coords_list):
    for intento in range(1, 5):
        try:
            return consultar_open_meteo(coords_list)
        except urllib.error.HTTPError as e:
            if e.code == 429:
                espera = 4.0 * intento
                print(f"  Límite 429 en Open-Meteo (intento {intento}/4). Esperando {espera:.0f}s...")
                time.sleep(espera)
            else:
                print(f"  Error HTTP {e.code} en Open-Meteo. Probando respaldo...")
                break
        except Exception as exc:
            print(f"  Fallo temporal Open-Meteo ({exc}). Reintentando...")
            time.sleep(2.5 * intento)

    # Respaldo secundario si Open-Meteo sigue limitando
    return consultar_open_elevation(coords_list)


def main():
    if not RUTA_GRAFO.exists():
        raise FileNotFoundError(f"No se encontró el grafo en {RUTA_GRAFO}")

    with open(RUTA_GRAFO, "r", encoding="utf-8") as f:
        grafo = json.load(f)

    nodos = grafo["nodos"]
    aristas = grafo["aristas"]
    ids_nodos = list(nodos.keys())
    print(f"Cargados {len(ids_nodos)} nodos y {len(aristas)} aristas desde {RUTA_GRAFO.name}.")

    elevaciones = {}
    fallos_totales = 0

    for i in range(0, len(ids_nodos), BATCH_SIZE):
        bloque_ids = ids_nodos[i : i + BATCH_SIZE]
        bloque_coords = [nodos[nid] for nid in bloque_ids]
        try:
            elevs = obtener_elevaciones_con_reintento(bloque_coords)
            for nid, el in zip(bloque_ids, elevs):
                elevaciones[nid] = el
        except Exception as exc:
            fallos_totales += len(bloque_ids)
            print(f"  Aviso crítico en lote {i}: {exc}. Interpolando cota media local.")
            cota_media = (
                sum(elevaciones.values()) / len(elevaciones) if elevaciones else 104.0
            )
            for nid in bloque_ids:
                elevaciones[nid] = round(cota_media, 2)

        print(f"Procesados {min(i + BATCH_SIZE, len(ids_nodos))}/{len(ids_nodos)} nodos...")
        time.sleep(1.5)

    # Calcular cota media por arista
    for a in aristas:
        eu = elevaciones.get(a["u"], 104.0)
        ev = elevaciones.get(a["v"], 104.0)
        a["elev_m"] = round((eu + ev) / 2.0, 2)

    # Calcular depresión topográfica local (radio de 350 m) para detectar bajos inundables
    centros_aristas = []
    for a in aristas:
        pts = a["c"]
        centros_aristas.append(pts[len(pts) // 2])

    cuadras_criticas = 0
    for idx, a in enumerate(aristas):
        c_actual = centros_aristas[idx]
        e_actual = a["elev_m"]

        vecinas_elev = []
        for j, c_otra in enumerate(centros_aristas):
            if idx == j:
                continue
            if distancia_haversine(c_actual, c_otra) <= 350.0:
                vecinas_elev.append(aristas[j]["elev_m"])

        if not vecinas_elev:
            a["riesgo_agua"] = 0.0
            continue

        promedio_entorno = sum(vecinas_elev) / len(vecinas_elev)
        depresion = promedio_entorno - e_actual

        if depresion <= 0.15:
            riesgo = 0.0
        else:
            riesgo = min(1.0, round(depresion / 1.4, 2))

        a["riesgo_agua"] = riesgo
        if riesgo >= 0.65:
            cuadras_criticas += 1

    with open(RUTA_GRAFO, "w", encoding="utf-8") as f:
        json.dump(grafo, f, ensure_ascii=False, separators=(",", ":"))

    print(f"Listo. Se actualizaron las {len(aristas)} aristas en {RUTA_GRAFO}.")
    print(f"Nodos sin datos reales: {fallos_totales} / {len(ids_nodos)}.")
    print(f"Esquinas/cuadras detectadas con riesgo topográfico alto (>= 0.65): {cuadras_criticas}.")


if __name__ == "__main__":
    main()