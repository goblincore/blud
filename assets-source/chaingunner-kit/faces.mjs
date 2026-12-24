// Reproject the archived 512px Soldier Studio plates into the soldier decal UV space.
// Each row is [destination y, source y, source center x, horizontal sampling scale].
// Pull the cheeks out and bring Deadpan's nose and mouth up to the rig landmarks.
import { readFileSync, writeFileSync } from 'node:fs';
import { writePng } from '../../scripts/lib/png-write.mjs';

const maps = {
  deadpan: [[142,159,255,.75],[241,231,262,.90],[289,288,260,.84],[326,337,261,.78],[385,390,258,.74]],
  decayed: [[142,164,253,.76],[241,236,258,.83],[285,289,256,.81],[325,331,258,.80],[385,377,255,.73]],
  four:    [[142,154,256,.79],[241,233,256,.82],[286,278,256,.79],[325,310,256,.81],[385,371,256,.75]],
};
const clamp = t => Math.max(0, Math.min(1, t));
for (const [name, rows] of Object.entries(maps)) {
  const { faceDetail: { pixels } } = JSON.parse(readFileSync('public/assets/character-skin-lab/soldier-' + name + '.json'));
  const rgba = Buffer.alloc(512 * 512 * 4);
  let total = 0, count = 0;
  for (let y = 143; y < 385; y++) {
    const j = rows.findIndex(row => row[0] >= y);
    const a = rows[j - 1], b = rows[j];
    const t = (y - a[0]) / (b[0] - a[0]);
    const [, sy, center, scale] = a.map((v, i) => v + (b[i] - v) * t);
    const w = 97 - 20 * clamp((y - 286) / 70);
    for (let x = 158; x < 354; x++) {
      const sx = center + (x - 256) * scale;
      const src = (Math.round(sy) * 512 + Math.round(sx)) * 4;
      const i = (y * 512 + x) * 4;
      const mask = clamp((w - Math.abs(x - 256)) / 18) * clamp((y - 143) / 29) * clamp((385 - y) / 27);
      const glow = clamp(1.8 - Math.hypot((Math.abs(x - 256) - 42) / 9, (y - 241) / 6));
      // The decal shader detects eyes by red dominance. Keep the cheek
      // wounds below its 0.55 threshold so they stay dark in shadow.
      const r = pixels[src], g = pixels[src + 1], b = pixels[src + 2];
      const blood = Math.min(r, Math.max(89, Math.max(g, b) / 0.46));
      rgba[i] = Math.round(blood * (1 - glow) + 251 * glow);
      rgba[i+1] = Math.round(g * (1 - glow) + 49 * glow);
      rgba[i+2] = Math.round(b * (1 - glow) + 24 * glow);
      rgba[i+3] = Math.round(mask * pixels[src+3]);
      if (rgba[i+3] >= 8) { total += rgba[i] * .299 + rgba[i+1] * .587 + rgba[i+2] * .114; count++; }
    }
  }
  writeFileSync('public/assets/lab/faces/chaingunner-' + name + '.png', writePng(512,512,rgba));
  console.log(name, total / count / 255);
}
