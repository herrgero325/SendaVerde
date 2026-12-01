import os
import json
import time
import sqlite3
from pathlib import Path
from typing import List, Optional
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

BASE_DIR = Path(__file__).resolve().parent
DB_PATH = BASE_DIR / "sendaverde.db"
WEB_DIR = BASE_DIR.parent / "web"

DURACION_ANEGAMIENTO_MS = 30 * 60 * 1000

app = FastAPI(title="SendaVerde API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # Cuando lo subas a sendaverde.belfiori.ar podés restringirlo a ese dominio
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    with get_db() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS reportes_sombra (
                arista_id TEXT PRIMARY KEY,
                valor REAL NOT NULL,
                autor TEXT NOT NULL,
                actualizado_ms INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS reportes_clima (
                comercio_id TEXT PRIMARY KEY,
                estado TEXT NOT NULL,
                autor TEXT NOT NULL,
                actualizado_ms INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS anegamientos_activos (
                arista_id TEXT PRIMARY KEY,
                direccion TEXT NOT NULL,
                lat REAL NOT NULL,
                lon REAL NOT NULL,
                coords_json TEXT NOT NULL,
                autor TEXT NOT NULL,
                expira_ms INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS historial_anegamientos (
                arista_id TEXT PRIMARY KEY,
                veces INTEGER NOT NULL DEFAULT 0
            );
            """
        )


@app.on_event("startup")
def startup():
    init_db()


class ReporteSombraIn(BaseModel):
    arista_id: str
    valor: float
    autor: str


class ReporteClimaIn(BaseModel):
    comercio_id: str
    estado: str  # "si" | "no"
    autor: str


class ReporteAguaIn(BaseModel):
    arista_id: str
    direccion: str
    lat: float
    lon: float
    coords_arista: List[List[float]]
    autor: str


class ValidarAguaIn(BaseModel):
    autor: str


@app.get("/api/estado")
def obtener_estado():
    ahora_ms = int(time.time() * 1000)
    with get_db() as conn:
        # Limpiar reportes que pasaron más de 15 min después de su expiración
        conn.execute(
            "DELETE FROM anegamientos_activos WHERE expira_ms + ? <= ?",
            (15 * 60 * 1000, ahora_ms),
        )

        sombra_rows = conn.execute("SELECT arista_id, valor FROM reportes_sombra").fetchall()
        clima_rows = conn.execute("SELECT comercio_id, estado FROM reportes_clima").fetchall()
        agua_rows = conn.execute("SELECT * FROM anegamientos_activos").fetchall()
        hist_rows = conn.execute("SELECT arista_id, veces FROM historial_anegamientos").fetchall()

    reportes_vecinos = {r["arista_id"]: r["valor"] for r in sombra_rows}
    reportes_clima_comercios = {r["comercio_id"]: r["estado"] for r in clima_rows}
    historial_anegamientos = {r["arista_id"]: r["veces"] for r in hist_rows}

    anegamientos_activos = [
        {
            "aristaId": r["arista_id"],
            "direccion": r["direccion"],
            "lat": r["lat"],
            "lon": r["lon"],
            "coordsArista": json.loads(r["coords_json"]),
            "autor": r["autor"],
            "expira": r["expira_ms"],
        }
        for r in agua_rows
    ]

    return {
        "reportesVecinos": reportes_vecinos,
        "reportesClimaComercios": reportes_clima_comercios,
        "reportesAnegamientosActivos": anegamientos_activos,
        "historialAnegamientos": historial_anegamientos,
    }


@app.post("/api/reportes/sombra")
def guardar_sombra(data: ReporteSombraIn):
    if not data.autor or "@" not in data.autor:
        raise HTTPException(status_code=400, detail="Usuario Gmail requerido")
    ahora_ms = int(time.time() * 1000)
    with get_db() as conn:
        conn.execute(
            """
            INSERT INTO reportes_sombra (arista_id, valor, autor, actualizado_ms)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(arista_id) DO UPDATE SET
                valor = excluded.valor,
                autor = excluded.autor,
                actualizado_ms = excluded.actualizado_ms
            """,
            (data.arista_id, data.valor, data.autor, ahora_ms),
        )
    return {"ok": True}


@app.post("/api/reportes/clima")
def guardar_clima_comercio(data: ReporteClimaIn):
    if not data.autor or "@" not in data.autor:
        raise HTTPException(status_code=400, detail="Usuario Gmail requerido")
    ahora_ms = int(time.time() * 1000)
    with get_db() as conn:
        conn.execute(
            """
            INSERT INTO reportes_clima (comercio_id, estado, autor, actualizado_ms)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(comercio_id) DO UPDATE SET
                estado = excluded.estado,
                autor = excluded.autor,
                actualizado_ms = excluded.actualizado_ms
            """,
            (data.comercio_id, data.estado, data.autor, ahora_ms),
        )
    return {"ok": True}


@app.post("/api/reportes/agua")
def reportar_anegamiento(data: ReporteAguaIn):
    if not data.autor or "@" not in data.autor:
        raise HTTPException(status_code=400, detail="Usuario Gmail requerido")
    ahora_ms = int(time.time() * 1000)
    expira_ms = ahora_ms + DURACION_ANEGAMIENTO_MS

    with get_db() as conn:
        conn.execute(
            """
            INSERT INTO historial_anegamientos (arista_id, veces)
            VALUES (?, 1)
            ON CONFLICT(arista_id) DO UPDATE SET veces = veces + 1
            """,
            (data.arista_id,),
        )
        conn.execute(
            """
            INSERT INTO anegamientos_activos (arista_id, direccion, lat, lon, coords_json, autor, expira_ms)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(arista_id) DO UPDATE SET
                direccion = excluded.direccion,
                lat = excluded.lat,
                lon = excluded.lon,
                coords_json = excluded.coords_json,
                autor = excluded.autor,
                expira_ms = excluded.expira_ms
            """,
            (
                data.arista_id,
                data.direccion,
                data.lat,
                data.lon,
                json.dumps(data.coords_arista),
                data.autor,
                expira_ms,
            ),
        )
    return {"ok": True, "expira": expira_ms}


@app.post("/api/anegamientos/{arista_id}/confirmar")
def confirmar_sigue_inundada(arista_id: str, data: ValidarAguaIn):
    ahora_ms = int(time.time() * 1000)
    expira_ms = ahora_ms + DURACION_ANEGAMIENTO_MS
    with get_db() as conn:
        conn.execute(
            "UPDATE anegamientos_activos SET expira_ms = ?, autor = ? WHERE arista_id = ?",
            (expira_ms, data.autor, arista_id),
        )
        conn.execute(
            """
            INSERT INTO historial_anegamientos (arista_id, veces)
            VALUES (?, 1)
            ON CONFLICT(arista_id) DO UPDATE SET veces = veces + 1
            """,
            (arista_id,),
        )
    return {"ok": True, "expira": expira_ms}


@app.post("/api/anegamientos/{arista_id}/bajo")
def marcar_ya_bajo_agua(arista_id: str, data: ValidarAguaIn):
    with get_db() as conn:
        conn.execute("DELETE FROM anegamientos_activos WHERE arista_id = ?", (arista_id,))
    return {"ok": True}


# Sirve el frontend automáticamente si existe la carpeta web/
if WEB_DIR.exists():
    app.mount("/", StaticFiles(directory=str(WEB_DIR), html=True), name="web")