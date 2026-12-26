// scripts/lib/chaingunner-metal.ts
//
// Bake the chaingunner's finishes into a shared glTF base colour and metallic/roughness atlas.
import { writePng } from './png-write.mjs';

// sRGB, metalness, roughness. One horizontal strip per finish, padded for filtering.
const finishes = [
  [81, 78, 71, .48, .48],   // parkerized receiver
  [38, 34, 32, .33, .51],   // carbon and oil
  [184, 124, 52, .54, .39], // tarnished cases
  [123, 119, 108, .62, .38], // freshly machined edges
  [9, 6, 5, .0, .95],       // bore
  [55, 59, 67, .58, .35],   // heat-blued tubes
  [179, 111, 28, .17, .58], // old enamel
  [64, 61, 53, .31, .54],   // feed door with faded diagonal paint
] as const;
const width = 256, rows = 64, pad = 5;
const height = rows * finishes.length;
export const metalUV = (finish: number, u: number, v: number) =>
  [u, (finish * rows + pad + .5 + v * (rows - 2 * pad - 1)) / height];

const clamp = (x: number) => Math.max(0, Math.min(1, x));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => t * t * (3 - 2 * t);
export function hash(x: number, y: number) {
  let n = Math.imul(x, 1597334677) ^ Math.imul(y, 3812015801);
  n = Math.imul(n ^ (n >>> 15), 2246822519);
  return ((n ^ (n >>> 13)) >>> 0) / 4294967296;
}
// Periodic around the axis, with finer grain along the lathe cuts.
export function noise(u: number, v: number, nx: number, ny: number) {
  const x = u * nx, y = v * ny;
  const i = Math.floor(x), j = Math.floor(y), k = (i + 1) % nx;
  const t = smooth(x - i);
  return mix(mix(hash(i, j), hash(k, j), t), mix(hash(i, j + 1), hash(k, j + 1), t), smooth(y - j));
}

export function bakeMetal() {
  const color = Buffer.alloc(width * height * 4, 255);
  const mr = Buffer.alloc(color.length, 255);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const f = Math.floor(y / rows);
    const u = (x + .5) / width, v = clamp((y % rows - pad) / (rows - 2 * pad - 1));
    const t = v + f * 7;
    const edge = Math.min(v, 1 - v);
    const grit = hash(x, Math.round(t * 54));
    const cloud = noise(u,t,12,3), patina = noise(u,t,37,10), pits = noise(u,t,92,24);
    const lathe = noise(u,t,5,49);
    const damage = .32 * patina + .3 * pits + .23 * grit + .15 * cloud;
    const exposed = clamp((damage + .29 * Math.exp(-edge * 21) - .665) * 15);
    const oxide = clamp((.44 - .56 * cloud - .27 * patina - .17 * grit) * 5);
    const oil = clamp((patina - .48) * 3) * Math.exp(-edge * 6);
    const cut = Math.abs(Math.sin(Math.PI * (u * 19 + v * 1.3 + .09 * cloud)));
    const scratch = clamp(1 - cut * 6) * clamp((pits - .37) * 6);
    // Soot stays in the vents and on the hot tubes. Most polished
    // metal should be confined to the rims and the stressed paint.
    const wear = Math.max(exposed, scratch) * (f === 1 || f === 5 ? .43 : 1);
    const shade = .42 + .55 * cloud + .34 * patina + .34 * (lathe - .5) + .45 * (grit - .5);
    const stripe = f === 7 && u > .07 && u < .93 && (v * 3 + u * .82) % 1 < .47;
    const base = finishes[stripe ? 6 : f]!;
    const p = (y * width + x) * 4;
    if (f === 4) {
      color.set(base.slice(0,3),p);
      mr[p+2] = 0;
      continue;
    }
    for (let c = 0; c < 3; c++) {
      let value = base[c]! * shade;
      if (f === 5) value *= 1 + (c === 0 ? .68 : -.24) * Math.exp(-((v - .79) ** 2) * 85);
      value = mix(value, [105,47,21][c]! * (.52 + .68 * pits), oxide);
      value = mix(value, [178,169,149][c]! * (.6 + .55 * grit), wear);
      color[p+c] = Math.min(255, Math.max(0, value * (1 - .65 * oil)));
    }
    mr[p+1] = 255 * clamp(base[4] + oxide * .34 + .18 * (grit - .5) - .14 * wear - .17 * oil);
    mr[p+2] = 255 * mix(base[3] * (1 - oxide), .76, wear);
  }
  return [writePng(width, height, color), writePng(width, height, mr)];
}
