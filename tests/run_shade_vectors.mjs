import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { computeShadeAndFreshness } from '../frontend/sendaverde_ui.js';

const vectorsPath = path.resolve(process.cwd(), 'shared/shared_vectors.json');
const vectors = JSON.parse(fs.readFileSync(vectorsPath, 'utf8'));

for (const vec of vectors) {
  const result = computeShadeAndFreshness({
    azDeg: vec.az_deg,
    solarAltDeg: vec.solar_alt_deg,
    baseShade: vec.base_shade,
    heatRetention: vec.heat_retention,
    isRural: vec.is_rural,
  });

  assert.equal(result.shade, vec.expected_shade, `Shade mismatch in ${vec.id}`);
  assert.equal(
    result.freshness,
    vec.expected_freshness,
    `Freshness mismatch in ${vec.id}`
  );
}

console.log(`OK: ${vectors.length} vectores de sombra validados en JS.`);