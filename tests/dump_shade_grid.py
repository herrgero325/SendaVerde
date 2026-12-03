"""Vuelca las salidas del backend (Python) sobre una grilla de entradas. Lo consume tests/parity_shade.mjs."""
import itertools
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))
from sendaverde_core import compute_shade_and_freshness  # noqa: E402

casos = []
for az, alt, base, heat, rural in itertools.product(
    (0, 90, 180, 270), (-5, 0, 5, 12, 24.9, 25, 40, 65, 90), (0, 0.2, 0.5, 0.8, 1), (0, 0.15, 0.5, 1), (False, True)
):
    out = compute_shade_and_freshness(az_deg=az, solar_alt_deg=alt, base_shade=base, heat_retention=heat, is_rural=rural)
    casos.append({"in": [az, alt, base, heat, rural], "out": [out["shade"], out["freshness"]]})
json.dump(casos, sys.stdout)
