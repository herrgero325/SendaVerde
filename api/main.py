import base64
import hashlib
import hmac
import json
import math
import os
import re
import secrets
import smtplib
import sqlite3
import ssl
import time
import urllib.error
import urllib.request
from contextlib import contextmanager
from datetime import datetime
from email.message import EmailMessage
from pathlib import Path
from typing import Literal, Optional
from zoneinfo import ZoneInfo

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request, status
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, field_validator
from slowapi import Limiter, _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address

try:
    import psycopg
    from psycopg.rows import dict_row
except ImportError:
    psycopg = None
    dict_row = None

BASE_DIR = Path(__file__).resolve().parent
ROOT_DIR = BASE_DIR.parent
DATABASE_URL = os.getenv("DATABASE_URL", "").strip()
USE_POSTGRES = bool(DATABASE_URL)

DB_PATH = Path(os.getenv("SENDAVERDE_DB_PATH", str(BASE_DIR / "sendaverde.db")))
SECRET_FILE = DB_PATH.parent / ".jwt_secret"
GRAFO_PATH = ROOT_DIR / "web" / "grafo_america.json"
COMERCIOS_PATH = ROOT_DIR / "web" / "comercios.json"

BREVO_API_KEY = os.getenv("BREVO_API_KEY", "").strip()
BREVO_SENDER_EMAIL = os.getenv("BREVO_SENDER_EMAIL", "").strip()
SMTP_USER = os.getenv("SMTP_USER", "").strip()
SMTP_APP_PASSWORD = os.getenv("SMTP_APP_PASSWORD", "").replace(" ", "").strip()
RESEND_API_KEY = os.getenv("RESEND_API_KEY", "").strip()
RESEND_FROM_EMAIL = os.getenv("RESEND_FROM_EMAIL", "SendaVerde América <onboarding@resend.dev>").strip()
ADMIN_KEY = os.getenv("SENDAVERDE_ADMIN_KEY", "").strip()
TRUST_PROXY_HEADERS = os.getenv("TRUST_PROXY_HEADERS", "false").strip().lower() in ("1", "true", "yes")
VERIFY_SMN_SSL = os.getenv("VERIFY_SMN_SSL", "true").strip().lower() in ("1", "true", "yes")
LOG_PROXY_IPS = os.getenv("LOG_PROXY_IPS", "false").strip().lower() in ("1", "true", "yes")

TZ_AR = ZoneInfo("America/Argentina/Buenos_Aires")
TOKEN_TTL_SEC = 30 * 24 * 3600           # 30 días
OTP_TTL_MS = 15 * 60 * 1000              # 15 minutos
MAX_OTP_INTENTOS = 5
MAX_OTP_REENVIOS_HORA = 5
VENTANA_REENVIO_OTP_MS = 3600 * 1000
UMBRAL_BACKOFF_LOGIN = 5
PBKDF2_ITERATIONS = 600_000
DURACION_ANEGAMIENTO_MS = 30 * 60 * 1000
MAX_VIDA_ANEGAMIENTO_MS = 3 * 3600 * 1000
MARGEN_PURGA_MS = 15 * 60 * 1000
VENTANA_DEDUP_HISTORIAL_MS = 6 * 3600 * 1000
RADIO_CONFIRMACION_METROS = 15.0
MIN_VECINOS_CONFIRMACION = 2

NivelAgua = Literal[
    "no_se_cruza_a_pie",
    "cubre_el_cordon",
    "pasa_el_tobillo",
    "no_pasa_un_auto",
]

ETIQUETAS_NIVEL_AGUA: dict[str, str] = {
    "no_se_cruza_a_pie": "No se cruza a pie",
    "cubre_el_cordon": "Cubre el cordón",
    "pasa_el_tobillo": "Pasa el tobillo",
    "no_pasa_un_auto": "No pasa un auto",
}

SEVERIDAD_NIVEL_AGUA: dict[str, int] = {
    "no_se_cruza_a_pie": 1,
    "cubre_el_cordon": 2,
    "pasa_el_tobillo": 3,
    "no_pasa_un_auto": 4,
}

BOUNDS_AMERICA = {
    "min_lat": -35.53,
    "max_lat": -35.45,
    "min_lon": -63.03,
    "max_lon": -62.92,
}

ARISTAS_VALIDAS: dict[str, dict] = {}
COMERCIOS_VALIDOS: set[str] = set()

EMAIL_REGEX = re.compile(r"^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$")
USERNAME_REGEX = re.compile(r"^[a-zA-Z0-9_.-]{3,24}$")
ID_REGEX = re.compile(r"^[a-zA-Z0-9_.:-]{1,80}$")
OTP_REGEX = re.compile(r"^\d{6}$")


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


MASTER_SECRET = obtener_clave_secreta()
OTP_SECRET_KEY = hmac.new(MASTER_SECRET, b"sendaverde:otp:v1", hashlib.sha256).digest()
JWT_SECRET_KEY = hmac.new(MASTER_SECRET, b"sendaverde:jwt:v1", hashlib.sha256).digest()


class DBAdapter:
    """Adaptador unificado que traduce consultas entre PostgreSQL (Neon) y SQLite local."""

    def __init__(self, conn, is_pg: bool):
        self.conn = conn
        self.is_pg = is_pg

    def _adapt_sql(self, sql: str) -> str:
        if self.is_pg:
            return sql.replace("?", "%s")
        return sql

    def execute(self, sql: str, params: tuple = ()):
        adapted = self._adapt_sql(sql)
        if self.is_pg:
            cur = self.conn.cursor()
            cur.execute(adapted, params)
            return cur
        return self.conn.execute(adapted, params)

    def commit(self) -> None:
        self.conn.commit()


@contextmanager
def get_db():
    if USE_POSTGRES:
        if psycopg is None:
            raise RuntimeError("Falta instalar psycopg[binary] para conectar con DATABASE_URL.")
        conn = psycopg.connect(DATABASE_URL, row_factory=dict_row)
        try:
            yield DBAdapter(conn, is_pg=True)
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()
    else:
        conn = sqlite3.connect(DB_PATH, timeout=10)
        conn.row_factory = sqlite3.Row
        try:
            yield DBAdapter(conn, is_pg=False)
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()


def hashear_password(password: str, salt_hex: Optional[str] = None) -> tuple[str, str]:
    salt = bytes.fromhex(salt_hex) if salt_hex else secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, PBKDF2_ITERATIONS)
    return dk.hex(), salt.hex()


def verificar_password(password: str, hash_guardado: str, salt_hex: str) -> bool:
    dk_hex, _ = hashear_password(password, salt_hex)
    return hmac.compare_digest(dk_hex, hash_guardado)


def hashear_otp(email: str, codigo: str) -> str:
    msg = f"{email.lower()}:{codigo}".encode("utf-8")
    return hmac.new(OTP_SECRET_KEY, msg, hashlib.sha256).hexdigest()


def construir_html_otp(username: str, codigo: str) -> str:
    return f"""
    <div style="font-family:system-ui,-apple-system,sans-serif;max-width:460px;margin:0 auto;padding:20px;background:#0f172a;color:#f8fafc;border-radius:14px;">
      <h2 style="margin:0 0 8px;color:#34d399;">SendaVerde · América</h2>
      <p style="margin:0 0 14px;color:#cbd5e1;font-size:14px;">
        Hola <strong>{username}</strong>, usá este código para verificar tu cuenta de vecino y habilitar tus reportes en el mapa:
      </p>
      <div style="background:#1e293b;border:1px solid #34d399;border-radius:10px;padding:14px;text-align:center;font-size:28px;font-weight:800;letter-spacing:6px;color:#ffffff;">
        {codigo}
      </div>
      <p style="margin:14px 0 0;color:#94a3b8;font-size:12px;">
        El código vence en 15 minutos. Si no creaste esta cuenta, ignorá este correo.
      </p>
    </div>
    """


