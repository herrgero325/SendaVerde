import json
import os
import re
import sqlite3
import time
import urllib.request
from contextlib import contextmanager
from pathlib import Path
from typing import Literal, Optional

from fastapi import FastAPI, HTTPException, Request, status
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, field_validator
from slowapi import Limiter, _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address

BASE_DIR = Path(__file__).resolve().parent
ROOT_DIR = BASE_DIR.parent
DB_PATH = Path(os.getenv("SENDAVERDE_DB_PATH", str(BASE_DIR / "sendaverde.db")))
GRAFO_PATH = ROOT_DIR / "web" / "grafo_america.json"
COMERCIOS_PATH = ROOT_DIR / "web" / "comercios.json"

DURACION_ANEGAMIENTO_MS = 30 * 60 * 1000
BOUNDS_AMERICA = {
    "min_lat": -35.53,
    "max_lat": -35.45,
    "min_lon": -63.03,
    "max_lon": -62.92,
}

# Catálogos válidos cargados una sola vez en memoria
ARISTAS_VALIDAS: dict[str, dict] = {}
COMERCIOS_VALIDOS: set[str] = set()


def cargar_catalogos_urbanos() -> None:
    if GRAFO_PATH.exists():
        with open(GRAFO_PATH, "r", encoding="utf-8") as f:
            data = json.load(f)
            for a in data.get("aristas", []):
                aid = str(a.get("id", "")).strip()
                if aid:
                    ARISTAS_VALIDAS[aid] = {
                        "n": str(a.get("n", "Calle de América"))[:80],
                        "c": a.get("c", []),
                    }

    if COMERCIOS_PATH.exists():
        with open(COMERCIOS_PATH, "r", encoding="utf-8") as f:
            data = json.load(f)
            for c in data:
                cid = str(c.get("id", "")).strip()
                if cid:
                    COMERCIOS_VALIDOS.add(cid)


