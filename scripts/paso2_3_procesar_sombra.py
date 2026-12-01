import os
import json
import math
import numpy as np
import geopandas as gpd
import rasterio
from rasterio.windows import from_bounds
from rasterio.warp import transform_bounds, reproject, Resampling
import pystac_client
import planetary_computer

CARPETA_DATA = "data"
ruta_gpkg = os.path.join(CARPETA_DATA, "red_america.gpkg")

print("1. Cargando red vial y áreas verdes de América...")
nodos = gpd.read_file(ruta_gpkg, layer="nodos")
aristas = gpd.read_file(ruta_gpkg, layer="aristas")
verdes = gpd.read_file(ruta_gpkg, layer="verdes")

minx, miny, maxx, maxy = aristas.total_bounds
bbox_wgs84 = [minx - 0.005, miny - 0.005, maxx + 0.005, maxy + 0.005]

print("2. Buscando escena Sentinel-2 de verano sin nubes...")
catalog = pystac_client.Client.open(
    "https://planetarycomputer.microsoft.com/api/stac/v1",
    modifier=planetary_computer.sign_inplace,
)

search = catalog.search(
    collections=["sentinel-2-l2a"],
    bbox=bbox_wgs84,
    datetime="2025-11-01/2026-03-31",
    query={"eo:cloud_cover": {"lt": 10}},
)
items = list(search.items())
mejor_escena = sorted(items, key=lambda x: x.properties["eo:cloud_cover"])[0]
print(f"   -> Escena: {mejor_escena.id}")

with rasterio.open(mejor_escena.assets["B04"].href) as src_red:
    crs_raster = src_red.crs
    bounds_raster = transform_bounds("EPSG:4326", crs_raster, *bbox_wgs84)
    ventana = from_bounds(*bounds_raster, transform=src_red.transform)
    transform_recorte = src_red.window_transform(ventana)
    red = src_red.read(1, window=ventana).astype("float32")
    shape_10m = red.shape

with rasterio.open(mejor_escena.assets["B08"].href) as src_nir:
    nir = src_nir.read(1, window=ventana).astype("float32")

# Banda B11 (SWIR 20m) remuestreada a la grilla de 10m para calcular NDBI (cemento/edificado)
swir_10m = np.zeros(shape_10m, dtype="float32")
with rasterio.open(mejor_escena.assets["B11"].href) as src_swir:
    reproject(
        source=rasterio.band(src_swir, 1),
        destination=swir_10m,
        src_transform=src_swir.transform,
        src_crs=src_swir.crs,
        dst_transform=transform_recorte,
        dst_crs=crs_raster,
        resampling=Resampling.bilinear,
    )

# NDVI = Vegetación / Arboleda
ndvi = np.where((nir + red) == 0, 0, (nir - red) / (nir + red))
# NDBI = Suelo edificado / Asfalto / Chapa / Baldosas
ndbi = np.where((swir_10m + nir) == 0, 0, (swir_10m - nir) / (swir_10m + nir))

print("3. Calculando densidad arbórea, calor de cemento y orientación cardinal por cuadra...")
aristas_m = aristas.to_crs(crs_raster)
verdes_m = verdes.to_crs(crs_raster)

# Anillo de vereda (6m a 24m) para árboles y banda central (0m a 14m) para asfalto/edificación
anillos_vereda = aristas_m.geometry.buffer(24).difference(aristas_m.geometry.buffer(6))
banda_central = aristas_m.geometry.buffer(14)

union_verdes = verdes_m.geometry.buffer(15).union_all()
en_zona_verde = aristas_m.geometry.intersects(union_verdes)

ndvi_vals = []
ndbi_vals = []
filas, cols = ndvi.shape