def enviar_codigo_verificacion(email_destino: str, username: str, codigo: str) -> None:
    html_body = construir_html_otp(username, codigo)
    texto_plano = (
        f"Hola {username}, tu código de verificación de SendaVerde América es: {codigo}. Vence en 15 minutos."
    )
    asunto = f"{codigo} es tu código de verificación · SendaVerde América"

    if BREVO_API_KEY and BREVO_SENDER_EMAIL:
        payload = json.dumps(
            {
                "sender": {"name": "SendaVerde América", "email": BREVO_SENDER_EMAIL},
                "to": [{"email": email_destino, "name": username}],
                "subject": asunto,
                "htmlContent": html_body,
                "textContent": texto_plano,
            }
        ).encode("utf-8")

        req = urllib.request.Request(
            "https://api.brevo.com/v3/smtp/email",
            data=payload,
            method="POST",
            headers={
                "accept": "application/json",
                "api-key": BREVO_API_KEY,
                "content-type": "application/json",
                "User-Agent": "SendaVerdeAmerica/1.9.4",
            },
        )

        try:
            with urllib.request.urlopen(req, timeout=12) as resp:
                if resp.status not in (200, 201, 202):
                    raise HTTPException(status_code=502, detail="No se pudo entregar el correo vía Brevo.")
            return
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8", errors="ignore")
            raise HTTPException(
                status_code=502,
                detail=f"Error de Brevo ({e.code}): {err_body[:160]}",
            ) from e
        except Exception as e:
            raise HTTPException(
                status_code=502,
                detail="Error de red al conectar con Brevo API. Intentá de nuevo en unos segundos.",
            ) from e

    if SMTP_USER and SMTP_APP_PASSWORD:
        msg = EmailMessage()
        msg["Subject"] = asunto
        msg["From"] = f"SendaVerde América <{SMTP_USER}>"
        msg["To"] = email_destino
        msg.set_content(texto_plano)
        msg.add_alternative(html_body, subtype="html")

        try:
            ctx = ssl.create_default_context()
            with smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=12, context=ctx) as server:
                server.login(SMTP_USER, SMTP_APP_PASSWORD)
                server.send_message(msg)
            return
        except smtplib.SMTPAuthenticationError as e:
            raise HTTPException(
                status_code=502,
                detail="Error de autenticación con Gmail SMTP. Revisá SMTP_USER y SMTP_APP_PASSWORD en Render.",
            ) from e
        except Exception as e:
            raise HTTPException(
                status_code=502,
                detail="No se pudo enviar el correo vía Gmail SMTP. Intentá de nuevo en unos segundos.",
            ) from e

    if RESEND_API_KEY:
        payload = json.dumps(
            {
                "from": RESEND_FROM_EMAIL,
                "to": [email_destino],
                "subject": asunto,
                "html": html_body,
            }
        ).encode("utf-8")

        req = urllib.request.Request(
            "https://api.resend.com/emails",
            data=payload,
            method="POST",
            headers={
                "Authorization": f"Bearer {RESEND_API_KEY}",
                "Content-Type": "application/json",
                "User-Agent": "SendaVerdeAmerica/1.9.4",
            },
        )

        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                if resp.status not in (200, 201):
                    raise HTTPException(status_code=502, detail="No se pudo enviar el correo de verificación.")
            return
        except urllib.error.HTTPError as e:
            raise HTTPException(
                status_code=502,
                detail=f"Error al enviar el código por correo ({e.code}). Revisá el remitente configurado.",
            ) from e
        except Exception as e:
            raise HTTPException(
                status_code=502,
                detail="Error de red al conectar con el proveedor de correo.",
            ) from e

    raise HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail="El servidor aún no tiene configurado BREVO_API_KEY / BREVO_SENDER_EMAIL.",
    )


