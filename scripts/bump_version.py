#!/usr/bin/env python3
"""Sube (o chequea) la version de cache del frontend en TODOS los lugares a la vez.

    python scripts/bump_version.py            # +1 sobre la version actual
    python scripts/bump_version.py 50         # fija la version 50
    python scripts/bump_version.py --check    # falla si hay versiones mezcladas (lo usa el CI)

Lugares que toca: web/index.html, web/sw.js y web/js/*.js  (?v=NN y sendaverde-vNN).
"""
import re
import sys
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent / "web"
ARCHIVOS = [WEB / "index.html", WEB / "sw.js", *sorted((WEB / "js").glob("*.js"))]
PATRONES = [re.compile(r"(?<=[?&]v=)(\d+)"), re.compile(r"(?<=sendaverde-v)(\d+)")]


def versiones():
    encontradas = {}
    for f in ARCHIVOS:
        txt = f.read_text(encoding="utf-8")
        for pat in PATRONES:
            for m in pat.finditer(txt):
                encontradas.setdefault(int(m.group(1)), set()).add(f.name)
    return encontradas


def main():
    arg = sys.argv[1] if len(sys.argv) > 1 else ""
    vs = versiones()
    if arg == "--check":
        if len(vs) != 1:
            print("ERROR: hay versiones de cache mezcladas:")
            for v, fs in sorted(vs.items()):
                print(f"  v{v}: {', '.join(sorted(fs))}")
            sys.exit(1)
        print(f"OK: todo en v{next(iter(vs))}")
        return
    if len(vs) != 1:
        print("Hay versiones mezcladas; se unifican igual.")
    nueva = int(arg) if arg.isdigit() else max(vs) + 1
    for f in ARCHIVOS:
        crudo = f.read_bytes().decode("utf-8")  # conserva los saltos de linea tal cual
        nuevo = crudo
        for pat in PATRONES:
            nuevo = pat.sub(str(nueva), nuevo)
        if nuevo != crudo:
            f.write_bytes(nuevo.encode("utf-8"))
    print(f"Version de cache -> v{nueva}")


if __name__ == "__main__":
    main()
