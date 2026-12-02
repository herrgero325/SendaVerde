from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone
from typing import Any, Literal

WaterLevel = Literal[
    "no_se_cruza_a_pie",
    "cubre_el_cordon",
    "pasa_el_tobillo",
    "no_pasa_un_auto",
]

VALID_WATER_LEVELS: set[str] = {
    "no_se_cruza_a_pie",
    "cubre_el_cordon",
    "pasa_el_tobillo",
    "no_pasa_un_auto",
}

WATER_LEVEL_SEVERITY: dict[str, int] = {
    "no_se_cruza_a_pie": 1,
    "cubre_el_cordon": 2,
    "pasa_el_tobillo": 3,
    "no_pasa_un_auto": 4,
}

WATER_LEVEL_LABELS_ES: dict[str, str] = {
    "no_se_cruza_a_pie": "No se cruza a pie",
    "cubre_el_cordon": "Cubre el cordón",
    "pasa_el_tobillo": "Pasa el tobillo",
    "no_pasa_un_auto": "No pasa un auto",
}

REPORT_WINDOW_MINUTES = 30
CONFIRMATION_RADIUS_METERS = 15.0
MIN_CONFIRMATIONS = 2


def _clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def compute_shade_and_freshness(
    *,
    az_deg: float,
    solar_alt_deg: float,
    base_shade: float,
    heat_retention: float,
    is_rural: bool = False,
) -> dict[str, float]:
    """
    Fórmula unificada de sombra y frescura usada tanto por backend como por frontend.
    - Si solar_alt_deg <= 0: no hay sombra proyectada directa (sombra = 0.0).
    - Si is_rural: aplica el criterio rural base (sombra = 0.05 cuando hay sol).
    - Con sol bajo (0 < solar_alt_deg < 25): atenúa progresivamente la sombra efectiva
      para evitar sobreestimar sombra lateral rasante.
    """
    _ = az_deg  # Reservado para proyección direccional común si se requiere
    if solar_alt_deg <= 0.0:
        shade = 0.0
    elif is_rural:
        shade = 0.05
    else:
        low_sun_factor = _clamp(solar_alt_deg / 25.0, 0.25, 1.0) if solar_alt_deg < 25.0 else 1.0
        # Atenuación suave cuando el sol está por debajo de 25°
        effective_factor = 0.7 + 0.3 * low_sun_factor if solar_alt_deg < 25.0 else 1.0
        shade = _clamp(base_shade * effective_factor, 0.0, 1.0)

    clean_heat = _clamp(heat_retention, 0.0, 1.0)
    freshness = _clamp(0.7 * shade + 0.3 * (1.0 - clean_heat), 0.0, 1.0)

    return {
        "shade": round(shade, 4),
        "freshness": round(freshness, 4),
    }


def haversine_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    earth_radius_m = 6_371_000.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lambda = math.radians(lon2 - lon1)

    a = (
        math.sin(d_phi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(d_lambda / 2.0) ** 2
    )
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))
    return earth_radius_m * c


def _normalize_street(street_name: str | None) -> str:
    if not street_name:
        return ""
    return " ".join(street_name.strip().lower().split())


def aggregate_flood_reports(
    reports: list[dict[str, Any]],
    *,
    now: datetime | None = None,
    window_minutes: int = REPORT_WINDOW_MINUTES,
    radius_meters: float = CONFIRMATION_RADIUS_METERS,
    min_confirmations: int = MIN_CONFIRMATIONS,
) -> list[dict[str, Any]]:
    """
    Filtra reportes activos de los últimos `window_minutes` minutos y agrupa por:
    - misma calle normalizada (si ambos tienen nombre de calle), O
    - distancia <= `radius_meters` (15 m por defecto).
    Marca `status = "confirmado"` únicamente si hay >= `min_confirmations` usuarios distintos.
    """
    reference_now = now or datetime.now(timezone.utc)
    cutoff = reference_now - timedelta(minutes=window_minutes)

    active: list[dict[str, Any]] = []
    for r in reports:
        created_at = r["created_at"]
        if isinstance(created_at, str):
            created_at = datetime.fromisoformat(created_at)
        if created_at.tzinfo is None:
            created_at = created_at.replace(tzinfo=timezone.utc)
        if created_at < cutoff:
            continue

        level = r["water_level"]
        if level not in VALID_WATER_LEVELS:
            continue

        active.append({
            **r,
            "created_at": created_at,
            "_street": _normalize_street(r.get("street_name")),
        })

    visited: set[int] = set()
    grouped_results: list[dict[str, Any]] = []

    for idx, item in enumerate(active):
        if idx in visited:
            continue

        cluster_indices = [idx]
        visited.add(idx)

        for other_idx in range(idx + 1, len(active)):
            if other_idx in visited:
                continue
            other = active[other_idx]
            same_street = (
                bool(item["_street"])
                and bool(other["_street"])
                and item["_street"] == other["_street"]
            )
            dist_m = haversine_meters(
                float(item["lat"]),
                float(item["lon"]),
                float(other["lat"]),
                float(other["lon"]),
            )
            if same_street or dist_m <= radius_meters:
                cluster_indices.append(other_idx)
                visited.add(other_idx)

        cluster = [active[i] for i in cluster_indices]
        distinct_users = {str(c["user_id"]) for c in cluster if c.get("user_id") is not None}
        confirmations_count = len(distinct_users) if distinct_users else len(cluster)

        max_severity_item = max(
            cluster,
            key=lambda c: (WATER_LEVEL_SEVERITY.get(c["water_level"], 0), c["created_at"]),
        )
        dominant_level: WaterLevel = max_severity_item["water_level"]  # type: ignore[assignment]
        status = "confirmado" if confirmations_count >= min_confirmations else "sin_confirmar"

        avg_lat = sum(float(c["lat"]) for c in cluster) / len(cluster)
        avg_lon = sum(float(c["lon"]) for c in cluster) / len(cluster)
        street_display = next((c["street_name"] for c in cluster if c.get("street_name")), None)

        grouped_results.append({
            "lat": round(avg_lat, 6),
            "lon": round(avg_lon, 6),
            "street_name": street_display,
            "water_level": dominant_level,
            "water_level_label": WATER_LEVEL_LABELS_ES[dominant_level],
            "status": status,
            "confirmations": confirmations_count,
            "distinct_users": sorted(distinct_users),
            "latest_report_at": max(c["created_at"] for c in cluster).isoformat(),
            "edge_ids": [c["edge_id"] for c in cluster if c.get("edge_id")],
        })

    return grouped_results


