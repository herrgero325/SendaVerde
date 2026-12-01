import base64
import hashlib
import hmac
import json
import math
import os
import re
import secrets
import sqlite3
import time
import urllib.request
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from typing import Literal, Optional
from zoneinfo import ZoneInfo

from fastapi import Depends, FastAPI, Header, HTTPException, Request, status
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, field_validator
from slowapi import Limiter, _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address

BASE_DIR = Path(__file__).resolve().parent
ROOT_DIR = BASE_DIR.parent
DB_PATH = Path(os.getenv("SENDAVERDE_DB_PATH", str(BASE_DIR / "sendaverde.db")))
SECRET_FILE = DB_PATH.parent / ".jwt_secret"
GRAFO_PATH = ROOT_DIR / "web" / "grafo_america.json"
COMERCIOS_PATH = ROOT_DIR / "web" / "comercios.json"

TZ_AR = ZoneInfo("America/Argentina/Buenos_Aires")
TOKEN_TTL_SEC = 30 * 24 * 3600  # 30 días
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


def obtener_clave_secreta() -> bytes:
    env_secret = os.getenv("SENDAVERDE_SECRET_KEY", "").strip()
    if env_secret:
        return env_secret.encode("utf-8")
    SECRET_FILE.parent.mkdir(parents=True, exist_ok=True)
    if SECRET_FILE.exists():
        return SECRET_FILE.read_bytes().strip()
    nueva = secrets.token_hex(32).encode("utf-8")
    SECRET_FILE.write_bytes(nueva)
    return nueva


SECRET_KEY = obtener_clave_secreta()


def hashear_password(password: str, salt_hex: Optional[str] = None) -> tuple[str, str]:
    salt = bytes.fromhex(salt_hex) if salt_hex else secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 120_000)
    return dk.hex(), salt.hex()


def verificar_password(password: str, hash_guardado: str, salt_hex: str) -> bool:
    dk_hex, _ = hashear_password(password, salt_hex)
    return hmac.compare_digest(dk_hex, hash_guardado)


