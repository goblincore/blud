// src/lab/sdf-zombie/mark-atlas.ts
//
// The bullet hole tiles, renderer-free: how deep each hole is, which way its surface leans and how fresh the broken
// material is, for every wall class (wall-class.ts). Drawn once at boot from noise; no art. damage-marks.wgsl.ts reads them.
//
// A tile covers a mark's whole square, -1..1 each way. Its rim is neutral (no depth, flat, tint 1), so neighbours can
// share a texture with mips and nothing bleeds between them.
import type { WallClass } from './wall-class';

export const MARK_TILE = 128;
/** Four small holes, then two slug craters, for each class. */
export const TILE_COLS = 6;
export const TILE_ROWS: readonly WallClass[] = ['stone', 'metal', 'wood', 'soft'];
const SMALL = 4, SLUG = 2;
/** How deep depth 1 is, as a share of the mark's half-size: about 2.5 cm for a pellet, 7 cm for a slug. */
export const TILE_DEPTH = { small: 0.34, slug: 0.28 };

/** The byte a tint of 1 is stored as: fresh wood in a dark wall is nearly four times as bright as the wall. */
export const TINT_ONE = 64;
/** Slopes are drawn steeper than the depth says, or the fill light flattens them. */
const RELIEF = 1.8;

/** The tile for a hole in `wall`; `seed` [0, 1) picks between them. */
export function markTile(wall: WallClass, slug: boolean, seed: number): number {
  return TILE_ROWS.indexOf(wall) * TILE_COLS + (slug ? SMALL + Math.floor(seed * SLUG) : Math.floor(seed * SMALL));
}

/** How a mark's square stands at one point. `depth`: 0 the wall's face, 1 the bottom, below 0 raised. `tint` multiplies the wall. */
interface Point { depth: number; tint: number }
type Shape = (x: number, y: number, slug: boolean, seed: number, out: Point) => void;

function hash(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 974711);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise(x: number, y: number, seed: number): number {
  const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, s = f * f * (3 - 2 * f), t = g * g * (3 - 2 * g);
  const a = hash(i, j, seed), b = hash(i + 1, j, seed), c = hash(i, j + 1, seed), d = hash(i + 1, j + 1, seed);
  return a + (b - a) * s + (c - a + (a - b - c + d) * s) * t;
}
/** Noise round the circle, no seam. */
function ring(turn: number, cells: number, seed: number): number {
  const x = (turn - Math.floor(turn)) * cells, i = Math.floor(x), f = x - i, a = hash(i, 0, seed), b = hash((i + 1) % cells, 0, seed);
  return a + (b - a) * f * f * (3 - 2 * f);
}
const smooth = (from: number, to: number, x: number) => { const k = Math.min(1, Math.max(0, (x - from) / (to - from))); return k * k * (3 - 2 * k); };
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const turnOf = (x: number, y: number) => Math.atan2(y, x) / (Math.PI * 2) + 0.5;

/** The hole goes dark well before its bottom, so its far side reads as depth from an angle. */
const shade = (tint: number, core: number) => mix(tint, 0.035, smooth(0, 0.45, core));