def match_confirmed_flood_edges(
    edges: dict[str, dict[str, Any]],
    nodes: dict[str, list[float]],
    confirmed_clusters: list[dict[str, Any]],
    *,
    proximity_meters: float = CONFIRMATION_RADIUS_METERS,
) -> dict[str, dict[str, Any]]:
    """
    Devuelve un mapeo {edge_id: info_anegamiento} para aristas con agua en estado 'confirmado'.
    """
    confirmed_only = [c for c in confirmed_clusters if c.get("status") == "confirmado"]
    affected_edges: dict[str, dict[str, Any]] = {}

    if not confirmed_only:
        return affected_edges

    for edge_id, edge in edges.items():
        matched_cluster: dict[str, Any] | None = None

        for c in confirmed_only:
            if edge_id in (c.get("edge_ids") or []):
                matched_cluster = c
                break

            c_lat = float(c["lat"])
            c_lon = float(c["lon"])

            # Revisar geometría de la arista si existe, o nodos extremos
            coords = edge.get("c")
            if isinstance(coords, list) and coords:
                for pt in coords:
                    if len(pt) >= 2 and haversine_meters(c_lat, c_lon, float(pt[0]), float(pt[1])) <= proximity_meters:
                        matched_cluster = c
                        break
            else:
                u = str(edge.get("u", ""))
                v = str(edge.get("v", ""))
                for nid in (u, v):
                    if nid in nodes and len(nodes[nid]) >= 2:
                        n_lat, n_lon = float(nodes[nid][0]), float(nodes[nid][1])
                        if haversine_meters(c_lat, c_lon, n_lat, n_lon) <= proximity_meters:
                            matched_cluster = c
                            break

            if matched_cluster is not None:
                break

        if matched_cluster is not None:
            affected_edges[edge_id] = {
                "edge_id": edge_id,
                "street_name": edge.get("n") or matched_cluster.get("street_name") or "Calle sin nombre",
                "water_level": matched_cluster["water_level"],
                "water_level_label": matched_cluster["water_level_label"],
                "confirmations": matched_cluster["confirmations"],
                "status": "confirmado",
            }

    return affected_edges


def edge_routing_cost(
    edge: dict[str, Any],
    *,
    mode: Literal["shadiest", "freshest", "shortest"] = "shortest",
    confirmed_flood_info: dict[str, Any] | None = None,
    flood_penalty_multiplier: float = 50.0,
) -> float:
    """
    Calcula el costo de una arista para el ruteo.
    Si la arista tiene agua confirmada, aplica una penalización alta para evitarla
    salvo que no exista otra ruta posible.
    """
    dist = float(edge.get("d", 1.0))
    shade = float(edge.get("s", 0.0))
    freshness = float(edge.get("k", 0.5))

    if mode == "shadiest":
        base_cost = dist * (1.0 + 1.5 * (1.0 - shade))
    elif mode == "freshest":
        base_cost = dist * (1.0 + 1.5 * (1.0 - freshness))
    else:
        base_cost = dist

    if confirmed_flood_info:
        sev = WATER_LEVEL_SEVERITY.get(confirmed_flood_info.get("water_level", ""), 1)
        return base_cost * flood_penalty_multiplier * sev

    return base_cost


def build_route_response(
    path_edge_ids: list[str],
    edges: dict[str, dict[str, Any]],
    affected_edges: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    """
    Construye la respuesta de ruta e informa explícitamente si atraviesa
    calles con agua confirmada.
    """
    crossed_floods: list[dict[str, Any]] = []
    total_distance_m = 0.0

    for eid in path_edge_ids:
        edge = edges.get(eid)
        if not edge:
            continue
        total_distance_m += float(edge.get("d", 0.0))
        if eid in affected_edges:
            crossed_floods.append(affected_edges[eid])

    has_confirmed_flooding = len(crossed_floods) > 0
    warning_message = (
        f"Atención: esta ruta cruza {len(crossed_floods)} tramo(s) con agua confirmada "
        f"({', '.join(sorted({item['street_name'] for item in crossed_floods}))})."
        if has_confirmed_flooding
        else None
    )

    return {
        "edge_ids": path_edge_ids,
        "distance_m": round(total_distance_m),
        "has_confirmed_flooding": has_confirmed_flooding,
        "crossed_flood_streets": crossed_floods,
        "warning": warning_message,
    }