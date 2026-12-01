import os
import osmnx as ox
import geopandas as gpd

ox.settings.use_cache = True
ox.settings.log_console = True

CENTRO_AMERICA = (-35.4889, -62.9764)
RADIO_METROS = 4000  # Cubre todo América + Parque Municipal + Vivero Perito Moreno

CARPETA_DATA = "data"
os.makedirs(CARPETA_DATA, exist_ok=True)

print("1. Descargando red caminable ampliada de América (4 km)...")
G = ox.graph_from_point(
    CENTRO_AMERICA,
    dist=RADIO_METROS,
    network_type="all",  # Incluye senderos del Vivero, Parque y ramblas
    simplify=True
)

# Filtrar rutas de alta velocidad donde no se camina
aristas_a_borrar = [
    (u, v, k) for u, v, k, d in G.edges(keys=True, data=True)
    if d.get("highway") in ["trunk", "trunk_link", "motorway"]
]
G.remove_edges_from(aristas_a_borrar)
G = ox.truncate.largest_component(G, strongly=False)

nodos, aristas = ox.graph_to_gdfs(G)
nodos = nodos.reset_index()
aristas = aristas.reset_index()

columnas_aristas = ["u", "v", "osmid", "name", "highway", "length", "geometry"]
aristas = aristas[[c for c in columnas_aristas if c in aristas.columns]].copy()

print("2. Descargando polígonos de parques, plazas, vivero y ramblas...")
tags_verdes = {
    "leisure": ["park", "garden", "nature_reserve"],
    "landuse": ["forest", "grass", "recreation_ground", "meadow"],
    "natural": ["wood", "scrub"]
}
zonas_verdes = ox.features_from_point(CENTRO_AMERICA, tags=tags_verdes, dist=RADIO_METROS)
zonas_verdes = zonas_verdes[zonas_verdes.geometry.type.isin(["Polygon", "MultiPolygon"])][["geometry"]].copy()

ruta_gpkg = os.path.join(CARPETA_DATA, "red_america.gpkg")
nodos.to_file(ruta_gpkg, layer="nodos", driver="GPKG")
aristas.to_file(ruta_gpkg, layer="aristas", driver="GPKG")
zonas_verdes.to_file(ruta_gpkg, layer="verdes", driver="GPKG")

print(f"\n--- LISTO PASO 1 AMPLIADO ---")
print(f"Nodos: {len(nodos)} | Aristas: {len(aristas)} | Áreas verdes: {len(zonas_verdes)}")