export const WATER_LEVEL_OPTIONS = [
  { value: 'no_se_cruza_a_pie', label: 'No se cruza a pie', severity: 1 },
  { value: 'cubre_el_cordon', label: 'Cubre el cordón', severity: 2 },
  { value: 'pasa_el_tobillo', label: 'Pasa el tobillo', severity: 3 },
  { value: 'no_pasa_un_auto', label: 'No pasa un auto', severity: 4 },
];

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

/**
 * Misma fórmula de sombra y frescura que en backend (sendaverde_core.py).
 */
export function computeShadeAndFreshness({
  azDeg,
  solarAltDeg,
  baseShade,
  heatRetention,
  isRural = false,
}) {
  void azDeg;
  let shade = 0;

  if (solarAltDeg <= 0) {
    shade = 0;
  } else if (isRural) {
    shade = 0.05;
  } else {
    const lowSunFactor =
      solarAltDeg < 25 ? clamp(solarAltDeg / 25, 0.25, 1.0) : 1.0;
    const effectiveFactor =
      solarAltDeg < 25 ? 0.7 + 0.3 * lowSunFactor : 1.0;
    shade = clamp(baseShade * effectiveFactor, 0, 1);
  }

  const cleanHeat = clamp(heatRetention, 0, 1);
  const freshness = clamp(0.7 * shade + 0.3 * (1 - cleanHeat), 0, 1);

  return {
    shade: Number(shade.toFixed(4)),
    freshness: Number(freshness.toFixed(4)),
  };
}

/**
 * Formato sin falsa precisión:
 * - Elevación en metros enteros (ej: "118 m").
 * - Nivel cualitativo limpio sin inventar porcentajes.
 */
export function formatSegmentPopupHtml(segment) {
  const elevMeters =
    typeof segment.elev_m === 'number' && Number.isFinite(segment.elev_m)
      ? `${Math.round(segment.elev_m)} m`
      : 'Sin cota';

  const levelText =
    segment.nivel_dem === 'zona_baja_moderada'
      ? 'Zona baja moderada'
      : segment.nivel_dem === 'normal'
      ? 'Normal'
      : 'Sin dato';

  const floodBadge =
    segment.flood_status === 'confirmado'
      ? `<div><strong>Agua confirmada:</strong> ${segment.water_level_label} (${segment.confirmations} vecinos)</div>`
      : segment.flood_status === 'sin_confirmar'
      ? `<div><strong>Reporte sin confirmar:</strong> ${segment.water_level_label}</div>`
      : '';

  return `
    <div class="sv-popup">
      <div><strong>${segment.n || 'Calle'}</strong></div>
      <div>Relieve: ${levelText} · Cota: ${elevMeters}</div>
      ${floodBadge}
    </div>
  `;
}

export function renderFloodStatusBadge(cluster) {
  if (cluster.status === 'confirmado') {
    return `Confirmado (${cluster.confirmations} vecinos) · ${cluster.water_level_label}`;
  }
  return `Sin confirmar · ${cluster.water_level_label}`;
}

export function renderRouteWarningBanner(routeResult) {
  if (!routeResult || !routeResult.has_confirmed_flooding) {
    return '';
  }
  const streets = (routeResult.crossed_flood_streets || [])
    .map((s) => `${s.street_name} (${s.water_level_label})`)
    .join(', ');

  return `
    <div class="sv-route-warning" role="alert">
      <strong>Aviso de agua confirmada:</strong> No se encontró desvío sin agua confirmada y la ruta pasa por: ${streets}.
    </div>
  `;
}