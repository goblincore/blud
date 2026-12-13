// Generate a self-contained inspector and a JSON table after both sampling-capture runs.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { classify, score, pilotCheck } from './sampling-mask.mjs';

const [, , dir, out] = process.argv;
if (!dir || !out) throw Error('usage: node scripts/native-spike/sampling-report.mjs <captures> <report-directory>');
mkdirSync(out, { recursive: true });
const table = {}, images = {};
const encode = a => gzipSync(a).toString('base64');
for (const scene of ['solo-clean', 'solo-heavy', 'crowd-clean', 'crowd-heavy']) {
  const file = suffix => readFileSync(join(dir, scene + suffix));
  const meta = JSON.parse(file('.json'));
  const control = JSON.parse(file('-control.json'));
  if (control.sha256 !== meta.sha256 || JSON.stringify(control.wounds) !== JSON.stringify(meta.wounds)) {
    throw Error('unmatched control for ' + scene);
  }
  const floats = suffix => {
    const b = file(suffix);
    if (b.length !== meta.width * meta.height * 16) throw Error('wrong size ' + suffix);
    return new Float32Array(b.buffer, b.byteOffset, b.byteLength/4);
  };
  const e = floats('-evidence.bin'), p = floats('-pixels.bin');
  const variants = {};
  table[scene] = { ...meta, controlMatch: true, variants };
  // Independent debug passes. Mode 13 counts rows past the reach check, including repeated
  // visits. Mode 23 reports eligibility for the lean walk. Neither informs the sampling mask.
  const walk = floats('-mode13.bin'), lean = floats('-mode23.bin');
  const cost = new Uint8Array(meta.width * meta.height);
  const total = { walks: 0, steps: 0, primEvals: 0, lean: 0, woundRows: 0, fullWithoutRows: 0, rowsAtNearHits: 0 };
  for (let i = 0; i < cost.length; i++) {
    const x = i % meta.width, y = Math.floor(i / meta.width);
    const [left, top, right, bottom] = meta.rect;
    if (x < left || x >= right || y < top || y >= bottom) continue;
    const packed = walk[4*i+2], rows = walk[4*i+1];
    if ((packed > 0) !== (e[4*i+3] > 0) || packed % 2000 !== lean[4*i+2] ||
        (packed >= 1000) !== (p[4*i+3] < 1)) throw Error('counter passes do not align at ' + scene + ' ' + i);
    if (!packed) continue;
    total.walks++;
    total.primEvals += walk[4*i];
    total.steps += packed % 1000;
    total.woundRows += rows;
    if (packed >= 3000) total.rowsAtNearHits += rows;
    if (lean[4*i]) total.lean++;
    else if (!rows) total.fullWithoutRows++;
    cost[i] = lean[4*i] ? 1 : !rows ? 2 : rows < 32 ? 3 : rows < 96 ? 4 : 5;
  }
  table[scene].cost = total;
  images[scene+'cost'] = encode(cost);
  const rgb = new Uint8Array(meta.width * meta.height * 3);
  for (const check of ['', 'pilot']) for (const wounds of ['wide', 'tight', 'local', 'ignore']) for (const guard of [0, 1, 2]) {
    const initial = classify(meta, e, { wounds, guard });
    const mask = check ? pilotCheck(meta, e, p, initial) : initial;
    const { stats, risk } = score(meta, e, p, mask);
    if (!stats.hits || !stats.walks || (meta.wounds && !stats.nearWound)) throw Error('invalid probe ' + scene);
    const k = wounds + guard + check;
    variants[k] = stats;
    const img = new Uint8Array(mask.rate.length);
    for (let i = 0; i < img.length; i++) {
      if (!mask.rate[i]) continue;
      const hit = p[4*i+3] < 1;
      if (hit) for (let c = 0; c < 3; c++) {
        rgb[3*i+c] = Math.round(255 * Math.pow(Math.max(0, Math.min(1, p[4*i+c])), 1/2.2));
      }
      const wound = hit && e[4*i+2] < 0;
      img[i] = mask.rate[i] | mask.omit[i] << 2 | (risk[i] === 2 ? 64 : risk[i] << 3) | Number(wound) << 4 | Number(hit) << 5;
    }
    images[scene+k] = encode(img);
  }
  images[scene] = encode(rgb);
  console.log(scene, variants.wide1.walks, 'walks', ...['wide1','tight1','local1','ignore1'].map(k =>
    k + ' ' + variants[k].percent + '% (' + variants[k].nearWoundCandidates + ' near wound)'));
}
const template = readFileSync(new URL('sampling-view.html', import.meta.url), 'utf8');
writeFileSync(join(out, 'results.json'), JSON.stringify(table, null, 2) + '\n');
writeFileSync(join(out, 'sampling.html'), template.replace('/*DATA*/', JSON.stringify({ table, images })));
