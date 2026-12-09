"""Marca los refugios como NO verificados y agrega una nota de cautela segun el tipo de lugar.

El horario, el aire acondicionado y el agua de los refugios los asigna el script generador por tipo de lugar
(no son datos confirmados). Cuando alguien confirme un lugar, se cambia `verificado` a True y se cargan los datos reales
(`horario`, `aire`, `agua`, `verificado_fecha` en formato AAAA-MM-DD).
"""

FUENTE = "OpenStreetMap; horario, aire acondicionado y agua estimados por tipo de lugar (sin verificar)"

# Se evalua en orden: la primera que coincide gana.
NOTAS = (
    ("Escuela", "Las escuelas suelen estar cerradas en vacaciones de verano y los fines de semana. Confirma antes de ir."),
    ("Salud", "Los centros de salud suelen atender en horario reducido. Ante una urgencia, la guardia del hospital."),
    ("Centro Cultural", "Confirma el horario y si tiene aire acondicionado."),
    ("Espacio Verde", "Espacio abierto: ofrece la sombra de los arboles, no aire acondicionado."),
    ("YPF", "Confirma si el local tiene aire acondicionado y agua para el publico."),
    ("Iglesia", "Confirma el horario (las iglesias suelen abrir solo en horarios de culto) y si tiene aire acondicionado."),
    ("Edificio Publico", "Confirma el horario de atencion al publico."),
    ("Edificio Público", "Confirma el horario de atencion al publico."),
)


def anotar_refugio(r: dict) -> dict:
    r.setdefault("verificado", False)
    r.setdefault("fuente", FUENTE)
    if "nota" not in r:
        categoria = r.get("categoria", "")
        r["nota"] = next((texto for clave, texto in NOTAS if clave in categoria), "Confirma el horario y los servicios antes de ir.")
    return r