def crear_token_vecino(email: str, username: str) -> str:
    payload = {
        "sub": email,
        "usr": username,
        "exp": int(time.time()) + TOKEN_TTL_SEC,
        "nonce": secrets.token_hex(8),
    }
    raw = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    b64 = base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")
    sig = hmac.new(JWT_SECRET_KEY, b64.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{b64}.{sig}"


def verificar_token_vecino(token: str) -> Optional[dict]:
    try:
        parts = token.strip().split(".")
        if len(parts) != 2:
            return None
        b64, sig = parts
        expected_sig = hmac.new(JWT_SECRET_KEY, b64.encode("ascii"), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(sig, expected_sig):
            return None
        padding = "=" * (-len(b64) % 4)
        payload = json.loads(base64.urlsafe_b64decode(b64 + padding).decode("utf-8"))
        if int(payload.get("exp", 0)) < int(time.time()):
            return None
        email = str(payload.get("sub", "")).strip().lower()
        username = str(payload.get("usr", "")).strip()
        if not EMAIL_REGEX.match(email):
            return None
        return {"email": email, "username": username or email.split("@")[0]}
    except Exception:
        return None


def cargar_catalogos_urbanos() -> None:
    ARISTAS_VALIDAS.clear()
    COMERCIOS_VALIDOS.clear()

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
    if not USE_POSTGRES:
        DB_PATH.parent.mkdir(parents=True, exist_ok=True)

    pk_auto = "SERIAL PRIMARY KEY" if USE_POSTGRES else "INTEGER PRIMARY KEY AUTOINCREMENT"
    bigint_type = "BIGINT" if USE_POSTGRES else "INTEGER"

    with get_db() as db:
        if not USE_POSTGRES:
            db.execute("PRAGMA journal_mode=WAL;")

        db.execute(
            f"""
            CREATE TABLE IF NOT EXISTS usuarios (
                email TEXT PRIMARY KEY,
                username TEXT DEFAULT '',
                password_hash TEXT NOT NULL,
                salt TEXT NOT NULL,
                verificado INTEGER NOT NULL DEFAULT 0,
                otp_hash TEXT DEFAULT '',
                otp_expira_ms {bigint_type} DEFAULT 0,
                otp_intentos INTEGER NOT NULL DEFAULT 0,
                otp_reenvios INTEGER NOT NULL DEFAULT 0,
                otp_reenvio_ventana_ms {bigint_type} DEFAULT 0,
                login_fallos INTEGER NOT NULL DEFAULT 0,
                login_bloqueo_ms {bigint_type} DEFAULT 0,
                creado_ms {bigint_type} NOT NULL
            )
            """
        )

        if USE_POSTGRES:
            db.execute("ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS otp_intentos INTEGER NOT NULL DEFAULT 0")
            db.execute("ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS otp_reenvios INTEGER NOT NULL DEFAULT 0")
            db.execute("ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS otp_reenvio_ventana_ms BIGINT DEFAULT 0")
            db.execute("ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS login_fallos INTEGER NOT NULL DEFAULT 0")
            db.execute("ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS login_bloqueo_ms BIGINT DEFAULT 0")
        else:
            cols = [r["name"] for r in db.execute("PRAGMA table_info(usuarios)").fetchall()]
            if "otp_intentos" not in cols:
                db.execute("ALTER TABLE usuarios ADD COLUMN otp_intentos INTEGER NOT NULL DEFAULT 0")
            if "otp_reenvios" not in cols:
                db.execute("ALTER TABLE usuarios ADD COLUMN otp_reenvios INTEGER NOT NULL DEFAULT 0")
            if "otp_reenvio_ventana_ms" not in cols:
                db.execute("ALTER TABLE usuarios ADD COLUMN otp_reenvio_ventana_ms INTEGER DEFAULT 0")
            if "login_fallos" not in cols:
                db.execute("ALTER TABLE usuarios ADD COLUMN login_fallos INTEGER NOT NULL DEFAULT 0")
            if "login_bloqueo_ms" not in cols:
                db.execute("ALTER TABLE usuarios ADD COLUMN login_bloqueo_ms INTEGER DEFAULT 0")

        db.execute(
            f"""
            CREATE TABLE IF NOT EXISTS reportes_sombra (
                arista_id TEXT PRIMARY KEY,
                valor REAL NOT NULL,
                autor TEXT NOT NULL,
                actualizado_ms {bigint_type} NOT NULL,
                hora_reporte TEXT DEFAULT '',
                elevacion_solar REAL DEFAULT 45.0
            )
            """
        )

        db.execute(
            f"""
            CREATE TABLE IF NOT EXISTS votos_sombra_vecinos (
                arista_id TEXT NOT NULL,
                email TEXT NOT NULL,
                copa_base REAL NOT NULL,
                peso_voto REAL NOT NULL DEFAULT 1.0,
                actualizado_ms {bigint_type} NOT NULL,
                PRIMARY KEY (arista_id, email)
            )
            """
        )

        if USE_POSTGRES:
            db.execute("ALTER TABLE votos_sombra_vecinos ADD COLUMN IF NOT EXISTS peso_voto REAL NOT NULL DEFAULT 1.0")
        else:
            cols_v = [r["name"] for r in db.execute("PRAGMA table_info(votos_sombra_vecinos)").fetchall()]
            if "peso_voto" not in cols_v:
                db.execute("ALTER TABLE votos_sombra_vecinos ADD COLUMN peso_voto REAL NOT NULL DEFAULT 1.0")

        db.execute(
            f"""
            CREATE TABLE IF NOT EXISTS reportes_clima (
                comercio_id TEXT PRIMARY KEY,
                estado TEXT NOT NULL,
                autor TEXT NOT NULL,
                actualizado_ms {bigint_type} NOT NULL
            )
            """
        )

        db.execute(
            f"""
            CREATE TABLE IF NOT EXISTS anegamientos_activos (
                arista_id TEXT PRIMARY KEY,
                direccion TEXT NOT NULL,
                lat REAL NOT NULL,
                lon REAL NOT NULL,
                coords_json TEXT NOT NULL,
                autor TEXT NOT NULL,
                nivel_agua TEXT NOT NULL DEFAULT 'cubre_el_cordon',
                expira_ms {bigint_type} NOT NULL,
                max_expira_ms {bigint_type} DEFAULT 0
            )
            """
        )

        if USE_POSTGRES:
            db.execute("ALTER TABLE anegamientos_activos ADD COLUMN IF NOT EXISTS max_expira_ms BIGINT DEFAULT 0")
            db.execute("ALTER TABLE anegamientos_activos ADD COLUMN IF NOT EXISTS nivel_agua TEXT NOT NULL DEFAULT 'cubre_el_cordon'")
        else:
            cols_a = [r["name"] for r in db.execute("PRAGMA table_info(anegamientos_activos)").fetchall()]
            if "max_expira_ms" not in cols_a:
                db.execute("ALTER TABLE anegamientos_activos ADD COLUMN max_expira_ms INTEGER DEFAULT 0")
            if "nivel_agua" not in cols_a:
                db.execute("ALTER TABLE anegamientos_activos ADD COLUMN nivel_agua TEXT NOT NULL DEFAULT 'cubre_el_cordon'")

        db.execute(
            f"""
            CREATE TABLE IF NOT EXISTS anegamientos_historial (
                arista_id TEXT PRIMARY KEY,
                conteo INTEGER NOT NULL DEFAULT 1,
                ultimo_evento_ms {bigint_type} DEFAULT 0
            )
            """
        )

        db.execute(
            f"""
            CREATE TABLE IF NOT EXISTS anegamientos_eventos (
                id {pk_auto},
                arista_id TEXT NOT NULL,
                email TEXT NOT NULL,
                lat REAL DEFAULT 0.0,
                lon REAL DEFAULT 0.0,
                direccion TEXT DEFAULT '',
                nivel_agua TEXT NOT NULL DEFAULT 'cubre_el_cordon',
                timestamp_ms {bigint_type} NOT NULL
            )
            """
        )

        if USE_POSTGRES:
            db.execute("ALTER TABLE anegamientos_eventos ADD COLUMN IF NOT EXISTS lat DOUBLE PRECISION DEFAULT 0.0")
            db.execute("ALTER TABLE anegamientos_eventos ADD COLUMN IF NOT EXISTS lon DOUBLE PRECISION DEFAULT 0.0")
            db.execute("ALTER TABLE anegamientos_eventos ADD COLUMN IF NOT EXISTS direccion TEXT DEFAULT ''")
            db.execute("ALTER TABLE anegamientos_eventos ADD COLUMN IF NOT EXISTS nivel_agua TEXT NOT NULL DEFAULT 'cubre_el_cordon'")
        else:
            cols_e = [r["name"] for r in db.execute("PRAGMA table_info(anegamientos_eventos)").fetchall()]
            if "lat" not in cols_e:
                db.execute("ALTER TABLE anegamientos_eventos ADD COLUMN lat REAL DEFAULT 0.0")
            if "lon" not in cols_e:
                db.execute("ALTER TABLE anegamientos_eventos ADD COLUMN lon REAL DEFAULT 0.0")
            if "direccion" not in cols_e:
                db.execute("ALTER TABLE anegamientos_eventos ADD COLUMN direccion TEXT DEFAULT ''")
            if "nivel_agua" not in cols_e:
                db.execute("ALTER TABLE anegamientos_eventos ADD COLUMN nivel_agua TEXT NOT NULL DEFAULT 'cubre_el_cordon'")

        db.execute(
            f"""
            CREATE TABLE IF NOT EXISTS storm_events (
                id {pk_auto},
                nombre TEXT NOT NULL,
                lluvia_mm REAL NOT NULL DEFAULT 0.0,
                predijo_probable INTEGER NOT NULL DEFAULT 0,
                inundo_real INTEGER NOT NULL DEFAULT 0,
                reportes_vecinos INTEGER NOT NULL DEFAULT 0,
                reportes_confirmados INTEGER NOT NULL DEFAULT 0,
                iniciado_ms {bigint_type} NOT NULL,
                finalizado_ms {bigint_type} DEFAULT 0
            )
            """
        )

        db.execute(
            f"""
            CREATE TABLE IF NOT EXISTS logs_reportes (
                id {pk_auto},
                tipo TEXT NOT NULL,
                objetivo_id TEXT NOT NULL,
                nombre_lugar TEXT NOT NULL,
                valor_texto TEXT NOT NULL,
                usuario TEXT NOT NULL,
                email TEXT NOT NULL,
                fecha_hora_ar TEXT NOT NULL,
                timestamp_ms {bigint_type} NOT NULL
            )
            """
        )

        db.execute(
            f"""
            CREATE TABLE IF NOT EXISTS feedback_vecinos (
                id {pk_auto},
                categoria TEXT NOT NULL,
                mensaje TEXT NOT NULL,
                usuario TEXT NOT NULL,
                email TEXT NOT NULL,
                fecha_hora_ar TEXT NOT NULL,
                timestamp_ms {bigint_type} NOT NULL
            )
            """
        )


def distancia_metros(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r_tierra = 6_371_000.0
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return 2.0 * r_tierra * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))


def _normalizar_calle(calle: Optional[str]) -> str:
    if not calle:
        return ""
    return " ".join(calle.strip().lower().split())


def calcular_confirmacion_anegamiento(
    db: DBAdapter,
    *,
    arista_id: str,
    direccion: str,
    lat: float,
    lon: float,
    ahora_ms: int,
) -> tuple[str, int]:
    """
    Devuelve (estado, cantidad_vecinos_distintos) dentro de la ventana activa de 30 min.
    Requiere >= 2 usuarios distintos dentro de 15 m o en la misma calle para 'confirmado'.
    """
    cutoff_ms = ahora_ms - DURACION_ANEGAMIENTO_MS
    rows = db.execute(
        """
        SELECT email, lat, lon, direccion, arista_id
        FROM anegamientos_eventos
        WHERE timestamp_ms >= ?
        """,
        (cutoff_ms,),
    ).fetchall()

    calle_target = _normalizar_calle(direccion or ARISTAS_VALIDAS.get(arista_id, {}).get("n"))
    usuarios_distintos: set[str] = set()

    for r in rows:
        email = str(r["email"] or "").strip().lower()
        if not email:
            continue
        r_lat = float(r["lat"] or 0.0)
        r_lon = float(r["lon"] or 0.0)
        r_calle = _normalizar_calle(r["direccion"] or ARISTAS_VALIDAS.get(str(r["arista_id"] or ""), {}).get("n"))

        misma_calle = bool(calle_target and r_calle and calle_target == r_calle)
        cerca_15m = (
            r_lat != 0.0
            and r_lon != 0.0
            and distancia_metros(lat, lon, r_lat, r_lon) <= RADIO_CONFIRMACION_METROS
        )
        misma_arista = str(r["arista_id"] or "") == arista_id

        if misma_arista or misma_calle or cerca_15m:
            usuarios_distintos.add(email)

    count = len(usuarios_distintos)
    estado = "confirmado" if count >= MIN_VECINOS_CONFIRMACION else "sin_confirmar"
    return estado, count


def registrar_log_reporte(
    db: DBAdapter,
    tipo: str,
    objetivo_id: str,
    nombre_lugar: str,
    valor_texto: str,
    usuario: dict,
    ahora_ms: int,
) -> None:
    fecha_ar = datetime.fromtimestamp(ahora_ms / 1000.0, TZ_AR).strftime("%Y-%m-%d %H:%M:%S")
    db.execute(
        """
        INSERT INTO logs_reportes (tipo, objetivo_id, nombre_lugar, valor_texto, usuario, email, fecha_hora_ar, timestamp_ms)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            tipo,
            objetivo_id,
            limpiar_texto(nombre_lugar, 100),
            limpiar_texto(valor_texto, 200),
            usuario["username"],
            usuario["email"],
            fecha_ar,
            ahora_ms,
        ),
    )


def limpiar_texto(valor: str, max_len: int = 80) -> str:
    sin_tags = re.sub(r"<[^>]*>", "", valor or "")
    limpio = re.sub(r"[\x00-\x09\x0b-\x1f\x7f]", "", sin_tags).strip()
    return limpio[:max_len]


def calcular_sombra_y_frescura_unificada(
    *,
    az_deg: float,
    solar_alt_deg: float,
    base_shade: float,
    heat_retention: float,
    is_rural: bool = False,
) -> dict[str, float]:
    """Fórmula unificada de sombra y frescura compartida con shared/shared_vectors.json."""
    _ = az_deg
    if solar_alt_deg <= 0.0:
        shade = 0.0
    elif is_rural:
        shade = 0.05
    else:
        if solar_alt_deg < 25.0:
            low_sun_factor = max(0.25, min(1.0, solar_alt_deg / 25.0))
            effective_factor = 0.7 + 0.3 * low_sun_factor
        else:
            effective_factor = 1.0
        shade = max(0.0, min(1.0, base_shade * effective_factor))

    clean_heat = max(0.0, min(1.0, heat_retention))
    freshness = max(0.0, min(1.0, 0.7 * shade + 0.3 * (1.0 - clean_heat)))
    return {
        "shade": round(shade, 4),
        "freshness": round(freshness, 4),
    }


def calcular_geometria_solar_america(dt_local: datetime) -> tuple[float, float]:
    hora_decimal = dt_local.hour + dt_local.minute / 60.0 + dt_local.second / 3600.0
    dia_anio = dt_local.timetuple().tm_yday

    b_rad = (2.0 * math.pi / 365.0) * (dia_anio - 81)
    eot_min = 9.87 * math.sin(2.0 * b_rad) - 7.53 * math.cos(b_rad) - 1.5 * math.sin(b_rad)
    declinacion = 23.44 * math.sin(b_rad)

    mediodia_solar = 13.20 - (eot_min / 60.0)
    angulo_horario = (hora_decimal - mediodia_solar) * 15.0

    lat_rad = math.radians(-35.4889)
    dec_rad = math.radians(declinacion)
    ha_rad = math.radians(angulo_horario)

    sin_elev = (
        math.sin(lat_rad) * math.sin(dec_rad)
        + math.cos(lat_rad) * math.cos(dec_rad) * math.cos(ha_rad)
    )
    sin_elev = max(-1.0, min(1.0, sin_elev))
    elevacion = max(0.0, math.degrees(math.asin(sin_elev)))

    if elevacion > 0.1:
        cos_az = (math.sin(dec_rad) - math.sin(lat_rad) * sin_elev) / (
            math.cos(lat_rad) * math.cos(math.radians(elevacion))
        )
        cos_az = max(-1.0, min(1.0, cos_az))
        azimut = math.degrees(math.acos(cos_az))
        if angulo_horario > 0:
            azimut = 360.0 - azimut
    else:
        azimut = 90.0 if angulo_horario < 0 else 270.0

    return elevacion, azimut


def despejar_densidad_copa_base(
    sombra_percibida: float, azimut_calle: float, dt_local: datetime
) -> tuple[float, float, float]:
    """Devuelve (copa_base, elevacion_solar, peso_observacion) con rampa continua."""
    elevacion, azimut_sol = calcular_geometria_solar_america(dt_local)
    s_obj = max(0.05, min(0.95, sombra_percibida))

    peso = round(max(0.10, min(1.0, (elevacion - 4.0) / 12.0)), 2)

    if elevacion <= 4.0:
        return round(s_obj, 2), round(elevacion, 1), peso

    factor_elev = max(0.0, min(1.0, (elevacion - 4.0) / 8.0))
    elev_rad = math.radians(max(8.0, elevacion))
    factor_perp = abs(math.sin(math.radians(azimut_sol - azimut_calle)))

    def sombra_modelada(c: float) -> float:
        altura_copa = 3.0 + c * 9.0
        longitud_sombra = altura_copa / math.tan(elev_rad)
        bono = min(0.24, (longitud_sombra / 22.0) * factor_perp * c) * factor_elev
        return c + bono

    lo, hi = 0.05, 0.95
    for _ in range(20):
        mid = 0.5 * (lo + hi)
        if sombra_modelada(mid) < s_obj:
            lo = mid
        else:
            hi = mid

    copa = 0.5 * (lo + hi)
    return round(copa, 2), round(elevacion, 1), peso


def exigir_vecino_autenticado(authorization: Optional[str] = Header(default=None)) -> dict:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Debés iniciar sesión con tu cuenta verificada para enviar reportes.",
        )
    token = authorization[7:].strip()
    datos = verificar_token_vecino(token)
    if not datos:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Tu sesión venció o es inválida. Volvé a ingresar.",
        )
    with get_db() as db:
        row = db.execute(
            "SELECT email, username, verificado FROM usuarios WHERE email = ?",
            (datos["email"],),
        ).fetchone()
        if not row or int(row["verificado"]) != 1:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Cuenta no verificada.",
            )
        return {
            "email": row["email"],
            "username": row["username"] or datos["username"],
        }


class RegisterVecinoIn(BaseModel):
    username: str = Field(..., min_length=3, max_length=24)
    email: str = Field(..., min_length=5, max_length=100)
    password: str = Field(..., min_length=6, max_length=128)

    @field_validator("username")
    @classmethod
    def validar_username(cls, v: str) -> str:
        usr = v.strip()
        if not USERNAME_REGEX.match(usr):
            raise ValueError("El usuario debe tener 3 a 24 caracteres (letras, números, punto o guion bajo).")
        return usr

    @field_validator("email")
    @classmethod
    def validar_email(cls, v: str) -> str:
        email = v.strip().lower()
        if not EMAIL_REGEX.match(email):
            raise ValueError("Ingresá un correo electrónico válido.")
        return email


class VerifyOtpIn(BaseModel):
    email: str = Field(..., min_length=5, max_length=100)
    codigo: str = Field(..., min_length=6, max_length=6)

    @field_validator("email")
    @classmethod
    def validar_email(cls, v: str) -> str:
        email = v.strip().lower()
        if not EMAIL_REGEX.match(email):
            raise ValueError("Correo inválido.")
        return email

    @field_validator("codigo")
    @classmethod
    def validar_codigo(cls, v: str) -> str:
        cod = v.strip()
        if not OTP_REGEX.match(cod):
            raise ValueError("El código debe tener 6 dígitos numéricos.")
        return cod


class ResendOtpIn(BaseModel):
    email: str = Field(..., min_length=5, max_length=100)

    @field_validator("email")
    @classmethod
    def validar_email(cls, v: str) -> str:
        email = v.strip().lower()
        if not EMAIL_REGEX.match(email):
            raise ValueError("Correo inválido.")
        return email


class LoginVecinoIn(BaseModel):
    identificador: str = Field(..., min_length=3, max_length=100)
    password: str = Field(..., min_length=6, max_length=128)


class ReporteAguaIn(BaseModel):
    arista_id: str = Field(..., min_length=1, max_length=80)
    direccion: str = Field(..., min_length=1, max_length=80)
    lat: float
    lon: float
    nivel_agua: NivelAgua = "cubre_el_cordon"
    coords_arista: Optional[list[list[float]]] = None

    @field_validator("arista_id")
    @classmethod
    def validar_arista(cls, v: str) -> str:
        v = v.strip()
        if not ID_REGEX.match(v):
            raise ValueError("Identificador de cuadra inválido.")
        if not ARISTAS_VALIDAS:
            raise ValueError("Catálogo urbano no disponible en el servidor.")
        if v not in ARISTAS_VALIDAS:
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
        if not ARISTAS_VALIDAS:
            raise ValueError("Catálogo urbano no disponible en el servidor.")
        if v not in ARISTAS_VALIDAS:
            raise ValueError("Cuadra no registrada en América.")
        return v


class FeedbackVecinoIn(BaseModel):
    categoria: Literal["sugerencia", "error", "comentario"]
    mensaje: str = Field(..., min_length=5, max_length=500)

    @field_validator("mensaje")
    @classmethod
    def validar_mensaje(cls, v: str) -> str:
        limpio = limpiar_texto(v, 500)
        if len(limpio) < 5:
            raise ValueError("Escribí al menos 5 caracteres.")
        return limpio


class StormEventIn(BaseModel):
    nombre: str = Field(..., min_length=2, max_length=160)
    lluvia_mm: float = Field(..., ge=0.0)
    predijo_probable: bool
    inundo_real: bool
    reportes_vecinos: int = Field(default=0, ge=0)
    reportes_confirmados: int = Field(default=0, ge=0)

    @field_validator("nombre")
    @classmethod
    def validar_nombre(cls, v: str) -> str:
        limpio = limpiar_texto(v, 160)
        if not limpio:
            raise ValueError("Ingresá un nombre para la tormenta.")
        return limpio


class StormEventUpdateIn(BaseModel):
    lluvia_mm: Optional[float] = Field(default=None, ge=0.0)
    predijo_probable: Optional[bool] = None
    inundo_real: Optional[bool] = None
    reportes_vecinos: Optional[int] = Field(default=None, ge=0)
    reportes_confirmados: Optional[int] = Field(default=None, ge=0)
    finalizada: Optional[bool] = None


def obtener_ip_cliente(request: Request) -> str:
    xff = request.headers.get("X-Forwarded-For", "").strip()
    if LOG_PROXY_IPS:
        peer = request.client.host if request.client else "unknown"
        if xff:
            print(f"[ip-diag] peer={peer} xff={xff}")
    if TRUST_PROXY_HEADERS and xff:
        return xff.split(",")[-1].strip()
    return get_remote_address(request)


limiter = Limiter(key_func=obtener_ip_cliente, default_limits=["60/minute"])

app = FastAPI(
    title="SendaVerde América API",
    version="1.9.4",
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
    allow_methods=["GET", "POST", "PATCH", "OPTIONS"],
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


def _val_count(row) -> int:
    if isinstance(row, dict):
        return int(next(iter(row.values())))
    return int(row[0])


@app.get("/api/health")
@limiter.limit("30/minute")
def health_check(request: Request):
    with get_db() as db:
        total_usuarios = _val_count(db.execute("SELECT COUNT(*) FROM usuarios WHERE verificado = 1").fetchone())
        total_logs = _val_count(db.execute("SELECT COUNT(*) FROM logs_reportes").fetchone())
        total_feedback = _val_count(db.execute("SELECT COUNT(*) FROM feedback_vecinos").fetchone())

    brevo_ok = bool(BREVO_API_KEY and BREVO_SENDER_EMAIL)
    smtp_ok = bool(SMTP_USER and SMTP_APP_PASSWORD)
    proveedor = (
        "brevo_https"
        if brevo_ok
        else ("gmail_smtp" if smtp_ok else ("resend" if RESEND_API_KEY else "ninguno"))
    )

    return {
        "status": "ok",
        "base_datos": "postgresql_persistente" if USE_POSTGRES else "sqlite_local",
        "aristas_cargadas": len(ARISTAS_VALIDAS),
        "comercios_cargados": len(COMERCIOS_VALIDOS),
        "correo_configurado": bool(brevo_ok or smtp_ok or RESEND_API_KEY),
        "proveedor_correo": proveedor,
        "vecinos_verificados": total_usuarios,
        "reportes_auditados": total_logs,
        "comentarios_vecinos": total_feedback,
    }


@app.get("/api/admin/logs")
@limiter.limit("15/minute")
def ver_logs_auditoria(
    request: Request,
    key: str = Query(..., min_length=8),
    limit: int = Query(100, ge=1, le=500),
):
    if not ADMIN_KEY or not hmac.compare_digest(key.strip(), ADMIN_KEY):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Acceso denegado.")

    with get_db() as db:
        logs = [
            dict(r)
            for r in db.execute(
                "SELECT * FROM logs_reportes ORDER BY id DESC LIMIT ?", (limit,)
            ).fetchall()
        ]
        feedback = [
            dict(r)
            for r in db.execute(
                "SELECT * FROM feedback_vecinos ORDER BY id DESC LIMIT ?", (limit,)
            ).fetchall()
        ]
        zonas_anegables = []
        for r in db.execute(
            "SELECT arista_id, conteo FROM anegamientos_historial ORDER BY conteo DESC LIMIT 50"
        ).fetchall():
            aid = r["arista_id"]
            distintos_row = db.execute(
                "SELECT COUNT(DISTINCT email) FROM anegamientos_eventos WHERE arista_id = ?",
                (aid,),
            ).fetchone()
            vecinos_distintos = _val_count(distintos_row) if distintos_row else 0
            confirmada = int(r["conteo"] or 0) >= 3 and vecinos_distintos >= 2
            zonas_anegables.append(
                {
                    "arista_id": aid,
                    "calle": ARISTAS_VALIDAS.get(aid, {}).get("n", aid),
                    "episodios_acumulados": r["conteo"],
                    "vecinos_distintos": vecinos_distintos,
                    "clasificacion": "Propensa a anegamientos (confirmada)" if confirmada else "En observacion",
                }
            )

    return {
        "total_mostrados": len(logs),
        "feedback_vecinos": feedback,
        "zonas_propensas_anegamiento": zonas_anegables,
        "historial_cronologico": logs,
    }


@app.post("/api/auth/register")
@limiter.limit("5/minute")
def registrar_vecino(request: Request, payload: RegisterVecinoIn):
    ahora_ms = int(time.time() * 1000)
    codigo = f"{secrets.randbelow(1_000_000):06d}"
    otp_hash = hashear_otp(payload.email, codigo)
    otp_expira = ahora_ms + OTP_TTL_MS

    with get_db() as db:
        existente_email = db.execute(
            "SELECT email, verificado FROM usuarios WHERE email = ?",
            (payload.email,),
        ).fetchone()
        if existente_email and int(existente_email["verificado"]) == 1:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Ese correo ya está registrado y verificado. Usá 'Iniciar sesión'.",
            )

        existente_user = db.execute(
            "SELECT email FROM usuarios WHERE LOWER(username) = LOWER(?) AND email != ?",
            (payload.username, payload.email),
        ).fetchone()
        if existente_user:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Ese nombre de usuario ya está en uso. Elegí otro.",
            )

        pwd_hash, salt_hex = hashear_password(payload.password)

        enviar_codigo_verificacion(payload.email, payload.username, codigo)

        db.execute(
            """
            INSERT INTO usuarios (
                email, username, password_hash, salt, verificado,
                otp_hash, otp_expira_ms, otp_intentos, otp_reenvios, otp_reenvio_ventana_ms, creado_ms
            )
            VALUES (?, ?, ?, ?, 0, ?, ?, 0, 1, ?, ?)
            ON CONFLICT(email) DO UPDATE SET
                username = excluded.username,
                password_hash = excluded.password_hash,
                salt = excluded.salt,
                verificado = 0,
                otp_hash = excluded.otp_hash,
                otp_expira_ms = excluded.otp_expira_ms,
                otp_intentos = 0,
                otp_reenvios = 1,
                otp_reenvio_ventana_ms = excluded.otp_reenvio_ventana_ms
            """,
            (payload.email, payload.username, pwd_hash, salt_hex, otp_hash, otp_expira, ahora_ms, ahora_ms),
        )

    return {
        "ok": True,
        "requiere_verificacion": True,
        "email": payload.email,
        "username": payload.username,
    }


@app.post("/api/auth/verify-otp")
@limiter.limit("10/minute")
def verificar_otp_vecino(request: Request, payload: VerifyOtpIn):
    ahora_ms = int(time.time() * 1000)
    esperado = hashear_otp(payload.email, payload.codigo)

    with get_db() as db:
        row = db.execute(
            "SELECT email, username, verificado, otp_hash, otp_expira_ms, otp_intentos FROM usuarios WHERE email = ?",
            (payload.email,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No encontramos ese registro.")

        if int(row["verificado"]) == 1:
            return {"ok": True, "ya_verificado": True}

        if int(row["otp_intentos"] or 0) >= MAX_OTP_INTENTOS:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Superaste el límite de intentos. Tocá 'Reenviar código' para generar uno nuevo.",
            )

        if int(row["otp_expira_ms"] or 0) < ahora_ms or not (row["otp_hash"] or ""):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="El código venció. Tocá 'Reenviar código'.",
            )

        cur_inc = db.execute(
            """
            UPDATE usuarios
            SET otp_intentos = otp_intentos + 1
            WHERE email = ? AND verificado = 0 AND otp_intentos < ?
            """,
            (payload.email, MAX_OTP_INTENTOS),
        )
        if getattr(cur_inc, "rowcount", 0) == 0:
            db.commit()
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Superaste el límite de intentos. Tocá 'Reenviar código' para generar uno nuevo.",
            )

        codigo_ok = hmac.compare_digest(esperado, row["otp_hash"] or "")
        if not codigo_ok:
            db.execute(
                """
                UPDATE usuarios
                SET otp_hash = CASE WHEN otp_intentos >= ? THEN '' ELSE otp_hash END,
                    otp_expira_ms = CASE WHEN otp_intentos >= ? THEN 0 ELSE otp_expira_ms END
                WHERE email = ?
                """,
                (MAX_OTP_INTENTOS, MAX_OTP_INTENTOS, payload.email),
            )
            db.commit()
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Código incorrecto. Revisá tu correo.",
            )

        cur_ok = db.execute(
            """
            UPDATE usuarios
            SET verificado = 1, otp_hash = '', otp_expira_ms = 0, otp_intentos = 0, login_fallos = 0, login_bloqueo_ms = 0
            WHERE email = ? AND verificado = 0 AND otp_hash = ? AND otp_expira_ms >= ?
            """,
            (payload.email, row["otp_hash"], ahora_ms),
        )
        if getattr(cur_ok, "rowcount", 0) == 0:
            db.commit()
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="El código ya fue utilizado o venció.",
            )

        usr = row["username"] or payload.email.split("@")[0]

    token = crear_token_vecino(payload.email, usr)
    return {"ok": True, "email": payload.email, "username": usr, "token": token}


@app.post("/api/auth/resend-otp")
@limiter.limit("3/minute")
def reenviar_otp_vecino(request: Request, payload: ResendOtpIn):
    ahora_ms = int(time.time() * 1000)
    codigo = f"{secrets.randbelow(1_000_000):06d}"
    otp_hash = hashear_otp(payload.email, codigo)
    otp_expira = ahora_ms + OTP_TTL_MS

    with get_db() as db:
        row = db.execute(
            "SELECT email, username, verificado, otp_reenvios, otp_reenvio_ventana_ms FROM usuarios WHERE email = ?",
            (payload.email,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Correo no encontrado.")
        if int(row["verificado"]) == 1:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="La cuenta ya está verificada.")

        ventana_inicio = int(row["otp_reenvio_ventana_ms"] or 0)
        reenvios_actuales = int(row["otp_reenvios"] or 0)
        if (ahora_ms - ventana_inicio) >= VENTANA_REENVIO_OTP_MS:
            ventana_inicio = ahora_ms
            reenvios_actuales = 0

        if reenvios_actuales >= MAX_OTP_REENVIOS_HORA:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Alcanzaste el máximo de reenvíos por hora para este correo. Intentá más tarde.",
            )

        usr = row["username"] or payload.email.split("@")[0]
        enviar_codigo_verificacion(payload.email, usr, codigo)
        db.execute(
            """
            UPDATE usuarios
            SET otp_hash = ?,
                otp_expira_ms = ?,
                otp_intentos = 0,
                otp_reenvios = ?,
                otp_reenvio_ventana_ms = ?
            WHERE email = ?
            """,
            (otp_hash, otp_expira, reenvios_actuales + 1, ventana_inicio, payload.email),
        )

    return {"ok": True}


@app.post("/api/auth/login")
@limiter.limit("8/minute")
def login_vecino(request: Request, payload: LoginVecinoIn):
    ident = payload.identificador.strip()
    ahora_ms = int(time.time() * 1000)

    with get_db() as db:
        if "@" in ident:
            row = db.execute(
                "SELECT email, username, password_hash, salt, verificado, login_fallos, login_bloqueo_ms FROM usuarios WHERE email = ?",
                (ident.lower(),),
            ).fetchone()
        else:
            row = db.execute(
                "SELECT email, username, password_hash, salt, verificado, login_fallos, login_bloqueo_ms FROM usuarios WHERE LOWER(username) = LOWER(?)",
                (ident,),
            ).fetchone()

        bloqueo_actual = int(row["login_bloqueo_ms"] or 0) if row else 0
        if row and bloqueo_actual > ahora_ms:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Demasiados intentos fallidos. Esperá unos minutos antes de volver a intentar.",
            )

        if row and bloqueo_actual > 0 and bloqueo_actual <= ahora_ms:
            db.execute(
                "UPDATE usuarios SET login_fallos = 0, login_bloqueo_ms = 0 WHERE email = ?",
                (row["email"],),
            )
            db.commit()

        if not row or not verificar_password(payload.password, row["password_hash"], row["salt"]):
            if row:
                db.execute(
                    "UPDATE usuarios SET login_fallos = login_fallos + 1 WHERE email = ?",
                    (row["email"],),
                )
                actualizado = db.execute(
                    "SELECT login_fallos FROM usuarios WHERE email = ?",
                    (row["email"],),
                ).fetchone()
                fallos = int(actualizado["login_fallos"] or 1) if actualizado else 1
                if fallos >= UMBRAL_BACKOFF_LOGIN:
                    minutos_espera = min(15, 2 ** (fallos - UMBRAL_BACKOFF_LOGIN))
                    bloqueo = ahora_ms + (minutos_espera * 60 * 1000)
                    db.execute(
                        "UPDATE usuarios SET login_bloqueo_ms = ? WHERE email = ?",
                        (bloqueo, row["email"]),
                    )
                db.commit()
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Usuario/correo o contraseña incorrectos.",
            )

        if int(row["verificado"]) != 1:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"PENDIENTE_OTP:{row['email']}",
            )

        db.execute(
            "UPDATE usuarios SET login_fallos = 0, login_bloqueo_ms = 0 WHERE email = ?",
            (row["email"],),
        )

        usr = row["username"] or row["email"].split("@")[0]
        token = crear_token_vecino(row["email"], usr)
        return {"ok": True, "email": row["email"], "username": usr, "token": token}


@app.get("/api/auth/me")
@limiter.limit("30/minute")
def perfil_vecino(request: Request, usuario: dict = Depends(exigir_vecino_autenticado)):
    return {"ok": True, "email": usuario["email"], "username": usuario["username"]}


@app.post("/api/feedback")
@limiter.limit("4/minute")
def enviar_feedback_vecino(
    request: Request,
    payload: FeedbackVecinoIn,
    usuario: dict = Depends(exigir_vecino_autenticado),
):
    ahora_ms = int(time.time() * 1000)
    fecha_ar = datetime.fromtimestamp(ahora_ms / 1000.0, TZ_AR).strftime("%Y-%m-%d %H:%M:%S")
    etiquetas = {
        "sugerencia": "Sugerencia de mejora",
        "error": "Reporte de error",
        "comentario": "Comentario general",
    }

    with get_db() as db:
        db.execute(
            """
            INSERT INTO feedback_vecinos (categoria, mensaje, usuario, email, fecha_hora_ar, timestamp_ms)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                payload.categoria,
                payload.mensaje,
                usuario["username"],
                usuario["email"],
                fecha_ar,
                ahora_ms,
            ),
        )
        registrar_log_reporte(
            db,
            f"FEEDBACK_{payload.categoria.upper()}",
            payload.categoria,
            etiquetas[payload.categoria],
            payload.mensaje,
            usuario,
            ahora_ms,
        )

    return {"ok": True}