def init_db() -> None:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS reportes_sombra (
                arista_id TEXT PRIMARY KEY,
                valor REAL NOT NULL,
                autor TEXT NOT NULL,
                actualizado_ms INTEGER NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS reportes_clima (
                comercio_id TEXT PRIMARY KEY,
                estado TEXT NOT NULL,
                autor TEXT NOT NULL,
                actualizado_ms INTEGER NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS anegamientos_activos (
                arista_id TEXT PRIMARY KEY,
                direccion TEXT NOT NULL,
                lat REAL NOT NULL,
                lon REAL NOT NULL,
                coords_json TEXT NOT NULL,
                autor TEXT NOT NULL,
                expira_ms INTEGER NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS anegamientos_historial (
                arista_id TEXT PRIMARY KEY,
                conteo INTEGER NOT NULL DEFAULT 1
            )
            """
        )
        conn.commit()


@contextmanager
def get_db():
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def limpiar_texto(valor: str, max_len: int = 80) -> str:
    sin_tags = re.sub(r"<[^>]*>", "", valor or "")
    limpio = re.sub(r"[\x00-\x1f\x7f]", "", sin_tags).strip()
    return limpio[:max_len]


EMAIL_REGEX = re.compile(r"^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$")
ID_REGEX = re.compile(r"^[a-zA-Z0-9_.:-]{1,80}$")


class ReporteAguaIn(BaseModel):
    arista_id: str = Field(..., min_length=1, max_length=80)
    direccion: str = Field(..., min_length=1, max_length=80)
    lat: float
    lon: float
    coords_arista: Optional[list[list[float]]] = None
    autor: str = Field(..., min_length=5, max_length=100)

    @field_validator("arista_id")
    @classmethod
    def validar_arista(cls, v: str) -> str:
        v = v.strip()
        if not ID_REGEX.match(v):
            raise ValueError("Identificador de cuadra inválido.")
        if ARISTAS_VALIDAS and v not in ARISTAS_VALIDAS:
            raise ValueError("La cuadra indicada no pertenece al grafo de América.")
        return v

    @field_validator("direccion")
    @classmethod
    def validar_direccion(cls, v: str) -> str:
        limpio = limpiar_texto(v, 80)
        if not limpio:
            raise ValueError("Dirección vacía.")
        return limpio

    @field_validator("lat")
    @classmethod
    def validar_lat(cls, v: float) -> float:
        if not (BOUNDS_AMERICA["min_lat"] <= v <= BOUNDS_AMERICA["max_lat"]):
            raise ValueError("Latitud fuera del radio urbano de América.")
        return round(v, 6)

    @field_validator("lon")
    @classmethod
    def validar_lon(cls, v: float) -> float:
        if not (BOUNDS_AMERICA["min_lon"] <= v <= BOUNDS_AMERICA["max_lon"]):
            raise ValueError("Longitud fuera del radio urbano de América.")
        return round(v, 6)

    @field_validator("autor")
    @classmethod
    def validar_autor(cls, v: str) -> str:
        email = v.strip().lower()
        if not EMAIL_REGEX.match(email):
            raise ValueError("Correo de vecino inválido.")
        return email


class ReporteClimaIn(BaseModel):
    comercio_id: str = Field(..., min_length=1, max_length=80)
    estado: Literal["si", "no"]
    autor: str = Field(..., min_length=5, max_length=100)

    @field_validator("comercio_id")
    @classmethod
    def validar_comercio(cls, v: str) -> str:
        v = v.strip()
        if not ID_REGEX.match(v):
            raise ValueError("Identificador de comercio inválido.")
        if COMERCIOS_VALIDOS and v not in COMERCIOS_VALIDOS:
            raise ValueError("Comercio no registrado en América.")
        return v

    @field_validator("autor")
    @classmethod
    def validar_autor(cls, v: str) -> str:
        email = v.strip().lower()
        if not EMAIL_REGEX.match(email):
            raise ValueError("Correo de vecino inválido.")
        return email


class ReporteSombraIn(BaseModel):
    arista_id: str = Field(..., min_length=1, max_length=80)
    valor: float = Field(..., ge=0.05, le=1.0)
    autor: str = Field(..., min_length=5, max_length=100)

    @field_validator("arista_id")
    @classmethod
    def validar_arista(cls, v: str) -> str:
        v = v.strip()
        if not ID_REGEX.match(v):
            raise ValueError("Identificador de cuadra inválido.")
        if ARISTAS_VALIDAS and v not in ARISTAS_VALIDAS:
            raise ValueError("Cuadra no registrada en América.")
        return v

    @field_validator("autor")
    @classmethod
    def validar_autor(cls, v: str) -> str:
        email = v.strip().lower()
        if not EMAIL_REGEX.match(email):
            raise ValueError("Correo de vecino inválido.")
        return email


class AccionVecinoIn(BaseModel):
    autor: str = Field(..., min_length=5, max_length=100)

    @field_validator("autor")
    @classmethod
    def validar_autor(cls, v: str) -> str:
        email = v.strip().lower()
        if not EMAIL_REGEX.match(email):
            raise ValueError("Correo de vecino inválido.")
        return email


limiter = Limiter(key_func=get_remote_address, default_limits=["60/minute"])

app = FastAPI(
    title="SendaVerde América API",
    version="1.2.1",
    docs_url=None,
    redoc_url=None,
)
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

ORIGENES_PERMITIDOS = [
    "https://sendaverde.pages.dev",
    "http://localhost:8000",
    "http://localhost:8080",
    "http://127.0.0.1:8000",
    "http://127.0.0.1:8080",
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=ORIGENES_PERMITIDOS,
    allow_origin_regex=r"^https://[a-z0-9-]+\.sendaverde\.pages\.dev$",
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization"],
)


@app.middleware("http")
async def agregar_cabeceras_seguridad(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Cache-Control"] = "no-store"
    return response


@app.on_event("startup")
def on_startup() -> None:
    cargar_catalogos_urbanos()
    init_db()


@app.get("/api/health")
@limiter.limit("30/minute")
def health_check(request: Request):
    return {
        "status": "ok",
        "aristas_cargadas": len(ARISTAS_VALIDAS),
        "comercios_cargados": len(COMERCIOS_VALIDOS),
    }


@app.get("/api/alerta-smn")
@limiter.limit("30/minute")
def proxy_alerta_smn(request: Request):
    try:
        req = urllib.request.Request(
            "https://ws.smn.gob.ar/alerts/type/AL",
            headers={"User-Agent": "SendaVerdeAmerica/1.2"},
        )
        with urllib.request.urlopen(req, timeout=6) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception:
        return []


@app.get("/api/estado")
@limiter.limit("60/minute")
def obtener_estado(request: Request):
    ahora_ms = int(time.time() * 1000)
    limite_limpieza = ahora_ms - (15 * 60 * 1000)

    with get_db() as conn:
        conn.execute("DELETE FROM anegamientos_activos WHERE expira_ms < ?", (limite_limpieza,))

        sombra_rows = conn.execute("SELECT arista_id, valor FROM reportes_sombra").fetchall()
        clima_rows = conn.execute("SELECT comercio_id, estado FROM reportes_clima").fetchall()
        agua_rows = conn.execute(
            "SELECT arista_id, direccion, lat, lon, coords_json, expira_ms FROM anegamientos_activos"
        ).fetchall()
        hist_rows = conn.execute("SELECT arista_id, conteo FROM anegamientos_historial").fetchall()

    reportes_vecinos = {r["arista_id"]: r["valor"] for r in sombra_rows}
    reportes_clima = {r["comercio_id"]: r["estado"] for r in clima_rows}
    historial = {r["arista_id"]: r["conteo"] for r in hist_rows}

    activos = []
    for r in agua_rows:
        try:
            coords = json.loads(r["coords_json"])
        except Exception:
            coords = []
        activos.append(
            {
                "aristaId": r["arista_id"],
                "direccion": r["direccion"],
                "lat": r["lat"],
                "lon": r["lon"],
                "coordsArista": coords,
                "expira": r["expira_ms"],
            }
        )

    return {
        "reportesVecinos": reportes_vecinos,
        "reportesClimaComercios": reportes_clima,
        "reportesAnegamientosActivos": activos,
        "historialAnegamientos": historial,
    }


@app.post("/api/reportes/agua")
@limiter.limit("6/minute")
def reportar_agua(request: Request, payload: ReporteAguaIn):
    ahora_ms = int(time.time() * 1000)
    expira_ms = ahora_ms + DURACION_ANEGAMIENTO_MS

    info_oficial = ARISTAS_VALIDAS.get(payload.arista_id)
    coords_seguras = info_oficial["c"] if info_oficial and info_oficial["c"] else (payload.coords_arista or [])

    with get_db() as conn:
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
                payload.arista_id,
                payload.direccion,
                payload.lat,
                payload.lon,
                json.dumps(coords_seguras),
                payload.autor,
                expira_ms,
            ),
        )
        conn.execute(
            """
            INSERT INTO anegamientos_historial (arista_id, conteo)
            VALUES (?, 1)
            ON CONFLICT(arista_id) DO UPDATE SET conteo = conteo + 1
            """,
            (payload.arista_id,),
        )

    return {"ok": True, "expira": expira_ms}


@app.post("/api/anegamientos/{arista_id}/confirmar")
@limiter.limit("10/minute")
def confirmar_anegamiento(request: Request, arista_id: str, payload: AccionVecinoIn):
    if not ID_REGEX.match(arista_id):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="ID inválido")

    nuevo_expira = int(time.time() * 1000) + DURACION_ANEGAMIENTO_MS
    with get_db() as conn:
        cur = conn.execute(
            "UPDATE anegamientos_activos SET expira_ms = ?, autor = ? WHERE arista_id = ?",
            (nuevo_expira, payload.autor, arista_id),
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Reporte no encontrado")
        conn.execute(
            """
            INSERT INTO anegamientos_historial (arista_id, conteo)
            VALUES (?, 1)
            ON CONFLICT(arista_id) DO UPDATE SET conteo = conteo + 1
            """,
            (arista_id,),
        )
    return {"ok": True, "expira": nuevo_expira}


@app.post("/api/anegamientos/{arista_id}/bajo")
@limiter.limit("10/minute")
def marcar_bajo_agua(request: Request, arista_id: str, payload: AccionVecinoIn):
    if not ID_REGEX.match(arista_id):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="ID inválido")

    with get_db() as conn:
        conn.execute("DELETE FROM anegamientos_activos WHERE arista_id = ?", (arista_id,))
    return {"ok": True}


@app.post("/api/reportes/clima")
@limiter.limit("8/minute")
def reportar_clima(request: Request, payload: ReporteClimaIn):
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
            (payload.comercio_id, payload.estado, payload.autor, ahora_ms),
        )
    return {"ok": True}


@app.post("/api/reportes/sombra")
@limiter.limit("8/minute")
def reportar_sombra(request: Request, payload: ReporteSombraIn):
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
            (payload.arista_id, round(payload.valor, 2), payload.autor, ahora_ms),
        )
    return {"ok": True}