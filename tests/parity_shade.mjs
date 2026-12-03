// Paridad backend (Python) <-> UI compartida (JS): misma entrada, misma salida.
// Uso:  python tests/dump_shade_grid.py > /tmp/grid.json && node tests/parity_shade.mjs /tmp/grid.json
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { computeShadeAndFreshness } from '../frontend/sendaverde_ui.js';

const casos = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
for (const { in: [azDeg, solarAltDeg, baseShade, heatRetention, isRural], out } of casos) {
  const r = computeShadeAndFreshness({ azDeg, solarAltDeg, baseShade, heatRetention, isRural });
  assert.deepEqual([r.shade, r.freshness], out, `Difieren para entrada ${JSON.stringify([azDeg, solarAltDeg, baseShade, heatRetention, isRural])}`);
}
console.log(`OK: backend y UI coinciden en ${casos.length} combinaciones.`);