@app.get("/api/storms")
@limiter.limit("30/minute")
def listar_tormentas(request: Request):
    with get_db() as db:
        rows = db.execute("SELECT * FROM storm_events ORDER BY iniciado_ms DESC LIMIT 100").fetchall()
    return {
        "storms": [
            {
                "id": r["id"],
                "nombre": r["nombre"],
                "lluvia_mm": float(r["lluvia_mm"] or 0.0),
                "predijo_probable": bool(int(r["predijo_probable"] or 0)),
                "inundo_real": bool(int(r["inundo_real"] or 0)),
                "reportes_vecinos": int(r["reportes_vecinos"] or 0),
                "reportes_confirmados": int(r["reportes_confirmados"] or 0),
                "iniciado_ms": int(r["iniciado_ms"] or 0),
                "finalizado_ms": int(r["finalizado_ms"] or 0),
            }
            for r in rows
        ]
    }


@app.post("/api/storms", status_code=status.HTTP_201_CREATED)
@limiter.limit("10/minute")
def crear_tormenta(
    request: Request,
    payload: StormEventIn,
    usuario: dict = Depends(exigir_vecino_autenticado),
):
    ahora_ms = int(time.time() * 1000)
    with get_db() as db:
        cur = db.execute(
            """
            INSERT INTO storm_events (
                nombre, lluvia_mm, predijo_probable, inundo_real,
                reportes_vecinos, reportes_confirmados, iniciado_ms, finalizado_ms
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, 0)
            """,
            (
                payload.nombre,
                payload.lluvia_mm,
                1 if payload.predijo_probable else 0,
                1 if payload.inundo_real else 0,
                payload.reportes_vecinos,
                payload.reportes_confirmados,
                ahora_ms,
            ),
        )
        registrar_log_reporte(
            db,
            "TORMENTA_REGISTRO",
            payload.nombre,
            payload.nombre,
            f"lluvia={payload.lluvia_mm}mm, predijo_probable={payload.predijo_probable}, inundo={payload.inundo_real}",
            usuario,
            ahora_ms,
        )
        storm_id = getattr(cur, "lastrowid", None)
    return {"ok": True, "id": storm_id, "nombre": payload.nombre}