/** Broken in flat flakes round a punched hole, pale inside; a slug cracks the wall beyond. */
const stone: Shape = (x, y, slug, seed, out) => {
  const r = Math.hypot(x, y), turn = turnOf(x, y), grain = noise(x * 16, y * 16, seed + 1) * 0.6 + noise(x * 37, y * 37, seed + 2) * 0.4;
  const rim = (slug ? 0.5 : 0.48) * (0.66 + 0.5 * ring(turn, 7, seed) + 0.2 * ring(turn, 19, seed + 3));
  const hole = (slug ? 0.16 : 0.2) * (0.8 + 0.4 * ring(turn, 5, seed + 4));
  // The flake this point is on: the nearest of a scatter of cells, each leaning its own way.
  const cells = slug ? 6.5 : 4.5, cx = x * cells, cy = y * cells, i = Math.floor(cx), j = Math.floor(cy);
  let near = 9, flake = 0, lean = 0;
  for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) {
    const dx = cx - a - hash(a, b, seed + 5), dy = cy - b - hash(a, b, seed + 6), d = dx * dx + dy * dy;
    if (d < near) { near = d; flake = hash(a, b, seed + 7); lean = dx * (hash(a, b, seed + 8) - 0.5) + dy * (hash(a, b, seed + 9) - 0.5); }
  }
  const inside = 1 - smooth(rim - 0.05, rim + 0.01, r), core = 1 - smooth(hole - 0.03, hole + 0.06, r);
  // A thin skin that came away further out, on some sides only.
  const skin = (1 - smooth(-0.02, 0.02, r - rim * 1.35)) * smooth(0.48, 0.56, ring(turn, 6, seed + 10));
  const bed = Math.max(0.05, 0.14 + 0.34 * (1 - r / rim) + 0.17 * (flake - 0.5) + 0.3 * lean + 0.05 * (grain - 0.5));
  let depth = Math.max(inside * bed, skin * 0.05);
  let tint = 1 - 0.42 * (1 - smooth(rim * 0.8, 0.95, r)) * (0.35 + 0.65 * grain);
  tint = mix(tint, 0.86 + 0.42 * grain, skin);
  tint = mix(tint, (0.82 + 0.42 * flake + 0.45 * grain) * (1 - 0.6 * smooth(0.22, 0.6, bed)), inside);
  if (slug) for (let k = 0; k < 6; k++) {
    const h = hash(k, 1, seed + 11), at = (k + 0.15 + 0.7 * h) / 6, bend = (noise(r * 7, k * 7, seed + 12) - 0.5) * 0.05;
    const off = Math.abs(((turn - at - bend + 1.5) % 1) - 0.5) * Math.PI * 2 * r, reach = rim + 0.12 + 0.4 * hash(k, 2, seed + 13);
    const crack = (1 - smooth(0.004, 0.018 + 0.03 * Math.max(0, reach - r), off)) * (1 - smooth(reach - 0.2, reach, r)) * (1 - inside * 0.6);
    depth += crack * 0.16; tint *= 1 - 0.7 * crack;
  }
  out.depth = mix(depth, 1, core); out.tint = shade(tint, core);
};

/** A dished dent round a punched hole with a raised torn lip, scraped bright; a slug tears it into petals. */
const metal: Shape = (x, y, slug, seed, out) => {
  const r = Math.hypot(x, y), turn = turnOf(x, y);
  const hole = slug ? 0.19 * (0.62 + 0.8 * ring(turn, 8, seed)) : 0.17 * (0.92 + 0.16 * ring(turn, 7, seed));
  const dish = Math.max(0, 1 - (r / (slug ? 0.66 : 0.56)) ** 2) ** 2, lip = Math.exp(-(((r - hole - 0.045) / 0.04) ** 2));
  const core = 1 - smooth(hole - 0.02, hole + 0.025, r);
  const scratch = ring(turn, 61, seed + 1) * 0.6 + ring(turn, 127, seed + 2) * 0.4;
  const bare = 1 - smooth(-0.03, 0.03, r - hole - 0.1 - (slug ? 0.24 : 0.16) * (ring(turn, 11, seed + 3) * 0.5 + scratch * 0.5) ** 1.5);
  const burnt = (1 - smooth(0.2, 0.8, r)) * (0.6 + 0.4 * noise(x * 9, y * 9, seed + 4));
  out.depth = mix(dish * (slug ? 0.5 : 0.38) - lip * 0.16, 1, core);
  out.tint = shade(mix(1 - 0.5 * burnt, 0.9 + 1.9 * scratch + 0.4 * lip, bare), core);
};

/** Split along the grain (x): fibres torn out to different lengths, pale in the split. */
const wood: Shape = (x, y, slug, seed, out) => {
  const r = Math.hypot(x, y), fibre = slug ? 34 : 22;
  const row = (k: number) => noise(x * 1.3, y * fibre * k, seed + k);
  const wide = (slug ? 0.3 : 0.27) * (0.62 + 0.7 * noise(x * 4.5, y > 0 ? 3 : 8, seed + 5)), near = Math.max(0, 1 - Math.abs(y) / wide);
  // How far this row of fibres came away, each way along the grain.
  const long = near ** 0.55 * (0.2 + 0.95 * noise(x > 0 ? 3 : 9, y * fibre * 0.5, seed + 6) * (slug ? 0.85 : 0.9));
  const torn = (1 - smooth(long - 0.1, long + 0.01, Math.abs(x))) * smooth(0, 0.12, near);
  const core = 1 - smooth(-0.03, 0.04, Math.hypot(x * 0.62, y) - (slug ? 0.12 : 0.13) * (0.75 + 0.5 * noise(x * 4, y * 14, seed + 7)));
  const fine = row(1) * 0.55 + row(2.3) * 0.45;
  // Thin dark splits run on past the torn part.
  const split = smooth(0.74, 0.86, noise(x * 0.8, y * 15, seed + 8)) * (1 - smooth(0.45, 0.9, r)) * (1 - smooth(0.16, 0.36, Math.abs(y)));
  out.depth = mix(Math.max(torn * (0.05 + 0.42 * near + 0.16 * (fine - 0.5)), split * 0.16), 1, core);
  out.tint = shade(mix((1 - 0.25 * (1 - smooth(0.3, 0.9, r)) * fine) * (1 - 0.55 * split), 0.9 + 2.2 * fine, torn), core);
};

