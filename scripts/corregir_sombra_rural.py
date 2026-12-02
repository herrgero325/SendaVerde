import json
import math
from pathlib import Path

CENTRO_LAT = -35.4878
CENTRO_LON = -62.9765
RADIO_URBANO_M = 1350.0


def haversine_m(lat1, lon1, lat2, lon2):
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def procesar_archivo(ruta_grafo: Path):
    with ruta_grafo.open("r", encoding="utf-8") as f:
        data = json.load(f)

    nodos = {}
    for nid, nd in data.get("nodos", {}).items():
        if isinstance(nd, dict):
            nodos[str(nid)] = (float(nd["lat"]), float(nd["lon"]))
        elif isinstance(nd, (list, tuple)) and len(nd) >= 2:
            nodos[str(nid)] = (float(nd[0]), float(nd[1]))

    aristas = data.get("aristas", [])
    modificadas = 0

    for edge in aristas:
        # Limpiar clave residual del intento anterior
        edge.pop("indice_sombra", None)

        nombre = str(edge.get("n") or "").strip()
        coords = edge.get("c") or []

        if coords and isinstance(coords[0], (list, tuple)):
            lat_m = sum(float(c[0]) for c in coords) / len(coords)
            lon_m = sum(float(c[1]) for c in coords) / len(coords)
        else:
            u = str(edge.get("u") or "")
            v = str(edge.get("v") or "")
            if u in nodos and v in nodos:
                lat_m = (nodos[u][0] + nodos[v][0]) / 2.0
                lon_m = (nodos[u][1] + nodos[v][1]) / 2.0
            else:
                continue

        dist_centro = haversine_m(CENTRO_LAT, CENTRO_LON, lat_m, lon_m)

        es_rural = (
            dist_centro > RADIO_URBANO_M
            or (not nombre and dist_centro > 900.0)
            or "rural" in nombre.lower()
            or "camino" in nombre.lower()
        )

        if es_rural:
            sombra_actual = float(edge.get("s", 0.0))
            if sombra_actual > 0.15:
                edge["s"] = 0.05
                edge["k"] = 0.95
                modificadas += 1

    with ruta_grafo.open("w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False)

    print(f"OK -> {ruta_grafo}: {modificadas} tramos rurales actualizados (s=0.05, k=0.95).")


def main():
    encontrados = [
        p for p in Path(".").rglob("grafo_america.json")
        if ".venv" not in p.parts and ".git" not in p.parts
    ]
    for ruta in encontrados:
        procesar_archivo(ruta)


if __name__ == "__main__":
    main()