for geom_v, geom_c in zip(anillos_vereda, banda_central):
    # Extraer NDVI en veredas
    if geom_v.is_empty:
        ndvi_vals.append(0.3)
    else:
        b_minx, b_miny, b_maxx, b_maxy = geom_v.bounds
        r0, c0 = rasterio.transform.rowcol(transform_recorte, b_minx, b_maxy)
        r1, c1 = rasterio.transform.rowcol(transform_recorte, b_maxx, b_miny)
        rec = ndvi[max(0, min(r0, r1)):min(filas, max(r0, r1) + 1), max(0, min(c0, c1)):min(cols, max(c0, c1) + 1)]
        rec_val = rec[rec > 0.05]  # Excluir agua de laguna
        ndvi_vals.append(float(np.percentile(rec_val, 90)) if rec_val.size > 0 else 0.25)

    # Extraer NDBI (cemento/chapa/baldosa) en eje de cuadra
    b_minx, b_miny, b_maxx, b_maxy = geom_c.bounds
    r0, c0 = rasterio.transform.rowcol(transform_recorte, b_minx, b_maxy)
    r1, c1 = rasterio.transform.rowcol(transform_recorte, b_maxx, b_miny)
    rec_b = ndbi[max(0, min(r0, r1)):min(filas, max(r0, r1) + 1), max(0, min(c0, c1)):min(cols, max(c0, c1) + 1)]
    ndbi_vals.append(float(np.percentile(rec_b, 75)) if rec_b.size > 0 else 0.0)

aristas["ndvi_raw"] = ndvi_vals
aristas["ndbi_raw"] = ndbi_vals

# Normalizar Arboleda (0.0 a 1.0)
p_min, p_max = np.percentile(aristas["ndvi_raw"], 10), np.percentile(aristas["ndvi_raw"], 88)
sombra_base = np.clip((aristas["ndvi_raw"] - p_min) / (p_max - p_min), 0.0, 1.0)
sombra_base = np.where(en_zona_verde, np.maximum(sombra_base, 0.85), sombra_base)

# Normalizar Calor de Cemento/Edificado (0.0 = tierra/pasto fresco, 1.0 = mucho asfalto/chapa/baldosa)
b_min, b_max = np.percentile(aristas["ndbi_raw"], 10), np.percentile(aristas["ndbi_raw"], 90)
calor_cemento = np.clip((aristas["ndbi_raw"] - b_min) / (b_max - b_min), 0.0, 1.0)
calor_cemento = np.where(en_zona_verde, np.minimum(calor_cemento, 0.15), calor_cemento)

aristas["sombra"] = np.round(sombra_base, 2)
aristas["cemento"] = np.round(calor_cemento, 2)

def calcular_azimut(geom):
    coords = list(geom.coords)
    x1, y1 = coords[0]
    x2, y2 = coords[-1]
    ang = math.degrees(math.atan2(x2 - x1, y2 - y1)) % 180  # Eje bidireccional 0..180°
    return round(ang, 1)

aristas["azimut"] = aristas.geometry.apply(calcular_azimut)

print("4. Exportando web/grafo_america.json...")
os.makedirs("web", exist_ok=True)

nodos_dict = {
    str(row["osmid"]): [round(row.geometry.y, 6), round(row.geometry.x, 6)]
    for _, row in nodos.iterrows()
}

aristas_list = []
for idx, row in aristas.iterrows():
    coords = [[round(y, 6), round(x, 6)] for x, y in row.geometry.coords]
    nombre = row["name"] if isinstance(row["name"], str) else "Sendero / Calle"
    aristas_list.append({
        "id": f"e_{idx}",
        "u": str(row["u"]),
        "v": str(row["v"]),
        "n": nombre,
        "d": round(float(row["length"]), 1),
        "s": float(row["sombra"]),    # Densidad arbórea base (0 a 1)
        "k": float(row["cemento"]),   # Carga térmica cemento/chapa (0 a 1)
        "az": float(row["azimut"]),   # Orientación cardinal de la calle (0=N-S, 90=E-O)
        "c": coords
    })

grafo_web = {
    "ciudad": "América, Rivadavia",
    "centro": [-35.4889, -62.9764],
    "nodos": nodos_dict,
    "aristas": aristas_list
}

ruta_json = os.path.join("web", "grafo_america.json")
with open(ruta_json, "w", encoding="utf-8") as f:
    json.dump(grafo_web, f, separators=(",", ":"), ensure_ascii=False)

print(f"\n--- ¡ÉXITO! MODELO TÉRMICO + SOLAR EXPORTADO ---")
print(f"Archivo: {ruta_json} ({os.path.getsize(ruta_json)/1024:.1f} KB)")
print(f"Sombra arbórea promedio: {aristas['sombra'].mean():.2f} | Cemento promedio: {aristas['cemento'].mean():.2f}")