/** A small torn hole with slits running out of it, its edge drawn in; dark, nothing pale. */
const soft: Shape = (x, y, slug, seed, out) => {
  const r = Math.hypot(x, y), turn = turnOf(x, y), slits = slug ? 8 : 6;
  const tear = ring(turn, slits * 2, seed) ** 3 * (slug ? 0.2 : 0.18), hole = (slug ? 0.12 : 0.13) * (0.8 + 0.4 * ring(turn, 9, seed + 1)) + tear;
  const fray = (ring(turn, 89, seed + 2) - 0.5) * 0.05, core = 1 - smooth(hole - 0.05, hole + 0.03, r + fray);
  const pucker = (1 - smooth(0.1, 0.75, r)), fold = ring(turn, 17, seed + 3);
  out.depth = mix(pucker * (0.14 + 0.16 * fold), 0.95, core);
  out.tint = shade(1 - pucker * (0.34 + 0.2 * (1 - fold)), core);
};
const SHAPES: Record<WallClass, Shape> = { stone, metal, wood, soft };

export interface MarkAtlas { width: number; height: number; /** RGBA bytes: depth; slope along x and y (128 flat); tint (TINT_ONE is 1). */ data: Uint8Array }
/** Rows of a tile drawn in one call: about a millisecond's work. */
export const BAKE_ROWS = 16;
/** Bakes BAKE_ROWS rows a call, so the first frames of a level never wait for it; true while there is more to do. */
export function createMarkAtlasBake(): { atlas: MarkAtlas; step(): boolean } {
  const N = MARK_TILE, width = N * TILE_COLS, data = new Uint8Array(width * N * TILE_ROWS.length * 4);
  const high = new Float32Array(N * N), tint = new Float32Array(N * N), p: Point = { depth: 0, tint: 1 };
  const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  let next = 0, row = 0;
  return {
    atlas: { width, height: N * TILE_ROWS.length, data },
    step() {
      if (next >= TILE_ROWS.length * TILE_COLS) return false;
      const rowOf = Math.floor(next / TILE_COLS), col = next % TILE_COLS, wall = TILE_ROWS[rowOf]!;
      const slug = col >= SMALL, seed = 100 * (rowOf * TILE_COLS + col + 1);
      const end = Math.min(N, row + BAKE_ROWS);
      if (row < N) {
        for (let j = row; j < end; j++) for (let i = 0; i < N; i++) {
          const x = (i + 0.5) / N * 2 - 1, y = (j + 0.5) / N * 2 - 1, r = Math.hypot(x, y), at = j * N + i;
          if (r >= 0.96) { high[at] = 0; tint[at] = 1; continue; }
          SHAPES[wall](x, y, slug, seed, p);
          const keep = 1 - smooth(0.8, 0.96, r);
          high[at] = p.depth * keep; tint[at] = 1 + (p.tint - 1) * keep;
        }
        row = end; return true;
      }
      // Every row is there: the slopes, which need their neighbours.
      row = 0; next++;
      const lean = (slug ? TILE_DEPTH.slug : TILE_DEPTH.small) * RELIEF * N / 4;   // a step of two texels is 4 / N across
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        const at = j * N + i, l = high[j * N + Math.max(0, i - 1)]!, r = high[j * N + Math.min(N - 1, i + 1)]!;
        const d = high[Math.max(0, j - 1) * N + i]!, u = high[Math.min(N - 1, j + 1) * N + i]!;
        // Deeper along x leans the surface toward +x.
        const nx = (r - l) * lean, ny = (u - d) * lean, k = 127 / Math.hypot(nx, ny, 1), o = ((rowOf * N + j) * width + col * N + i) * 4;
        data[o] = byte(high[at]! * 255); data[o + 1] = byte(128 + nx * k); data[o + 2] = byte(128 + ny * k); data[o + 3] = byte(tint[at]! * TINT_ONE);
      }
      return next < TILE_ROWS.length * TILE_COLS;
    },
  };
}
export function bakeMarkAtlas(): MarkAtlas { const b = createMarkAtlasBake(); while (b.step()); return b.atlas; }