@app.patch("/api/storms/{storm_id}")
@limiter.limit("15/minute")
def actualizar_tormenta(
    request: Request,
    storm_id: int,
    payload: StormEventUpdateIn,
    usuario: dict = Depends(exigir_vecino_autenticado),
):
    ahora_ms = int(time.time() * 1000)
    with get_db() as db:
        row = db.execute("SELECT * FROM storm_events WHERE id = ?", (storm_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tormenta no encontrada.")

        lluvia_mm = payload.lluvia_mm if payload.lluvia_mm is not None else float(row["lluvia_mm"] or 0.0)
        predijo = (
            (1 if payload.predijo_probable else 0)
            if payload.predijo_probable is not None
            else int(row["predijo_probable"] or 0)
        )
        inundo = (
            (1 if payload.inundo_real else 0)
            if payload.inundo_real is not None
            else int(row["inundo_real"] or 0)
        )
        rep_vec = (
            payload.reportes_vecinos
            if payload.reportes_vecinos is not None
            else int(row["reportes_vecinos"] or 0)
        )
        rep_conf = (
            payload.reportes_confirmados
            if payload.reportes_confirmados is not None
            else int(row["reportes_confirmados"] or 0)
        )
        fin_ms = (
            ahora_ms
            if payload.finalizada
            else int(row["finalizado_ms"] or 0)
        )

        db.execute(
            """
            UPDATE storm_events
            SET lluvia_mm = ?, predijo_probable = ?, inundo_real = ?,
                reportes_vecinos = ?, reportes_confirmados = ?, finalizado_ms = ?
            WHERE id = ?
            """,
            (lluvia_mm, predijo, inundo, rep_vec, rep_conf, fin_ms, storm_id),
        )
        registrar_log_reporte(
            db,
            "TORMENTA_ACTUALIZADA",
            str(storm_id),
            row["nombre"],
            f"lluvia={lluvia_mm}mm, predijo={bool(predijo)}, inundo={bool(inundo)}",
            usuario,
            ahora_ms,
        )

    return {"ok": True, "id": storm_id}


@app.get("/api/storms/summary")
@limiter.limit("30/minute")
def resumen_tormentas(request: Request):
    with get_db() as db:
        rows = db.execute("SELECT * FROM storm_events ORDER BY iniciado_ms DESC").fetchall()

    predichas_probables = [r for r in rows if int(r["predijo_probable"] or 0) == 1]
    aciertos_inundacion = [r for r in predichas_probables if int(r["inundo_real"] or 0) == 1]
    tasa_veracidad = (
        round(len(aciertos_inundacion) / len(predichas_probables), 4)
        if predichas_probables
        else None
    )

    return {
        "total_tormentas": len(rows),
        "predichas_probables": len(predichas_probables),
        "inundadas_cuando_predijo_probable": len(aciertos_inundacion),
        "tasa_veracidad_observada": tasa_veracidad,
    }


@app.get("/api/alerta-smn")
@limiter.limit("30/minute")
def proxy_alerta_smn(request: Request):
    urls_smn = [
        "https://ws.smn.gob.ar/map_items/weather",
        "https://ws.smn.gob.ar/alerts/type/AL",
    ]
    palabras_clave = (
        "rivadavia",
        "america",
        "américa",
        "noroeste de buenos aires",
        "trenque lauquen",
        "general villegas",
        "carlos tejedor",
        "pellegrini",
    )
    ssl_ctx = ssl.create_default_context() if VERIFY_SMN_SSL else ssl._create_unverified_context()

    for url in urls_smn:
        try:
            req = urllib.request.Request(
                url,
                headers={"User-Agent": "SendaVerdeAmerica/1.9.4"},
            )
            with urllib.request.urlopen(req, timeout=6, context=ssl_ctx) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                items = data if isinstance(data, list) else data.get("alerts", [])
                filtradas = [
                    al
                    for al in items
                    if any(k in json.dumps(al, ensure_ascii=False).lower() for k in palabras_clave)
                ]
                if filtradas:
                    return filtradas
        except Exception:
            continue

    return []


@app.get("/api/estado")
@limiter.limit("60/minute")
def obtener_estado(request: Request):
    ahora_ms = int(time.time() * 1000)
    limite_limpieza = ahora_ms - MARGEN_PURGA_MS

    with get_db() as db:
        db.execute("DELETE FROM anegamientos_activos WHERE expira_ms < ?", (limite_limpieza,))

        sombra_rows = db.execute(
            "SELECT arista_id, valor, hora_reporte, elevacion_solar FROM reportes_sombra"
        ).fetchall()
        clima_rows = db.execute("SELECT comercio_id, estado FROM reportes_clima").fetchall()
        agua_rows = db.execute(
            "SELECT arista_id, direccion, lat, lon, coords_json, nivel_agua, expira_ms FROM anegamientos_activos WHERE expira_ms > ?",
            (ahora_ms,),
        ).fetchall()
        hist_rows = db.execute("SELECT arista_id, conteo FROM anegamientos_historial").fetchall()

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
            nivel = r["nivel_agua"] if r["nivel_agua"] in ETIQUETAS_NIVEL_AGUA else "cubre_el_cordon"
            estado_conf, n_vecinos = calcular_confirmacion_anegamiento(
                db,
                arista_id=r["arista_id"],
                direccion=r["direccion"],
                lat=float(r["lat"]),
                lon=float(r["lon"]),
                ahora_ms=ahora_ms,
            )
            activos.append(
                {
                    "aristaId": r["arista_id"],
                    "direccion": r["direccion"],
                    "lat": r["lat"],
                    "lon": r["lon"],
                    "coordsArista": coords,
                    "nivelAgua": nivel,
                    "nivelAguaLabel": ETIQUETAS_NIVEL_AGUA[nivel],
                    "estadoConfirmacion": estado_conf,
                    "confirmaciones": n_vecinos,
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
    usuario: dict = Depends(exigir_vecino_autenticado),
):
    ahora_ms = int(time.time() * 1000)
    nueva_expira = ahora_ms + DURACION_ANEGAMIENTO_MS
    nuevo_max_expira = ahora_ms + MAX_VIDA_ANEGAMIENTO_MS

    info_oficial = ARISTAS_VALIDAS.get(payload.arista_id)
    coords_seguras = info_oficial["c"] if info_oficial and info_oficial["c"] else []

    with get_db() as db:
        existente = db.execute(
            "SELECT expira_ms, max_expira_ms FROM anegamientos_activos WHERE arista_id = ?",
            (payload.arista_id,),
        ).fetchone()

        episodio_ya_activo = bool(existente and int(existente["expira_ms"] or 0) > ahora_ms)

        if episodio_ya_activo:
            tope_actual = int(existente["max_expira_ms"] or 0)
            if tope_actual <= ahora_ms:
                tope_actual = nuevo_max_expira
            expira_final = min(nueva_expira, tope_actual)
            max_expira_final = tope_actual
        else:
            expira_final = nueva_expira
            max_expira_final = nuevo_max_expira

        db.execute(
            """
            INSERT INTO anegamientos_activos (
                arista_id, direccion, lat, lon, coords_json, autor, nivel_agua, expira_ms, max_expira_ms
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(arista_id) DO UPDATE SET
                direccion = excluded.direccion,
                lat = excluded.lat,
                lon = excluded.lon,
                coords_json = excluded.coords_json,
                autor = excluded.autor,
                nivel_agua = excluded.nivel_agua,
                expira_ms = excluded.expira_ms,
                max_expira_ms = excluded.max_expira_ms
            """,
            (
                payload.arista_id,
                payload.direccion,
                payload.lat,
                payload.lon,
                json.dumps(coords_seguras),
                usuario["username"],
                payload.nivel_agua,
                expira_final,
                max_expira_final,
            ),
        )

        db.execute(
            """
            INSERT INTO anegamientos_eventos (arista_id, email, lat, lon, direccion, nivel_agua, timestamp_ms)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                payload.arista_id,
                usuario["email"],
                payload.lat,
                payload.lon,
                payload.direccion,
                payload.nivel_agua,
                ahora_ms,
            ),
        )

        estado_conf, n_vecinos = calcular_confirmacion_anegamiento(
            db,
            arista_id=payload.arista_id,
            direccion=payload.direccion,
            lat=payload.lat,
            lon=payload.lon,
            ahora_ms=ahora_ms,
        )

        if not episodio_ya_activo:
            hist_row = db.execute(
                "SELECT conteo, ultimo_evento_ms FROM anegamientos_historial WHERE arista_id = ?",
                (payload.arista_id,),
            ).fetchone()

            if not hist_row:
                db.execute(
                    "INSERT INTO anegamientos_historial (arista_id, conteo, ultimo_evento_ms) VALUES (?, 1, ?)",
                    (payload.arista_id, ahora_ms),
                )
            elif (ahora_ms - int(hist_row["ultimo_evento_ms"] or 0)) >= VENTANA_DEDUP_HISTORIAL_MS:
                db.execute(
                    "UPDATE anegamientos_historial SET conteo = conteo + 1, ultimo_evento_ms = ? WHERE arista_id = ?",
                    (ahora_ms, payload.arista_id),
                )

        registrar_log_reporte(
            db,
            "ANEGAMIENTO_NUEVO",
            payload.arista_id,
            payload.direccion,
            f"Nivel: {ETIQUETAS_NIVEL_AGUA[payload.nivel_agua]} · Estado: {estado_conf} ({n_vecinos} vecinos)",
            usuario,
            ahora_ms,
        )

    return {
        "ok": True,
        "expira": expira_final,
        "nivelAgua": payload.nivel_agua,
        "nivelAguaLabel": ETIQUETAS_NIVEL_AGUA[payload.nivel_agua],
        "estadoConfirmacion": estado_conf,
        "confirmaciones": n_vecinos,
    }


@app.post("/api/anegamientos/{arista_id}/confirmar")
@limiter.limit("10/minute")
def confirmar_anegamiento(
    request: Request,
    arista_id: str,
    usuario: dict = Depends(exigir_vecino_autenticado),
):
    if not ID_REGEX.match(arista_id):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="ID inválido")

    ahora_ms = int(time.time() * 1000)
    with get_db() as db:
        row_act = db.execute(
            "SELECT direccion, lat, lon, nivel_agua, autor, expira_ms, max_expira_ms FROM anegamientos_activos WHERE arista_id = ?",
            (arista_id,),
        ).fetchone()
        if not row_act or int(row_act["expira_ms"] or 0) <= ahora_ms:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Reporte activo no encontrado")

        if row_act["autor"] == usuario["username"]:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Otro vecino debe confirmar el reporte para extenderlo.",
            )

        tope_vida = int(row_act["max_expira_ms"] or 0)
        if tope_vida <= 0:
            tope_vida = int(row_act["expira_ms"] or ahora_ms) + (MAX_VIDA_ANEGAMIENTO_MS - DURACION_ANEGAMIENTO_MS)

        nuevo_expira = min(ahora_ms + DURACION_ANEGAMIENTO_MS, tope_vida)
        if nuevo_expira <= int(row_act["expira_ms"] or 0):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Este anegamiento ya alcanzó el tiempo máximo de confirmación continua.",
            )

        db.execute(
            "UPDATE anegamientos_activos SET expira_ms = ?, autor = ? WHERE arista_id = ?",
            (nuevo_expira, usuario["username"], arista_id),
        )
        db.execute(
            """
            INSERT INTO anegamientos_eventos (arista_id, email, lat, lon, direccion, nivel_agua, timestamp_ms)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                arista_id,
                usuario["email"],
                float(row_act["lat"] or 0.0),
                float(row_act["lon"] or 0.0),
                row_act["direccion"],
                row_act["nivel_agua"] or "cubre_el_cordon",
                ahora_ms,
            ),
        )

        estado_conf, n_vecinos = calcular_confirmacion_anegamiento(
            db,
            arista_id=arista_id,
            direccion=row_act["direccion"],
            lat=float(row_act["lat"] or 0.0),
            lon=float(row_act["lon"] or 0.0),
            ahora_ms=ahora_ms,
        )

        registrar_log_reporte(
            db,
            "ANEGAMIENTO_CONFIRMADO",
            arista_id,
            row_act["direccion"],
            f"Reconfirmado (+30 min) · Estado: {estado_conf} ({n_vecinos} vecinos)",
            usuario,
            ahora_ms,
        )
    return {
        "ok": True,
        "expira": nuevo_expira,
        "estadoConfirmacion": estado_conf,
        "confirmaciones": n_vecinos,
    }


@app.post("/api/anegamientos/{arista_id}/bajo")
@limiter.limit("10/minute")
def marcar_bajo_agua(
    request: Request,
    arista_id: str,
    usuario: dict = Depends(exigir_vecino_autenticado),
):
    if not ID_REGEX.match(arista_id):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="ID inválido")

    ahora_ms = int(time.time() * 1000)
    with get_db() as db:
        row_act = db.execute(
            "SELECT direccion FROM anegamientos_activos WHERE arista_id = ?",
            (arista_id,),
        ).fetchone()
        nombre_calle = row_act["direccion"] if row_act else ARISTAS_VALIDAS.get(arista_id, {}).get("n", arista_id)
        db.execute("DELETE FROM anegamientos_activos WHERE arista_id = ?", (arista_id,))
        registrar_log_reporte(
            db,
            "ANEGAMIENTO_BAJO",
            arista_id,
            nombre_calle,
            "Agua drenada / calle despejada",
            usuario,
            ahora_ms,
        )
    return {"ok": True}


@app.post("/api/reportes/clima")
@limiter.limit("8/minute")
def reportar_clima(
    request: Request,
    payload: ReporteClimaIn,
    usuario: dict = Depends(exigir_vecino_autenticado),
):
    ahora_ms = int(time.time() * 1000)
    with get_db() as db:
        db.execute(
            """
            INSERT INTO reportes_clima (comercio_id, estado, autor, actualizado_ms)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(comercio_id) DO UPDATE SET
                estado = excluded.estado,
                autor = excluded.autor,
                actualizado_ms = excluded.actualizado_ms
            """,
            (payload.comercio_id, payload.estado, usuario["username"], ahora_ms),
        )
        registrar_log_reporte(
            db,
            "CLIMA_COMERCIO",
            payload.comercio_id,
            payload.comercio_id,
            f"Climatizado: {payload.estado}",
            usuario,
            ahora_ms,
        )
    return {"ok": True}


@app.post("/api/reportes/sombra")
@limiter.limit("8/minute")
def reportar_sombra(
    request: Request,
    payload: ReporteSombraIn,
    usuario: dict = Depends(exigir_vecino_autenticado),
):
    ahora_ms = int(time.time() * 1000)
    dt_local = datetime.now(TZ_AR)
    hora_str = dt_local.strftime("%H:%M")

    info_arista = ARISTAS_VALIDAS.get(payload.arista_id, {})
    azimut_calle = float(info_arista.get("az", 0.0))
    copa_satelital_base = float(info_arista.get("s", 0.5))
    nombre_calle = info_arista.get("n", payload.arista_id)

    copa_vecino, elevacion_actual, peso_voto = despejar_densidad_copa_base(
        payload.valor, azimut_calle, dt_local
    )

    with get_db() as db:
        db.execute(
            """
            INSERT INTO votos_sombra_vecinos (arista_id, email, copa_base, peso_voto, actualizado_ms)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(arista_id, email) DO UPDATE SET
                copa_base = excluded.copa_base,
                peso_voto = excluded.peso_voto,
                actualizado_ms = excluded.actualizado_ms
            """,
            (payload.arista_id, usuario["email"], copa_vecino, peso_voto, ahora_ms),
        )

        votos = db.execute(
            "SELECT copa_base, peso_voto FROM votos_sombra_vecinos WHERE arista_id = ?",
            (payload.arista_id,),
        ).fetchall()

        n_votos = len(votos)
        suma_pesos = sum(float(v["peso_voto"] or 1.0) for v in votos)
        suma_ponderada = sum(float(v["copa_base"]) * float(v["peso_voto"] or 1.0) for v in votos)
        copa_consenso = round((copa_satelital_base * 1.5 + suma_ponderada) / (1.5 + suma_pesos), 2)

        db.execute(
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
            (payload.arista_id, copa_consenso, usuario["username"], ahora_ms, hora_str, elevacion_actual),
        )

        etiqueta_sombra = "Poca sombra / poda" if payload.valor < 0.4 else "Mucha sombra / arbolado"
        registrar_log_reporte(
            db,
            "SOMBRA_CUADRA",
            payload.arista_id,
            nombre_calle,
            f"{etiqueta_sombra} (voto={copa_vecino}, w={peso_voto}, consenso={copa_consenso}, n={n_votos})",
            usuario,
            ahora_ms,
        )

    return {
        "ok": True,
        "copa_base": copa_consenso,
        "hora_reporte": hora_str,
        "elevacion_solar": elevacion_actual,
    }