def crear_token_vecino(email: str) -> str:
    payload = {
        "sub": email,
        "exp": int(time.time()) + TOKEN_TTL_SEC,
        "nonce": secrets.token_hex(8),
    }
    raw = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    b64 = base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")
    sig = hmac.new(SECRET_KEY, b64.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{b64}.{sig}"


def verificar_token_vecino(token: str) -> Optional[str]:
    try:
        parts = token.strip().split(".")
        if len(parts) != 2:
            return None
        b64, sig = parts
        expected_sig = hmac.new(SECRET_KEY, b64.encode("ascii"), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(sig, expected_sig):
            return None
        padding = "=" * (-len(b64) % 4)
        payload = json.loads(base64.urlsafe_b64decode(b64 + padding).decode("utf-8"))
        if int(payload.get("exp", 0)) < int(time.time()):
            return None
        email = str(payload.get("sub", "")).strip().lower()
        return email if EMAIL_REGEX.match(email) else None
    except Exception:
        return None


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
                        "az": float(a.get("az", 0.0)),
                        "s": float(a.get("s", 0.5)),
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
            CREATE TABLE IF NOT EXISTS usuarios (
                email TEXT PRIMARY KEY,
                password_hash TEXT NOT NULL,
                salt TEXT NOT NULL,
                creado_ms INTEGER NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS reportes_sombra (
                arista_id TEXT PRIMARY KEY,
                valor REAL NOT NULL,
                autor TEXT NOT NULL,
                actualizado_ms INTEGER NOT NULL,
                hora_reporte TEXT DEFAULT '',
                elevacion_solar REAL DEFAULT 45.0
            )
            """
        )
        # Migración suave si la tabla ya existía sin columnas de hora/elevación
        cols = {row[1] for row in conn.execute("PRAGMA table_info(reportes_sombra)").fetchall()}
        if "hora_reporte" not in cols:
            conn.execute("ALTER TABLE reportes_sombra ADD COLUMN hora_reporte TEXT DEFAULT ''")
        if "elevacion_solar" not in cols:
            conn.execute("ALTER TABLE reportes_sombra ADD COLUMN elevacion_solar REAL DEFAULT 45.0")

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


def calcular_geometria_solar_america(dt_local: datetime) -> tuple[float, float]:
    hora_decimal = dt_local.hour + dt_local.minute / 60.0
    dia_anio = dt_local.timetuple().tm_yday
    declinacion = 23.44 * math.sin(((2 * math.pi) / 365.0) * (dia_anio - 81))
    angulo_horario = (hora_decimal - 12.2) * 15.0
    lat_rad = math.radians(-35.4889)
    dec_rad = math.radians(declinacion)
    ha_rad = math.radians(angulo_horario)

    sin_elev = (
        math.sin(lat_rad) * math.sin(dec_rad)
        + math.cos(lat_rad) * math.cos(dec_rad) * math.cos(ha_rad)
    )
    sin_elev = max(-1.0, min(1.0, sin_elev))
    elevacion = max(0.0, math.degrees(math.asin(sin_elev)))
    azimut = (180.0 + angulo_horario + 360.0) % 360.0
    return elevacion, azimut


def despejar_densidad_copa_base(sombra_percibida: float, azimut_calle: float, dt_local: datetime) -> tuple[float, float]:
    """
    Invierte la proyección solar del momento del reporte para almacenar la densidad
    real de copa arbórea (0.05..0.95) y evitar sesgos por sombra larga de mañana/tarde.
    """
    elevacion, azimut_sol = calcular_geometria_solar_america(dt_local)
    if elevacion <= 4.0:
        # De noche no hay proyección solar; se guarda un ajuste moderado
        return round(max(0.05, min(0.95, sombra_percibida)), 2), round(elevacion, 1)

    elev_rad = math.radians(max(8.0, elevacion))
    diff_ang = abs(((azimut_sol - azimut_calle + 180.0) % 180.0) - 90.0)
    factor_perp = math.sin(math.radians(diff_ang))

    # Búsqueda directa por punto fijo del valor de densidad_copa que produce sombra_percibida a esta hora
    copa = max(0.05, min(0.95, sombra_percibida))
    for _ in range(6):
        altura_copa = 3.0 + copa * 9.0
        longitud_sombra = altura_copa / math.tan(elev_rad)
        bono = min(0.24, (longitud_sombra / 22.0) * factor_perp * copa)
        copa = max(0.05, min(0.95, sombra_percibida - bono))

    return round(copa, 2), round(elevacion, 1)


EMAIL_REGEX = re.compile(r"^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$")
ID_REGEX = re.compile(r"^[a-zA-Z0-9_.:-]{1,80}$")


def exigir_vecino_autenticado(authorization: Optional[str] = Header(default=None)) -> str:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Debés iniciar sesión con tu cuenta para enviar reportes.",
        )
    token = authorization[7:].strip()
    email = verificar_token_vecino(token)
    if not email:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Tu sesión venció o es inválida. Volvé a ingresar.",
        )
    with get_db() as conn:
        row = conn.execute("SELECT email FROM usuarios WHERE email = ?", (email,)).fetchone()
        if not row:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Usuario no registrado.",
            )
    return email


class AuthVecinoIn(BaseModel):
    email: str = Field(..., min_length=5, max_length=100)
    password: str = Field(..., min_length=6, max_length=128)

    @field_validator("email")
    @classmethod
    def validar_email(cls, v: str) -> str:
        email = v.strip().lower()
        if not EMAIL_REGEX.match(email):
            raise ValueError("Ingresá un correo electrónico válido.")
        return email


class ReporteAguaIn(BaseModel):
    arista_id: str = Field(..., min_length=1, max_length=80)
    direccion: str = Field(..., min_length=1, max_length=80)
    lat: float
    lon: float
    coords_arista: Optional[list[list[float]]] = None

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


class ReporteClimaIn(BaseModel):
    comercio_id: str = Field(..., min_length=1, max_length=80)
    estado: Literal["si", "no"]

    @field_validator("comercio_id")
    @classmethod
    def validar_comercio(cls, v: str) -> str:
        v = v.strip()
        if not ID_REGEX.match(v):
            raise ValueError("Identificador de comercio inválido.")
        if COMERCIOS_VALIDOS and v not in COMERCIOS_VALIDOS:
            raise ValueError("Comercio no registrado en América.")
        return v


class ReporteSombraIn(BaseModel):
    arista_id: str = Field(..., min_length=1, max_length=80)
    valor: float = Field(..., ge=0.05, le=1.0)
    hora_cliente: Optional[str] = Field(default=None, max_length=20)

    @field_validator("arista_id")
    @classmethod
    def validar_arista(cls, v: str) -> str:
        v = v.strip()
        if not ID_REGEX.match(v):
            raise ValueError("Identificador de cuadra inválido.")
        if ARISTAS_VALIDAS and v not in ARISTAS_VALIDAS:
            raise ValueError("Cuadra no registrada en América.")
        return v


limiter = Limiter(key_func=get_remote_address, default_limits=["60/minute"])

app = FastAPI(
    title="SendaVerde América API",
    version="1.3.0",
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


@app.post("/api/auth/register")
@limiter.limit("5/minute")
def registrar_vecino(request: Request, payload: AuthVecinoIn):
    ahora_ms = int(time.time() * 1000)
    with get_db() as conn:
        existente = conn.execute("SELECT email FROM usuarios WHERE email = ?", (payload.email,)).fetchone()
        if existente:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Ese correo ya está registrado. Usá 'Iniciar sesión'.",
            )
        pwd_hash, salt_hex = hashear_password(payload.password)
        conn.execute(
            "INSERT INTO usuarios (email, password_hash, salt, creado_ms) VALUES (?, ?, ?, ?)",
            (payload.email, pwd_hash, salt_hex, ahora_ms),
        )

    token = crear_token_vecino(payload.email)
    return {"ok": True, "email": payload.email, "token": token}


@app.post("/api/auth/login")
@limiter.limit("8/minute")
def login_vecino(request: Request, payload: AuthVecinoIn):
    with get_db() as conn:
        row = conn.execute(
            "SELECT email, password_hash, salt FROM usuarios WHERE email = ?",
            (payload.email,),
        ).fetchone()
        if not row or not verificar_password(payload.password, row["password_hash"], row["salt"]):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Correo o contraseña incorrectos.",
            )

    token = crear_token_vecino(payload.email)
    return {"ok": True, "email": payload.email, "token": token}


@app.get("/api/auth/me")
@limiter.limit("30/minute")
def perfil_vecino(request: Request, email: str = Depends(exigir_vecino_autenticado)):
    return {"ok": True, "email": email}


@app.get("/api/alerta-smn")
@limiter.limit("30/minute")
def proxy_alerta_smn(request: Request):
    try:
        req = urllib.request.Request(
            "https://ws.smn.gob.ar/alerts/type/AL",
            headers={"User-Agent": "SendaVerdeAmerica/1.3"},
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

        sombra_rows = conn.execute(
            "SELECT arista_id, valor, hora_reporte, elevacion_solar FROM reportes_sombra"
        ).fetchall()
        clima_rows = conn.execute("SELECT comercio_id, estado FROM reportes_clima").fetchall()
        agua_rows = conn.execute(
            "SELECT arista_id, direccion, lat, lon, coords_json, expira_ms FROM anegamientos_activos"
        ).fetchall()
        hist_rows = conn.execute("SELECT arista_id, conteo FROM anegamientos_historial").fetchall()

    reportes_vecinos = {r["arista_id"]: r["valor"] for r in sombra_rows}
    reportes_sombra_meta = {
        r["arista_id"]: {
            "valor": r["valor"],
            "hora": r["hora_reporte"] or "",
            "elevacion": r["elevacion_solar"] if r["elevacion_solar"] is not None else 45.0,
        }
        for r in sombra_rows
    }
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
        "reportesSombraMeta": reportes_sombra_meta,
        "reportesClimaComercios": reportes_clima,
        "reportesAnegamientosActivos": activos,
        "historialAnegamientos": historial,
    }


@app.post("/api/reportes/agua")
@limiter.limit("6/minute")
def reportar_agua(
    request: Request,
    payload: ReporteAguaIn,
    email_autor: str = Depends(exigir_vecino_autenticado),
):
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
                email_autor,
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
def confirmar_anegamiento(
    request: Request,
    arista_id: str,
    email_autor: str = Depends(exigir_vecino_autenticado),
):
    if not ID_REGEX.match(arista_id):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="ID inválido")

    nuevo_expira = int(time.time() * 1000) + DURACION_ANEGAMIENTO_MS
    with get_db() as conn:
        cur = conn.execute(
            "UPDATE anegamientos_activos SET expira_ms = ?, autor = ? WHERE arista_id = ?",
            (nuevo_expira, email_autor, arista_id),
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
def marcar_bajo_agua(
    request: Request,
    arista_id: str,
    email_autor: str = Depends(exigir_vecino_autenticado),
):
    if not ID_REGEX.match(arista_id):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="ID inválido")

    with get_db() as conn:
        conn.execute("DELETE FROM anegamientos_activos WHERE arista_id = ?", (arista_id,))
    return {"ok": True}


@app.post("/api/reportes/clima")
@limiter.limit("8/minute")
def reportar_clima(
    request: Request,
    payload: ReporteClimaIn,
    email_autor: str = Depends(exigir_vecino_autenticado),
):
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
            (payload.comercio_id, payload.estado, email_autor, ahora_ms),
        )
    return {"ok": True}


@app.post("/api/reportes/sombra")
@limiter.limit("8/minute")
def reportar_sombra(
    request: Request,
    payload: ReporteSombraIn,
    email_autor: str = Depends(exigir_vecino_autenticado),
):
    ahora_ms = int(time.time() * 1000)
    dt_local = datetime.now(TZ_AR)
    hora_str = dt_local.strftime("%H:%M")

    info_arista = ARISTAS_VALIDAS.get(payload.arista_id, {})
    azimut_calle = float(info_arista.get("az", 0.0))

    copa_ajustada, elevacion_actual = despejar_densidad_copa_base(
        payload.valor, azimut_calle, dt_local
    )

    with get_db() as conn:
        conn.execute(
            """
            INSERT INTO reportes_sombra (arista_id, valor, autor, actualizado_ms, hora_reporte, elevacion_solar)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(arista_id) DO UPDATE SET
                valor = excluded.valor,
                autor = excluded.autor,
                actualizado_ms = excluded.actualizado_ms,
                hora_reporte = excluded.hora_reporte,
                elevacion_solar = excluded.elevacion_solar
            """,
            (payload.arista_id, copa_ajustada, email_autor, ahora_ms, hora_str, elevacion_actual),
        )
    return {
        "ok": True,
        "copa_base": copa_ajustada,
        "hora_reporte": hora_str,
        "elevacion_solar": elevacion_actual,
    }