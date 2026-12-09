import os
import json
import osmnx as ox

CENTRO_AMERICA = (-35.4889, -62.9764)
RADIO_METROS = 3800

print("1. Descargando edificios públicos, salud, escuelas, YPF y comercios de América...")
tags = {
    "shop": True,
    "amenity": [
        "pharmacy", "cafe", "restaurant", "bar", "fuel", "bank",
        "school", "hospital", "clinic", "doctors", "townhall",
        "police", "place_of_worship", "community_centre", "arts_centre",
        "library", "bus_station"
    ],
    "tourism": ["hotel", "hostel", "museum"],
    "leisure": ["park", "sports_centre", "stadium"],
    "landuse": ["forest"]
}

pois = ox.features_from_point(CENTRO_AMERICA, tags=tags, dist=RADIO_METROS)

refugios = []
comercios = []
vistos_ref = set()
vistos_com = set()

for _, row in pois.iterrows():
    nombre = row.get("name")
    if not isinstance(nombre, str) or not nombre.strip():
        continue
    nombre_limpio = nombre.strip()
    clave = nombre_limpio.lower()

    geom = row.geometry.centroid if row.geometry.geom_type != "Point" else row.geometry
    lat, lon = round(geom.y, 6), round(geom.x, 6)

    amenity = str(row.get("amenity", ""))
    leisure = str(row.get("leisure", ""))
    landuse = str(row.get("landuse", ""))

    es_refugio = False
    categoria = ""
    aire = True
    agua = True
    horario = [[8, 20]]

    # 1. Hospital Público e Instituciones de Salud
    if amenity in ["hospital", "clinic", "doctors"] or "hospital" in clave or "caps" in clave or "salita" in clave:
        es_refugio = True
        categoria = "Salud Pública"
        horario = [[0, 24]]

    # 2. Edificios Públicos (Municipalidad, Anexo, Comisaría, Iglesia)
    elif amenity in ["townhall", "police", "place_of_worship"] or any(
        k in clave for k in ["municipalidad", "anexo", "comisaria", "comisaría", "parroquia", "iglesia", "registro"]
    ):
        es_refugio = True
        categoria = "Edificio Público / Iglesia"
        horario = [[0, 24]] if ("comisaria" in clave or "comisaría" in clave or amenity == "police") else [[7, 21]]

    # 3. Escuelas Públicas
    elif amenity == "school" or any(k in clave for k in ["escuela", "instituto", "colegio", "jardin", "jardín", "cef"]):
        es_refugio = True
        categoria = "Escuela / Institución Educativa"
        horario = [[7, 22]]

    # 4. Centros Culturales y Bibliotecas
    elif amenity in ["community_centre", "arts_centre", "library"] or "cultura" in clave or "cine" in clave or "biblioteca" in clave:
        es_refugio = True
        categoria = "Centro Cultural"
        horario = [[8, 22]]

    # 5. Estaciones de servicio YPF
    elif amenity == "fuel" and "ypf" in clave:
        es_refugio = True
        categoria = "Estación YPF (24 hs)"
        horario = [[0, 24]]

    # 6. Plazas, Parques y Vivero
    elif (leisure == "park" or landuse == "forest") and any(
        k in clave for k in ["plaza colón", "plaza colon", "parque municipal", "vivero"]
    ):
        es_refugio = True
        categoria = "Espacio Verde Arbolado"
        aire = False
        horario = [[0, 24]] if "plaza" in clave else [[7, 22]]

    if es_refugio:
        if clave in vistos_ref:
            continue
        vistos_ref.add(clave)
        refugios.append({
            "id": f"ref-{len(refugios)+1}",
            "nombre": nombre_limpio,
            "categoria": categoria,
            "direccion": "América, Rivadavia",
            "lat": lat,
            "lon": lon,
            "aire": aire,
            "agua": agua,
            "horario": horario
        })
    else:
        if clave in vistos_com:
            continue
        vistos_com.add(clave)
        tipo = "comercio"
        if amenity in ["pharmacy"]:
            tipo = "salud"
        elif amenity in ["cafe", "restaurant", "bar"]:
            tipo = "gastro"
        elif leisure in ["sports_centre", "stadium"]:
            tipo = "club"
        comercios.append({
            "id": f"com-{len(comercios)+1}",
            "n": nombre_limpio,
            "t": tipo,
            "lat": lat,
            "lon": lon
        })

# Garantizar puntos clave si en OSM figuraban sin etiqueta o con nombre abreviado
obligatorios = [
    ("Municipalidad de Rivadavia", "Edificio Público", -35.48955, -62.97675, True, True, [[7, 14]]),
    ("Anexo Municipal Rivadavia", "Edificio Público", -35.48825, -62.97615, True, True, [[7, 14]]),
    ("Comisaría de Rivadavia", "Edificio Público", -35.48985, -62.97565, True, True, [[0, 24]]),
    ("Parroquia San Bernardo", "Iglesia", -35.48865, -62.97535, False, True, [[8, 21]]),
    ("Centro Cultural América", "Centro Cultural", -35.48765, -62.97515, True, True, [[8, 22]]),
]
for nom, cat, la, lo, ai, ag, hor in obligatorios:
    if not any(nom.lower()[:12] in r["nombre"].lower() for r in refugios):
        refugios.append({
            "id": f"ref-{len(refugios)+1}",
            "nombre": nom,
            "categoria": cat,
            "direccion": "América, Rivadavia",
            "lat": la,
            "lon": lo,
            "aire": ai,
            "agua": ag,
            "horario": hor
        })

from refugios_notas import anotar_refugio  # marca los refugios como no verificados y agrega notas de cautela

for _r in refugios:
    anotar_refugio(_r)

os.makedirs("web", exist_ok=True)
with open("web/refugios.json", "w", encoding="utf-8") as f:
    json.dump(refugios, f, separators=(",", ":"), ensure_ascii=False)

with open("web/comercios.json", "w", encoding="utf-8") as f:
    json.dump(comercios, f, separators=(",", ":"), ensure_ascii=False)

print(f"¡Listo! Refugios públicos exactos: {len(refugios)} | Comercios interactivos: {len(comercios)}")