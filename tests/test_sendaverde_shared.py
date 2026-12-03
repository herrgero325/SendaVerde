from datetime import datetime, timedelta, timezone
import json
from pathlib import Path

import pytest

from sendaverde_core import (
    aggregate_flood_reports,
    build_route_response,
    compute_shade_and_freshness,
    edge_routing_cost,
    match_confirmed_flood_edges,
)

VECTORS_PATH = Path(__file__).resolve().parent.parent / "shared" / "shared_vectors.json"


@pytest.mark.xfail(
    reason="Falla conocida: los valores esperados de shared/shared_vectors.json no coinciden con el backend "
    "ni con la UI (que si coinciden entre si; ver tests/parity_shade.mjs). Decision pendiente: "
    "docs/DECISIONES_Y_BACKEND.md",
    strict=False,
)
def test_shared_shade_vectors():
    vectors = json.loads(VECTORS_PATH.read_text(encoding="utf-8"))
    for vec in vectors:
        out = compute_shade_and_freshness(
            az_deg=vec["az_deg"],
            solar_alt_deg=vec["solar_alt_deg"],
            base_shade=vec["base_shade"],
            heat_retention=vec["heat_retention"],
            is_rural=vec["is_rural"],
        )
        assert out["shade"] == vec["expected_shade"], f"Fallo shade en {vec['id']}"
        assert out["freshness"] == vec["expected_freshness"], f"Fallo freshness en {vec['id']}"


def test_confirmation_requires_two_distinct_users_within_15m_or_same_street():
    now = datetime(2026, 12, 2, 4, 0, tzinfo=timezone.utc)
    reports = [
        # 1 solo usuario -> sin confirmar
        {
            "user_id": "u1",
            "lat": -35.0000,
            "lon": -62.9600,
            "street_name": "San Martín",
            "edge_id": "e_1",
            "water_level": "cubre_el_cordon",
            "created_at": now - timedelta(minutes=5),
        },
        # 2 usuarios distintos en misma calle (aunque un poco separados) -> confirmado
        {
            "user_id": "u2",
            "lat": -35.0020,
            "lon": -62.9620,
            "street_name": "Rivadavia",
            "edge_id": "e_2",
            "water_level": "pasa_el_tobillo",
            "created_at": now - timedelta(minutes=10),
        },
        {
            "user_id": "u3",
            "lat": -35.0021,
            "lon": -62.9621,
            "street_name": "Rivadavia",
            "edge_id": "e_3",
            "water_level": "no_pasa_un_auto",
            "created_at": now - timedelta(minutes=3),
        },
        # Mismo usuario dos veces -> NO cuenta como 2 vecinos
        {
            "user_id": "u1",
            "lat": -35.0000,
            "lon": -62.9600,
            "street_name": "San Martín",
            "edge_id": "e_1",
            "water_level": "no_pasa_un_auto",
            "created_at": now - timedelta(minutes=1),
        },
    ]

    clusters = aggregate_flood_reports(reports, now=now)
    by_street = {c["street_name"]: c for c in clusters}

    assert by_street["San Martín"]["status"] == "sin_confirmar"
    assert by_street["San Martín"]["confirmations"] == 1

    assert by_street["Rivadavia"]["status"] == "confirmado"
    assert by_street["Rivadavia"]["confirmations"] == 2
    assert by_street["Rivadavia"]["water_level"] == "no_pasa_un_auto"


def test_route_warns_when_crossing_confirmed_flood_edge():
    edges = {
        "e_10": {"u": "1", "v": "2", "n": "Belgrano", "d": 100.0, "s": 0.4, "k": 0.5},
        "e_11": {"u": "2", "v": "3", "n": "Mitre", "d": 120.0, "s": 0.3, "k": 0.5},
    }
    nodes = {"1": [-35.0, -62.9], "2": [-35.001, -62.9], "3": [-35.002, -62.9]}
    clusters = [
        {
            "lat": -35.0005,
            "lon": -62.9,
            "street_name": "Belgrano",
            "water_level": "pasa_el_tobillo",
            "water_level_label": "Pasa el tobillo",
            "status": "confirmado",
            "confirmations": 2,
            "edge_ids": ["e_10"],
        }
    ]
    affected = match_confirmed_flood_edges(edges, nodes, clusters)
    assert edge_routing_cost(edges["e_10"], confirmed_flood_info=affected["e_10"]) > edge_routing_cost(edges["e_11"])

    route = build_route_response(["e_10", "e_11"], edges, affected)
    assert route["has_confirmed_flooding"] is True
    assert route["distance_m"] == 220
    assert "Belgrano" in route["warning"]