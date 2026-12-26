// Run from the repo root with npx tsx assets-source/weapons/pump/bake.ts.
// Sample SD 1.5 material patches independently of the animated viewmodel.
import { readFileSync, writeFileSync } from 'node:fs';
import { decodePng } from '../../../scripts/lib/demo-presented.mjs';
import { writePng } from '../../../scripts/lib/png-write.mjs';
import { hash, noise } from '../../../scripts/lib/chaingunner-metal';
import { finishes, WIDTH, ROW, PAD, type Finish } from '../../../src/lab/sdf-zombie/webgpu/pump-atlas';

function swatch(name: string) {
  const tex = decodePng(readFileSync(new URL(name, import.meta.url)));
  if (tex.w !== 512 || tex.h !== 512) throw new Error('Expected a 512px square swatch');
  return (x: number, y: number, channel: number) => tex.data[(y * tex.w + x) * tex.ch + channel]!;
}
const iron = swatch('iron.png'), wood = swatch('wood.png');
const sinew = swatch('sinew.png'), gilt = swatch('gilt.png');
const height = ROW * finishes.length;
const color = Buffer.alloc(WIDTH * height * 4, 255);
const mr = Buffer.alloc(color.length, 255), normal = Buffer.alloc(color.length, 255);
const relief = new Float32Array(WIDTH * height);
const clamp = (x: number) => Math.min(1, Math.max(0, x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

// Base sRGB, metalness, roughness, intensity of exposed edges.
const recipes: Record<Finish, number[]> = {
  blue: [67,73,81, .62,.45,1],
  black: [26,23,21, .33,.58,.25],
  brass: [185,120,45, .69,.41,.8],
  worn: [128,122,110, .73,.36,1],
  walnut: [119,57,28, 0,.54,.58],
  leather: [66,32,21, 0,.72,.53],
  paint: [37,35,31, .24,.59,.76],
  shell: [187,34,16, .01,.42,.1],
  sinew: [106,14,19, 0,.32,0],
  gilt: [206,152,70, .58,.39,.35],
};
const metalEdge = [208,196,172], rubbed = [197,125,65], rust = [130,60,27];
const insert = [220,156,58];
const span = ROW - 2 * PAD - 1;
for (const [row, id] of finishes.entries()) {
  const base = recipes[id];
  const organic = id === 'walnut' || id === 'leather';
  const metal = !organic && id !== 'shell';
  const edgeColor = organic || id === 'brass' ? rubbed : metalEdge;
  for (let j = 0; j < ROW; j++) for (let x = 0; x < WIDTH; x++) {
    const y = Math.max(0, Math.min(span, j - PAD));
    const u = x / (WIDTH - 1), v = y / span, t = v + row * 9;
    const i = (row * ROW + j) * WIDTH + x, p = i * 4;
    if (id === 'sinew' || id === 'gilt') {
      // Restrict the sample to the muscle's fine marbling and the
      // chased field inside the border of the metal swatch.
      const flesh = id === 'sinew';
      const sample = (c: number) => flesh
        ? sinew(134 + Math.round(u * 118), 217 + Math.round(v * 89), c)
        : gilt(108 + Math.round(u * 400), 132 + y, c);
      const ridge = sample(1) / 255;
      for (let c = 0; c < 3; c++) {
        color[p+c] = Math.min(255, flesh ? base[c] * .20 + sample(c) * (.20 + .32 * ridge) * (c === 0 ? 1 : .50)
          : base[c] * .42 + sample(c) * .85);
      }
      mr[p+1] = 255 * (base[4] + .08 - ridge * .22);
      mr[p+2] = 255 * base[3];
      relief[i] = ridge * (flesh ? 1.25 : 1.5);
      continue;
    }
    const cloud = noise(u,t,10,3), chip = noise(u,t,39,11), pit = noise(u,t,122,31), grit = hash(x,y + row * ROW);
    const edge = Math.exp(-Math.min(u * 4, (1-u) * 4, v, 1-v) * 16);
    const sourceY = y + (row * 91 + 134) % 396;
    const red = iron(x,sourceY,0), green = iron(x,sourceY,1);
    // Let SD supply the broad tarnish and streaks. Wear follows the part's own UV boundaries.
    const value = organic ? wood(y + row * 51, x, 0) / 123 : green / 95;
    const patina = metal ? clamp((red - green - 20) / 90) * .70 : 0;
    const damage = .34 * chip + .24 * pit + .17 * grit + .25 * cloud;
    const exposed = clamp((damage + edge * .29 - .69) * 10);
    const oxide = metal ? Math.max(patina, clamp((.34 - damage) * 5) * .87) : 0;
    const oil = metal ? clamp((chip + .45 * cloud - .73) * 2) * Math.exp(-Math.min(v,1-v) * 6) : 0;
    const cut = Math.abs(Math.sin(Math.PI * (u * 12 + v * 1.94 + .14 * cloud)));
    const scratch = clamp(1 - cut * 8) * clamp((pit - .4) * 6);
    const wear = Math.max(exposed, scratch) * base[5];
    const shade = .19 + .56 * value + .38 * (cloud - .3) + .21 * (chip - .3) + .35 * (grit - .5);
    const stripe = id === 'paint' && u > .09 && u < .91 && (u * 4.35 + v * .62) % 1 < .47 && damage > .34;
    for (let c = 0; c < 3; c++) {
      const tint = (stripe ? insert[c] : base[c]) * shade;
      const stained = lerp(tint, rust[c] * (.5 + .74 * pit), oxide);
      color[p+c] = 255 * clamp(lerp(stained * (1 - .63 * oil), edgeColor[c] * (.68 + .47 * grit), wear) / 255);
    }
    mr[p+1] = 255 * clamp(base[4] + .23 * oxide - .18 * wear - .21 * oil + .18 * (pit - .5));
    mr[p+2] = 255 * (metal ? lerp(base[3] * (1 - oxide), .81, wear) : base[3]);
    relief[i] = .24 * value + .25 * chip + .16 * pit - .35 * oxide - .23 * wear + (stripe ? .14 : 0);
  }
}
for (let y = 0; y < height; y++) for (let x = 0; x < WIDTH; x++) {
  const i = y * WIDTH + x;
  const dx = relief[i - Number(x > 0)] - relief[i + Number(x < WIDTH - 1)];
  const dy = relief[i - (y > 0 ? WIDTH : 0)] - relief[i + (y < height - 1 ? WIDTH : 0)];
  const s = 127 / Math.hypot(dx, dy, 1);
  normal[4*i] = 128 + s * dx;
  normal[4*i+1] = 128 + s * dy;
  normal[4*i+2] = 128 + s;
}
for (const [name, pixels] of Object.entries({ color, mr, normal })) {
  writeFileSync('public/assets/lab/pump-' + name + '.png', writePng(WIDTH, height, pixels));
}
