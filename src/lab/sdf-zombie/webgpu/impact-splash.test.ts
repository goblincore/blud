// src/lab/sdf-zombie/webgpu/impact-splash.test.ts
//
// CPU-only tests for the procedural impact burst (reference-directed slug
// impact splash, 2026-09-13; strand-bundle topology after the second WebGPU
// review — the full-2pi swept shells read as an opaque petal fan, so the
// geometry is now tapered TUBES + core + partial sheet flakes). Nothing here
// needs a GPU: the geometry builder is pure and the layer's event
// bookkeeping + `sync` fill CPU-side buffers.
//
// What these prove: seed stability; the origin/direction transform; the
// strand-bundle topology (tube rings close; tips and roots pinch; the crown
// moment has structural azimuthal GAPS — it cannot close into an opaque fan;
// total triangle area collapses late = fragmentation); finite positions,
// unit normals and unit tangents; a material-space mask that does not move
// with the world; a monotonic back-loaded dissolve ramp; the EXPLICIT alpha
// plumbing (opacityNode + alphaTest) on the installed three material;
// ballistic near-round droplets; bounded lifetime/budget cleanup; and the
// explicit isolation requirement that using this module never mutates the
// shipped IMPACT_GOUT/WOUND_BLEED tables the "Current" slug depends on.

import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import {
  IMPACT_SPLASH_DISSOLVE_POINTS, IMPACT_SPLASH_DROPLET_STRIDE, IMPACT_SPLASH_MAX_DROPLETS,
  IMPACT_SPLASH_MAX_EVENTS, IMPACT_SPLASH_MAX_STRANDS, IMPACT_SPLASH_TUNING,
  buildImpactSplashFrame, createImpactSplashEvent, createImpactSplashLayer,
  impactSplashBasis, impactSplashDissolveAt, impactSplashMaxVerticesPerEvent,
  impactSplashSheetCount, impactSplashStrandCount, splashHash01,
  stepImpactSplashEvent,
  type ImpactSplashFrame,
} from './impact-splash';
import { IMPACT_GOUT, WOUND_BLEED } from '../blood-sim';
import { loadBloodSheets, loadBloodSheetShed } from './blood-sheet-view';
import { BLOOD_SHEET_TUNING } from '../blood-sheet-cards';
import { IMPACT_MIST } from '../impact-mist';

const ORIGIN = [0, 1.35, 0.55] as const;
const UP = [0, 1, 0] as const;
const RIGHT = [1, 0, 0] as const;

function frame(seed: number, direction: readonly [number, number, number], time: number): ImpactSplashFrame {
  const ev = createImpactSplashEvent(ORIGIN, direction, seed);
  ev.time = time;
  const f = buildImpactSplashFrame(ev);
  if (!f) throw new Error('expected a live frame');
  return f;
}

function centroid(f: ImpactSplashFrame): { x: number; y: number; z: number } {
  let x = 0; let y = 0; let z = 0;
  const n = f.positions.length / 3;
  for (let i = 0; i < n; i++) {
    x += f.positions[i * 3]!; y += f.positions[i * 3 + 1]!; z += f.positions[i * 3 + 2]!;
  }
  return { x: x / n, y: y / n, z: z / n };
}

describe('impact splash — deterministic seeds and material-space mask', () => {
  it('reproduces identical geometry for the same seed and differs for another', () => {
    const a = frame(12345, UP, 0.30);
    const b = frame(12345, UP, 0.30);
    const c = frame(12346, UP, 0.30);
    expect(Array.from(a.positions)).toEqual(Array.from(b.positions));
    expect(Array.from(a.indices)).toEqual(Array.from(b.indices));
    expect(Array.from(a.positions)).not.toEqual(Array.from(c.positions));
  });

  it('keeps the material mask attached to the surface cells, not the world', () => {
    // Same seed + time but a translated origin: identical per-vertex masks,
    // normals and tangents (only positions move rigidly).
    const evA = createImpactSplashEvent(ORIGIN, UP, 7);
    const evB = createImpactSplashEvent([0.6, 2.2, -1.1], UP, 7);
    evA.time = 0.4; evB.time = 0.4;
    const a = buildImpactSplashFrame(evA)!;
    const b = buildImpactSplashFrame(evB)!;
    expect(Array.from(a.masks)).toEqual(Array.from(b.masks));
    expect(Array.from(a.normals)).toEqual(Array.from(b.normals));
    let moved = 0;
    for (let i = 0; i < a.positions.length; i += 3) {
      if (Math.abs(a.positions[i]! - b.positions[i]!) > 1e-6) moved++;
    }
    expect(moved).toBe(a.positions.length / 3);
  });

  it('has a stable, pure hash helper', () => {
    expect(splashHash01(1, 1)).toBe(splashHash01(1, 1));
    expect(splashHash01(1, 1)).not.toBe(splashHash01(1, 2));
    expect(splashHash01(1, 1)).not.toBe(splashHash01(2, 1));
    for (let i = 0; i < 200; i++) {
      const h = splashHash01(i - 100, i * 7);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThan(1);
    }
  });

  it('rolls a bounded strand bundle and a handful of partial sheets', () => {
    expect(impactSplashStrandCount()).toBeGreaterThan(8);
    expect(impactSplashStrandCount()).toBeLessThanOrEqual(IMPACT_SPLASH_MAX_STRANDS);
    expect(impactSplashSheetCount()).toBeLessThanOrEqual(6);
  });
});

describe('impact splash — strand-bundle topology (not a petal fan)', () => {
  const seg = IMPACT_SPLASH_TUNING.strandSegments;
  const sides = IMPACT_SPLASH_TUNING.strandSides;
  const vertsPerStrand = (seg + 1) * (sides + 1);

  it('closes every tube ring (seam sample j=0 equals j=sides)', () => {
    const f = frame(2024, UP, 0.30);
    for (let k = 0; k < impactSplashStrandCount(); k++) {
      for (let i = 0; i <= seg; i++) {
        const a = (k * vertsPerStrand) + i * (sides + 1);
        const b = a + sides;
        const dx = f.positions[a * 3]! - f.positions[b * 3]!;
        const dy = f.positions[a * 3 + 1]! - f.positions[b * 3 + 1]!;
        const dz = f.positions[a * 3 + 2]! - f.positions[b * 3 + 2]!;
        expect(Math.hypot(dx, dy, dz)).toBeLessThan(1e-5);
      }
    }
  });

  it('tapers: tip and root rings pinch far tighter than the mid ring', () => {
    const f = frame(2024, UP, 0.30);
    const ringSpread = (k: number, i: number): number => {
      let minx = Infinity, miny = Infinity, minz = Infinity;
      let maxx = -Infinity, maxy = -Infinity, maxz = -Infinity;
      for (let j = 0; j <= sides; j++) {
        const o = ((k * vertsPerStrand) + i * (sides + 1) + j) * 3;
        minx = Math.min(minx, f.positions[o]!); maxx = Math.max(maxx, f.positions[o]!);
        miny = Math.min(miny, f.positions[o + 1]!); maxy = Math.max(maxy, f.positions[o + 1]!);
        minz = Math.min(minz, f.positions[o + 2]!); maxz = Math.max(maxz, f.positions[o + 2]!);
      }
      return Math.hypot(maxx - minx, maxy - miny, maxz - minz);
    };
    for (let k = 0; k < 6; k++) {
      const mid = ringSpread(k, Math.round(seg / 2));
      const tip = ringSpread(k, seg);
      const root = ringSpread(k, 0);
      expect(mid).toBeGreaterThan(1e-4); // there IS a tube at mid
      expect(tip).toBeLessThan(mid * 0.35); // clean taper to a fine point
      expect(root).toBeLessThan(mid * 0.5); // pinched root (no disc end)
    }
  });

  it('keeps structural azimuthal gaps at the crown moment (no opaque fan)', () => {
    // Bin the azimuth (around the wound axis) of mid-strand surface samples
    // that sit well away from the axis; a full-revolution skirt covers every
    // bin — the strand bundle must leave gaps.
    const basis = impactSplashBasis(UP);
    const f = frame(2024, UP, 0.30);
    const BINS = 24;
    const covered = new Array<boolean>(BINS).fill(false);
    let counted = 0;
    for (let k = 0; k < impactSplashStrandCount(); k++) {
      const i = Math.round(seg * 0.55);
      for (let j = 0; j <= sides; j++) {
        const vIdx = (k * vertsPerStrand) + i * (sides + 1) + j;
        const x = f.positions[vIdx * 3]! - ORIGIN[0];
        const y = f.positions[vIdx * 3 + 1]! - ORIGIN[1];
        const z = f.positions[vIdx * 3 + 2]! - ORIGIN[2];
        const ru = x * basis.u[0]! + y * basis.u[1]! + z * basis.u[2]!;
        const rv = x * basis.v[0]! + y * basis.v[1]! + z * basis.v[2]!;
        const r = Math.hypot(ru, rv);
        if (r < 0.06) continue; // near-axis bases overlap; ignore
        const az = Math.atan2(rv, ru);
        const bin = Math.floor(((az + Math.PI) / (2 * Math.PI)) * BINS) % BINS;
        covered[bin] = true;
        counted++;
      }
    }
    expect(counted).toBeGreaterThan(40); // the bundle is dense…
    const nCovered = covered.filter(Boolean).length;
    expect(nCovered).toBeGreaterThan(BINS / 3); // …but NOT a closed fan
    expect(nCovered).toBeLessThan(BINS); // gaps are structural
  });

  it('fragments: total triangle area collapses from the crown to late time', () => {
    const area = (f: ImpactSplashFrame): number => {
      let total = 0;
      for (let t = 0; t < f.indices.length; t += 3) {
        const a = f.indices[t]! * 3, b = f.indices[t + 1]! * 3, c = f.indices[t + 2]! * 3;
        const ux = f.positions[b]! - f.positions[a]!, uy = f.positions[b + 1]! - f.positions[a + 1]!, uz = f.positions[b + 2]! - f.positions[a + 2]!;
        const vx = f.positions[c]! - f.positions[a]!, vy = f.positions[c + 1]! - f.positions[a + 1]!, vz = f.positions[c + 2]! - f.positions[a + 2]!;
        const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
        total += 0.5 * Math.hypot(cx, cy, cz);
      }
      return total;
    };
    const crown = area(frame(2024, UP, 0.30));
    const late = area(frame(2024, UP, 1.05));
    expect(crown).toBeGreaterThan(0.004); // a substantial burst at the crown
    expect(late).toBeLessThan(crown * 0.45); // torn into fragments by then
  });

  it('keeps a dense core at the wound mouth at every sampled time', () => {
    for (const t of [0.05, 0.3, 0.7, 1.05]) {
      const f = frame(2024, UP, t);
      let nearOrigin = 0;
      for (let i = 0; i < f.positions.length; i += 3) {
        const d = Math.hypot(
          f.positions[i]! - ORIGIN[0], f.positions[i + 1]! - ORIGIN[1], f.positions[i + 2]! - ORIGIN[2],
        );
        if (d < IMPACT_SPLASH_TUNING.coreRadius * 2.0) nearOrigin++;
      }
      expect(nearOrigin).toBeGreaterThan(20);
    }
  });

  it('emits finite positions with unit normals and unit tangents at every time', () => {
    for (const t of [0.01, 0.15, 0.30, 0.55, 0.80, 1.10]) {
      const f = frame(31, UP, t);
      expect(f.vertexCount).toBe(f.positions.length / 3);
      for (let i = 0; i < f.vertexCount; i++) {
        for (const arr of [f.positions, f.normals, f.tangents]) {
          for (let c = 0; c < 3; c++) expect(Number.isFinite(arr[i * 3 + c]!)).toBe(true);
        }
        const nl = Math.hypot(f.normals[i * 3]!, f.normals[i * 3 + 1]!, f.normals[i * 3 + 2]!);
        expect(nl).toBeGreaterThan(0.99);
        expect(nl).toBeLessThan(1.01);
        const tl = Math.hypot(f.tangents[i * 3]!, f.tangents[i * 3 + 1]!, f.tangents[i * 3 + 2]!);
        expect(tl).toBeGreaterThan(0.99);
        expect(tl).toBeLessThan(1.01);
      }
    }
  });

  it('extends fast first, then slows (burst, not a slow bloom)', () => {
    const reach = (t: number): number => {
      const f = frame(2024, UP, t);
      let maxD = 0;
      for (let i = 0; i < f.positions.length; i += 3) {
        const d = Math.hypot(
          f.positions[i]! - ORIGIN[0], f.positions[i + 1]! - ORIGIN[1], f.positions[i + 2]! - ORIGIN[2],
        );
        if (d > maxD) maxD = d;
      }
      return maxD;
    };
    const early = reach(0.06);
    const crown = reach(0.30);
    const settled = reach(0.60);
    expect(early).toBeGreaterThan(0.02);
    expect(crown).toBeGreaterThan(early * 1.5);
    expect(settled).toBeLessThan(crown * 1.35);
  });
});

describe('impact splash — origin and direction transform', () => {
  it('translates rigidly with the origin (positions only)', () => {
    const evA = createImpactSplashEvent(ORIGIN, UP, 7);
    const evB = createImpactSplashEvent([0.6, 2.2, -1.1], UP, 7);
    evA.time = 0.4; evB.time = 0.4;
    const a = buildImpactSplashFrame(evA)!;
    const b = buildImpactSplashFrame(evB)!;
    const dx = b.positions[0]! - a.positions[0]!;
    const dy = b.positions[1]! - a.positions[1]!;
    const dz = b.positions[2]! - a.positions[2]!;
    for (let i = 0; i < a.positions.length; i += 3) {
      expect(b.positions[i]! - a.positions[i]!).toBeCloseTo(dx, 5);
      expect(b.positions[i + 1]! - a.positions[i + 1]!).toBeCloseTo(dy, 5);
      expect(b.positions[i + 2]! - a.positions[i + 2]!).toBeCloseTo(dz, 5);
    }
  });

  it('sprays out along the impact normal for up, sideways and diagonal impacts', () => {
    for (const dir of [UP, RIGHT, [0.2, 0.9, -0.3] as const]) {
      const f = frame(555, dir, 0.30);
      const basis = impactSplashBasis(dir);
      let alongW = 0;
      const n = f.positions.length / 3;
      for (let i = 0; i < n; i++) {
        const x = f.positions[i * 3]! - ORIGIN[0];
        const y = f.positions[i * 3 + 1]! - ORIGIN[1];
        const z = f.positions[i * 3 + 2]! - ORIGIN[2];
        const w = x * basis.w[0]! + y * basis.w[1]! + z * basis.w[2]!;
        if (w > -0.02) alongW++;
      }
      // Essentially the whole burst leaves on the OUTWARD side of the wound.
      expect(alongW / n).toBeGreaterThan(0.93);
    }
  });

  it('normalises a non-unit direction and falls back to up when degenerate', () => {
    const a = frame(9, [0, 0, 7], 0.3);
    const b = frame(9, [0, 0, 1], 0.3);
    expect(Array.from(a.positions)).toEqual(Array.from(b.positions));
    const c = frame(9, [0, 0, 0], 0.3);
    const d = frame(9, [0, 1, 0], 0.3);
    expect(Array.from(c.positions)).toEqual(Array.from(d.positions));
  });

  it('reads as a bounded wound burst, not a room-filling explosion', () => {
    for (const t of [0.25, 0.6, 0.95]) {
      const f = frame(12345, UP, t);
      for (let i = 0; i < f.positions.length; i += 3) {
        const d = Math.hypot(
          f.positions[i]! - ORIGIN[0], f.positions[i + 1]! - ORIGIN[1], f.positions[i + 2]! - ORIGIN[2],
        );
        expect(d).toBeLessThan(1.0);
      }
      for (let k = 0; k < f.dropletCount; k++) {
        const o = k * IMPACT_SPLASH_DROPLET_STRIDE;
        const d = Math.hypot(
          f.droplets[o]! - ORIGIN[0], f.droplets[o + 1]! - ORIGIN[1], f.droplets[o + 2]! - ORIGIN[2],
        );
        expect(d).toBeLessThan(1.6);
      }
    }
  });
});

describe('impact splash — dissolve ramp, droplets and material alpha plumbing', () => {
  it('opens the dissolve continuously and monotonically', () => {
    let last = -1;
    for (let p = 0; p <= 1.0001; p += 0.01) {
      const d = impactSplashDissolveAt(p);
      expect(d).toBeGreaterThanOrEqual(last);
      expect(d).toBeLessThanOrEqual(1);
      last = d;
    }
    expect(impactSplashDissolveAt(0)).toBe(0);
    expect(impactSplashDissolveAt(1)).toBe(1);
  });

  it('shapes the dissolve ramp back-loaded (solid burst, then fragments)', () => {
    const pts = IMPACT_SPLASH_DISSOLVE_POINTS;
    expect(pts.length).toBeGreaterThanOrEqual(5);
    expect(pts[0]![1]).toBe(0);
    expect(pts[pts.length - 1]![1]).toBe(1);
    // At the crown moment (progress ~0.26 = 0.30s / 1.15s) the mass is still
    // mostly connected: dissolve under 0.2.
    expect(impactSplashDissolveAt(0.30 / IMPACT_SPLASH_TUNING.lifetimeSec)).toBeLessThan(0.2);
    // By 0.8 of the lifetime it is mostly gone.
    expect(impactSplashDissolveAt(0.8)).toBeGreaterThan(0.6);
  });

  it('wires the computed alpha to the EXPLICIT opacityNode, not colorNode alone', () => {
    const layer = createImpactSplashLayer();
    try {
      const m = layer.sheetMaterial;
      expect(m.opacityNode).not.toBeNull();
      expect(m.alphaTest).toBe(0.5);
      expect(m.transparent).toBe(false);
      expect(m.depthWrite).toBe(true);
      expect(m.depthTest).toBe(true);
    } finally {
      layer.dispose();
    }
  });

  it('exposes a soft-particle fade switch that is inert at 0 (blood-curl-spike)', () => {
    const layer = createImpactSplashLayer();
    try {
      // The layer builds the translucent membranes/mist/cards with the shared
      // soft-fade node multiplied in; the uniform defaults to 0 (inert) and
      // setSoftFade clamps a live value. No GPU is needed for either.
      expect(typeof layer.setSoftFade).toBe('function');
      layer.setSoftFade(0.4);
      layer.setSoftFade(-1);   // clamps, never a divide-by-zero
      layer.setSoftFade(Number.NaN);
      expect(layer.sheetMaterial.opacityNode).not.toBeNull();
    } finally {
      layer.dispose();
    }
  });

  it('emits many small droplets spread across the tear window (trailing spray)', () => {
    const f = frame(12345, UP, 0.9);
    expect(f.dropletCount).toBeGreaterThanOrEqual(60);
    expect(f.dropletCount).toBeLessThanOrEqual(IMPACT_SPLASH_MAX_DROPLETS);
    for (let k = 0; k < f.dropletCount; k++) {
      const size = f.droplets[k * IMPACT_SPLASH_DROPLET_STRIDE + 3]!;
      expect(size).toBeGreaterThan(0);
      expect(size).toBeLessThan(0.02); // fine spray, not beads
    }
    // Early in the event only the first-born droplets exist.
    const early = frame(12345, UP, 0.12);
    expect(early.dropletCount).toBeLessThan(f.dropletCount);
  });

  it('detaches droplets on a damped gravity arc with a recorded launch velocity', () => {
    const t = 0.5;
    const f = frame(777, UP, t);
    expect(f.dropletCount).toBeGreaterThan(0);
    const g = IMPACT_SPLASH_TUNING.dropletGravity;
    const drag = 1.15; // the documented linear-drag model, mirrored here
    for (let k = 0; k < f.dropletCount; k++) {
      const o = k * IMPACT_SPLASH_DROPLET_STRIDE;
      const vx = f.droplets[o + 4]!, vy = f.droplets[o + 5]!, vz = f.droplets[o + 6]!;
      expect(Math.hypot(vx, vy, vz)).toBeGreaterThan(0.2);
      // Reverse the damped ballistic integration: birth = now - age for some
      // age in the tear window, and the reversed position must sit near the
      // burst (the drag decelerates travel, so this converges quickly).
      const px = f.droplets[o]!, py = f.droplets[o + 1]!, pz = f.droplets[o + 2]!;
      let ok = false;
      for (let age = 0.01; age <= t; age += 0.01) {
        const travel = (1 - Math.exp(-drag * age)) / drag;
        const bx = px - vx * travel;
        const by = py - (vy * travel - 0.5 * g * age * age);
        const bz = pz - vz * travel;
        const d = Math.hypot(bx - ORIGIN[0], by - ORIGIN[1], bz - ORIGIN[2]);
        if (d < IMPACT_SPLASH_TUNING.radiusMax * 1.35) { ok = true; break; }
      }
      expect(ok).toBe(true);
    }
  });
});

describe('impact splash — lifetime, cleanup and budget', () => {
  it('dies exactly at the bounded lifetime and never past it', () => {
    const ev = createImpactSplashEvent(ORIGIN, UP, 5);
    expect(stepImpactSplashEvent(ev, 0.5)).toBe(true);
    expect(stepImpactSplashEvent(ev, IMPACT_SPLASH_TUNING.lifetimeSec)).toBe(false);
    expect(ev.time).toBe(IMPACT_SPLASH_TUNING.lifetimeSec);
    expect(buildImpactSplashFrame(ev)).toBeNull();
  });

  it('rejects a non-positive lifetime and negative time', () => {
    // An explicitly non-positive lifetime creates an ALREADY-DEAD event.
    const dead = createImpactSplashEvent(ORIGIN, UP, 5, { lifetime: -1 });
    expect(dead.lifetime).toBe(0);
    expect(stepImpactSplashEvent(dead, 0.1)).toBe(false);
    expect(buildImpactSplashFrame(dead)).toBeNull();
    // A non-finite lifetime falls back to the tuning default.
    const fallback = createImpactSplashEvent(ORIGIN, UP, 5, { lifetime: NaN });
    expect(fallback.lifetime).toBe(IMPACT_SPLASH_TUNING.lifetimeSec);
    const ev = createImpactSplashEvent(ORIGIN, UP, 5);
    ev.time = -0.1;
    expect(buildImpactSplashFrame(ev)).toBeNull();
  });

  it('stays inside the documented vertex/triangle/droplet budgets', () => {
    const cap = impactSplashMaxVerticesPerEvent();
    expect(cap).toBeLessThanOrEqual(8192 + 8);
    for (const t of [0.02, 0.3, 0.7, 1.1]) {
      const f = frame(2024, UP, t);
      expect(f.vertexCount).toBeLessThanOrEqual(cap);
      expect(f.indices.length).toBe(f.triangleCount * 3);
      expect(f.dropletCount).toBeLessThanOrEqual(IMPACT_SPLASH_MAX_DROPLETS);
    }
  });
});

describe('impact splash — layer event API and independent baseline', () => {
  it('hidden crown skips mesh writes and keeps the same spray through shrink and regrowth', () => {
    const layer = createImpactSplashLayer();
    const camera = new THREE.PerspectiveCamera();
    const crown = layer.object.children.find(c => (c as THREE.Mesh).material === layer.sheetMaterial) as THREE.Mesh;
    const spray = layer.object.children.filter(c => (c as THREE.InstancedMesh).isInstancedMesh &&
      ((c as THREE.Mesh).geometry.type === 'IcosahedronGeometry' || c.renderOrder === 3)) as THREE.InstancedMesh[];
    const positions = crown.geometry.getAttribute('position') as THREE.BufferAttribute;
    const snapshot = () => ({
      vertices: layer.vertexCount,
      instances: spray.map(m => m.instanceMatrix.array.slice(0, m.count * 16)),
    });
    try {
      expect(spray).toHaveLength(2);
      for (const n of [3, 1, 0, 5]) {
        layer.clear();
        for (let i = 0; i < n; i++) layer.emit(ORIGIN, UP, 400 + i).time = 0.3 + i * 0.04;
        crown.visible = false;
        const version = positions.version;
        layer.sync(camera);
        expect(positions.version).toBe(version);
        const fast = snapshot();
        expect(layer.dropletCount > 0).toBe(n > 0);
        crown.visible = true;
        layer.sync(camera);
        expect(positions.version).toBeGreaterThan(version);
        expect(snapshot()).toEqual(fast);
      }
    } finally {
      layer.dispose();
    }
  });

  it('emits, caps and cleans up events through the production API', () => {
    const layer = createImpactSplashLayer();
    try {
      layer.sync(new THREE.PerspectiveCamera());
      expect(layer.dropletCount).toBe(0);
      for (let i = 0; i < IMPACT_SPLASH_MAX_EVENTS + 6; i++) layer.emit(ORIGIN, UP, i);
      expect(layer.eventCount).toBe(IMPACT_SPLASH_MAX_EVENTS);
      layer.step(0.55);
      layer.sync(new THREE.PerspectiveCamera());
      expect(layer.vertexCount).toBeGreaterThan(0);
      expect(layer.dropletCount).toBeGreaterThan(0);
      layer.step(IMPACT_SPLASH_TUNING.lifetimeSec);
      expect(layer.eventCount).toBe(0);
      layer.sync(new THREE.PerspectiveCamera());
      expect(layer.vertexCount).toBe(0);
      expect(layer.dropletCount).toBe(0);
    } finally {
      layer.dispose();
    }
  });

  it('never mutates the shipped IMPACT_GOUT / WOUND_BLEED baselines', () => {
    const goutBefore = JSON.parse(JSON.stringify(IMPACT_GOUT)) as unknown;
    const bleedBefore = JSON.parse(JSON.stringify(WOUND_BLEED)) as unknown;
    const layer = createImpactSplashLayer();
    try {
      for (let seed = 0; seed < 6; seed++) {
        const ev = createImpactSplashEvent([seed, 1, seed * 0.1], [0.2, 0.9, -0.3], seed);
        for (let t = 0; t < IMPACT_SPLASH_TUNING.lifetimeSec; t += 0.05) {
          ev.time = t;
          buildImpactSplashFrame(ev);
        }
        stepImpactSplashEvent(ev, 0.4);
        layer.emit([0, 1, 0], [0, 1, 0], seed);
        layer.step(0.3);
      }
    } finally {
      layer.dispose();
    }
    expect(IMPACT_GOUT).toEqual(goutBefore);
    expect(WOUND_BLEED).toEqual(bleedBefore);
  });
});

describe('impact splash layer — sprite mode', () => {
  const never = () => new Promise<never>(() => {});
  const cam = () => { const c = new THREE.PerspectiveCamera(60, 4 / 3, 0.1, 50); c.position.set(0, 1.3, 3); c.updateMatrixWorld(); return c; };

  it('defaults to the procedural sprites and builds no sheet view', () => {
    const layer = createImpactSplashLayer({ sheetLoad: never, shedLoad: never });
    expect(layer.spriteMode).toBe('procedural');
    layer.emit([0, 1.35, 0.55], [0, 0, 1], 12345).time = 0.3;
    layer.sync(cam());
    expect(layer.object.getObjectByName('blood-sheets')).toBeUndefined();
    expect(layer.object.getObjectByName('splash-sprites')!.visible).toBe(true);
    layer.dispose();
  });

  it('switching to sheets hides the procedural cards and shows the sheet mesh', () => {
    const layer = createImpactSplashLayer({ sheetLoad: never, shedLoad: never });
    layer.emit([0, 1.35, 0.55], [0, 0, 1], 12345).time = 0.3;
    layer.setSpriteMode('sheets');
    layer.sync(cam());
    const sheets = layer.object.getObjectByName('blood-sheets')!;
    const cards = layer.object.getObjectByName('splash-sprites')!;
    expect(sheets.visible).toBe(true);
    expect(cards.visible).toBe(false);
    expect((cards as THREE.InstancedMesh).count).toBe(0);
    // the small droplets stay in both modes
    expect(layer.dropletCount).toBeGreaterThan(0);
    layer.dispose();
  });

  it('switching back restores the procedural cards', () => {
    const layer = createImpactSplashLayer({ sheetLoad: never, shedLoad: never });
    layer.emit([0, 1.35, 0.55], [0, 0, 1], 12345).time = 0.3;
    layer.setSpriteMode('sheets'); layer.sync(cam());
    layer.setSpriteMode('procedural'); layer.sync(cam());
    expect(layer.object.getObjectByName('blood-sheets')!.visible).toBe(false);
    expect((layer.object.getObjectByName('splash-sprites') as THREE.InstancedMesh).count).toBeGreaterThan(0);
    layer.dispose();
  });

  it('draws sheet cards once the atlases arrive', async () => {
    const meta = { version: 1 as const, burst: 'impact', cols: 8, rows: 4, cell: 256, pad: 2, frames: 32, fps: 40, worldSize: 0.9 };
    const tex = () => new THREE.DataTexture(new Uint8Array(4), 1, 1);
    const layer = createImpactSplashLayer({
      shedLoad: never,
      sheetLoad: async () => ({
        side: { tex: tex(), meta: { ...meta, view: 'side' as const, anchor: [0.5, 0.1] as const } },
        front: { tex: tex(), meta: { ...meta, view: 'front' as const, anchor: [0.5, 0.5] as const } },
      }),
    });
    layer.emit([0, 1.35, 0.55], [0, 1, 0], 12345).time = 0.3;
    layer.setSpriteMode('sheets');
    await Promise.resolve(); await Promise.resolve();
    layer.sync(cam());
    expect((layer.object.getObjectByName('blood-sheets') as THREE.InstancedMesh).count).toBe(1);
    layer.dispose();
  });

  it('a heavy (explosion) hit draws its second card, at the profile opacity', async () => {
    const meta = { version: 1 as const, burst: 'impact', cols: 8, rows: 4, cell: 256, pad: 2, frames: 32, fps: 40, worldSize: 0.9 };
    const tex = () => new THREE.DataTexture(new Uint8Array(4), 1, 1);
    const layer = createImpactSplashLayer({
      shedLoad: never,
      sheetLoad: async () => ({
        side: { tex: tex(), meta: { ...meta, view: 'side' as const, anchor: [0.5, 0.1] as const } },
        front: { tex: tex(), meta: { ...meta, view: 'front' as const, anchor: [0.5, 0.5] as const } },
      }),
    });
    layer.emit([0, 1.35, 0.55], [0, 1, 0], 12345, { profile: { style: 'explosion', opacity: 0.5 } }).time = 0.3;
    layer.setSpriteMode('sheets');
    await Promise.resolve(); await Promise.resolve();
    layer.sync(cam());
    const mesh = layer.object.getObjectByName('blood-sheets') as THREE.InstancedMesh;
    expect(mesh.count).toBe(2);
    const mix = mesh.geometry.getAttribute('sheetMix');
    expect(mix.getZ(0)).toBeCloseTo(0.5, 5);
    layer.dispose();
  });

  it('reports neither ready nor failed before the sheet view exists, and while it loads', () => {
    const layer = createImpactSplashLayer({ sheetLoad: never, shedLoad: never });
    expect(layer.sheetsReady).toBe(false);
    expect(layer.sheetsFailed).toBe(false);
    layer.setSpriteMode('sheets');
    expect(layer.sheetsReady).toBe(false);
    expect(layer.sheetsFailed).toBe(false);
    layer.dispose();
  });

  it('reports ready once the atlases arrive', async () => {
    const meta = { version: 1 as const, burst: 'impact', cols: 8, rows: 4, cell: 256, pad: 2, frames: 32, fps: 40, worldSize: 0.9 };
    const tex = () => new THREE.DataTexture(new Uint8Array(4), 1, 1);
    const layer = createImpactSplashLayer({
      shedLoad: never,
      sheetLoad: async () => ({
        side: { tex: tex(), meta: { ...meta, view: 'side' as const, anchor: [0.5, 0.1] as const } },
        front: { tex: tex(), meta: { ...meta, view: 'front' as const, anchor: [0.5, 0.5] as const } },
      }),
    });
    layer.setSpriteMode('sheets');
    await Promise.resolve(); await Promise.resolve();
    expect(layer.sheetsReady).toBe(true);
    expect(layer.sheetsFailed).toBe(false);
    layer.dispose();
  });

  it('a rejecting loader gives sheetsFailed, logs once, and draws nothing', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const layer = createImpactSplashLayer({ shedLoad: never, sheetLoad: () => Promise.reject(new Error('HTTP 404')) });
      layer.emit([0, 1.35, 0.55], [0, 1, 0], 12345).time = 0.3;
      expect(() => layer.setSpriteMode('sheets')).not.toThrow();
      await Promise.resolve(); await Promise.resolve();
      expect(layer.sheetsFailed).toBe(true);
      expect(layer.sheetsReady).toBe(false);
      layer.sync(cam());
      // selecting the mode again does not start a second load or a second log
      layer.setSpriteMode('procedural'); layer.setSpriteMode('sheets');
      await Promise.resolve(); await Promise.resolve();
      layer.sync(cam());
      expect((layer.object.getObjectByName('blood-sheets') as THREE.InstancedMesh).count).toBe(0);
      expect(spy).toHaveBeenCalledTimes(1);
      layer.dispose();
    } finally { spy.mockRestore(); }
  });

  it('a loader that throws synchronously is a failed load, not a throw out of setSpriteMode', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const layer = createImpactSplashLayer({ shedLoad: never, sheetLoad: () => { throw new Error('no loader here'); } });
      expect(() => layer.setSpriteMode('sheets')).not.toThrow();
      expect(layer.spriteMode).toBe('sheets');
      await Promise.resolve(); await Promise.resolve();
      expect(layer.sheetsFailed).toBe(true);
      expect(layer.sheetsReady).toBe(false);
      expect(spy).toHaveBeenCalledTimes(1);
      layer.dispose();
    } finally { spy.mockRestore(); }
  });
});

describe('impact splash layer — sheet landings', () => {
  const meta = { version: 1 as const, burst: 'impact', cols: 8, rows: 4, cell: 256, pad: 2, frames: 32, fps: 40, worldSize: 0.9 };
  const tex = () => new THREE.DataTexture(new Uint8Array(4), 1, 1);
  const sheetLoad = async () => ({
    side: { tex: tex(), meta: { ...meta, view: 'side' as const, anchor: [0.5, 0.1] as const } },
    front: { tex: tex(), meta: { ...meta, view: 'front' as const, anchor: [0.5, 0.5] as const } },
  });
  // two pieces that sit still for the whole flipbook: one at the wound, one 0.4 cells up a vertical spray
  const still = (z: number) => ({ kind: 'drop' as const, r: 0.02, first: 0, path: Array.from({ length: 32 }, () => [0, 0, z]).flat() });
  const shed = { version: 1 as const, burst: 'impact', frames: 32, fps: 40, pieces: [still(0), still(0.4)] };
  const settle = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };
  const fallTime = (h: number) => BLOOD_SHEET_TUNING.fallDelay + Math.sqrt(2 * h / BLOOD_SHEET_TUNING.fallGravity);

  it('plays each event on one of several bursts, by seed, loading each by name and skipping a failed one', async () => {
    const asked: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const load = async (name?: string) => { asked.push(name!); if (name === 'gone') throw new Error('no atlas'); return sheetLoad(); };
      const layer = createImpactSplashLayer({ sheetLoad: load, shedLoad: async () => shed, bursts: ['impact', 'b', 'gone'] });
      for (let seed = 0; seed < 24; seed++) layer.emit([0, 1.35, 0.55], [0, 0, 1], seed, { floorY: 0 }).time = 0.3;
      layer.setSpriteMode('sheets');
      await settle();
      expect(asked).toEqual(['impact', 'b', 'gone']);
      const c = new THREE.PerspectiveCamera(60, 4 / 3, 0.1, 50); c.position.set(0, 1.3, 3); c.updateMatrixWorld();
      layer.sync(c);
      const count = (name: string) => (layer.object.getObjectByName(name) as THREE.InstancedMesh).count;
      const a = count('blood-sheets'), b = count('blood-sheets-b');
      expect(a).toBeGreaterThan(0); expect(b).toBeGreaterThan(0);
      expect(count('blood-sheets-gone')).toBe(0);
      expect(layer.sheetsReady).toBe(true); expect(layer.sheetsFailed).toBe(false);
      layer.dispose();
    } finally { spy.mockRestore(); }
  });

  it('an event keeps the floor it was emitted with, and has no such key without one', () => {
    expect(createImpactSplashEvent([0, 1, 0], [0, 1, 0], 1, { floorY: 0.25 }).floorY).toBe(0.25);
    expect('floorY' in createImpactSplashEvent([0, 1, 0], [0, 1, 0], 1)).toBe(false);
    expect('floorY' in createImpactSplashEvent([0, 1, 0], [0, 1, 0], 1, { floorY: NaN })).toBe(false);
  });

  it('gives the landings of the live events up to each event\'s own time, stepped or scrubbed', async () => {
    const layer = createImpactSplashLayer({ sheetLoad, shedLoad: async () => shed });
    const ev = layer.emit([0, 0.5, 0], [0, 1, 0], 12345, { floorY: 0 });
    layer.setSpriteMode('sheets');
    await settle();
    expect(layer.sheetLandings()).toEqual([]);                       // nothing has landed at t = 0
    const all = layer.sheetLandingsOf(ev);
    expect(all).toHaveLength(2);
    expect(all[0]!.time).toBeCloseTo(fallTime(0.5), 6);
    expect(all[0]!.pos).toEqual([0, 0, 0]);
    expect(all[1]!.time).toBeGreaterThan(all[0]!.time);
    // scrubbed: the lab sets the time by hand
    ev.time = (all[0]!.time + all[1]!.time) / 2;
    expect(layer.sheetLandings()).toEqual([all[0]]);
    ev.time = ev.lifetime;
    expect(layer.sheetLandings()).toEqual(all);
    ev.time = 0.1;
    expect(layer.sheetLandings()).toEqual([]);                       // scrubbing back takes them away
    // stepped
    layer.step(all[0]!.time - 0.1 + 0.01);
    expect(layer.sheetLandings()).toEqual([all[0]]);
    layer.step(5);                                                   // the event dies; its marks leave the list
    expect(layer.eventCount).toBe(0);
    expect(layer.sheetLandings()).toEqual([]);
    layer.dispose();
  });

  it('gives none for an event without a floor, in procedural mode, or before the files arrive', async () => {
    const never = () => new Promise<never>(() => {});
    const layer = createImpactSplashLayer({ sheetLoad, shedLoad: async () => shed });
    const noFloor = layer.emit([0, 0.5, 0], [0, 1, 0], 1); noFloor.time = 1.1;
    const floored = layer.emit([0, 0.5, 0], [0, 1, 0], 2, { floorY: 0 }); floored.time = 1.1;
    expect(layer.sheetLandings()).toEqual([]);                       // procedural mode: nothing is even loaded
    layer.setSpriteMode('sheets');
    expect(layer.sheetLandings()).toEqual([]);                       // loading
    await settle();
    expect(layer.sheetLandings()).toHaveLength(2);
    expect(layer.sheetLandingsOf(noFloor)).toEqual([]);
    layer.setSpriteMode('procedural');
    expect(layer.sheetLandings()).toEqual([]);
    layer.dispose();
    const waiting = createImpactSplashLayer({ sheetLoad, shedLoad: never });
    waiting.emit([0, 0.5, 0], [0, 1, 0], 2, { floorY: 0 }).time = 1.1;
    waiting.setSpriteMode('sheets');
    await settle();
    expect(waiting.sheetsReady).toBe(true);
    expect(waiting.sheetLandings()).toEqual([]);
    waiting.dispose();
  });

  it('a missing shed file leaves the sheets drawing and the landings empty', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      for (const shedLoad of [() => Promise.reject(new Error('HTTP 404')), () => { throw new Error('no loader'); }]) {
        const layer = createImpactSplashLayer({ sheetLoad, shedLoad });
        layer.emit([0, 0.5, 0], [0, 1, 0], 2, { floorY: 0 }).time = 0.3;
        expect(() => layer.setSpriteMode('sheets')).not.toThrow();
        await settle();
        const cam = new THREE.PerspectiveCamera(60, 4 / 3, 0.1, 50); cam.position.set(0, 1.3, 3); cam.updateMatrixWorld();
        layer.sync(cam);
        expect(layer.sheetsReady).toBe(true);
        expect(layer.sheetsFailed).toBe(false);
        expect((layer.object.getObjectByName('blood-sheets') as THREE.InstancedMesh).count).toBe(1);
        expect(layer.sheetLandings()).toEqual([]);
        layer.dispose();
      }
      expect(warn).toHaveBeenCalledTimes(2);
    } finally { warn.mockRestore(); }
  });

  it('drops the small droplets with the sheet in sheets mode only, and ends them at the floor', async () => {
    const cam = new THREE.PerspectiveCamera(60, 4 / 3, 0.1, 50); cam.position.set(0, 1.3, 3); cam.updateMatrixWorld();
    const ys = (mode: 'procedural' | 'sheets', floorY?: number) => {
      const layer = createImpactSplashLayer({ sheetLoad, shedLoad: async () => shed });
      layer.emit([0, 1.35, 0.55], [0, 0, 1], 12345, floorY === undefined ? {} : { floorY }).time = 0.5;
      layer.setSpriteMode(mode);
      layer.sync(cam);
      const mesh = layer.object.children.find((o) => (o as THREE.InstancedMesh).isInstancedMesh && (o as THREE.InstancedMesh).geometry.type === 'IcosahedronGeometry') as THREE.InstancedMesh;
      const out = Array.from({ length: layer.dropletCount }, (_, i) => mesh.instanceMatrix.array[i * 16 + 13]!);
      layer.dispose();
      return out;
    };
    const base = ys('procedural'), fallen = ys('sheets');
    expect(base.length).toBeGreaterThan(0);
    expect(ys('procedural', 0)).toEqual(base);                       // the floor changes nothing for the procedural look
    expect(fallen).toHaveLength(base.length);
    const drop = 0.5 * BLOOD_SHEET_TUNING.fallGravity * (0.5 - BLOOD_SHEET_TUNING.fallDelay) ** 2;
    fallen.forEach((y, i) => expect(base[i]! - y).toBeCloseTo(drop, 5));
    // a floor just under the wound's fallen height swallows the lower droplets
    const cut = ys('sheets', 1.35 - drop);
    expect(cut.length).toBeLessThan(base.length);
    for (const y of cut) expect(y).toBeGreaterThan(1.35 - drop);
  });

  it('passes the floor to the cards: a sheet over a floor is still drawn after its flipbook has run out', async () => {
    const cam = new THREE.PerspectiveCamera(60, 4 / 3, 0.1, 50); cam.position.set(0, 1.3, 3); cam.updateMatrixWorld();
    const count = async (floorY?: number) => {
      const layer = createImpactSplashLayer({ sheetLoad, shedLoad: async () => shed });
      layer.emit([0, 5, 0], [1, 0, 0], 12345, floorY === undefined ? {} : { floorY }).time = 0.9;
      layer.setSpriteMode('sheets');
      await settle();
      layer.sync(cam);
      const mesh = layer.object.getObjectByName('blood-sheets') as THREE.InstancedMesh;
      const n = mesh.count, floor = mesh.geometry.getAttribute('sheetRight').getW(0);
      layer.dispose();
      return { n, floor };
    };
    expect(await count()).toMatchObject({ n: 0 });
    expect(await count(0.5)).toEqual({ n: 1, floor: 0.5 });
  });
});

describe('impact splash layer — an event\'s mix layers', () => {
  const meta = { version: 1 as const, burst: 'impact', cols: 8, rows: 4, cell: 256, pad: 2, frames: 32, fps: 40, worldSize: 0.9 };
  const tex = () => new THREE.DataTexture(new Uint8Array(4), 1, 1);
  const sheetLoad = async () => ({
    side: { tex: tex(), meta: { ...meta, view: 'side' as const, anchor: [0.5, 0.1] as const } },
    front: { tex: tex(), meta: { ...meta, view: 'front' as const, anchor: [0.5, 0.5] as const } },
  });
  const still = (z: number) => ({ kind: 'drop' as const, r: 0.02, first: 0, path: Array.from({ length: 32 }, () => [0, 0, z]).flat() });
  const shed = { version: 1 as const, burst: 'impact', frames: 32, fps: 40, pieces: [still(0), still(0.4)] };
  const settle = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };
  const cam = () => { const c = new THREE.PerspectiveCamera(60, 4 / 3, 0.1, 50); c.position.set(3, 1.35, 0.55); c.updateMatrixWorld(); return c; };   // square on to the spray: side cards only
  const all = { sheets: 'single' as const, sheetScale: 1, droplets: true, mist: 0, marks: true };
  const sheetsOf = (layer: ReturnType<typeof createImpactSplashLayer>) => layer.object.getObjectByName('blood-sheets') as THREE.InstancedMesh;

  it('an event has no layers key unless it was emitted with one, and keeps a copy of what it was given', () => {
    expect('layers' in createImpactSplashEvent([0, 1, 0], [0, 1, 0], 1, { floorY: 0 })).toBe(false);
    const given = { ...all, mist: 1 };
    const ev = createImpactSplashEvent([0, 1, 0], [0, 1, 0], 1, { floorY: 0, layers: given });
    expect(ev.layers).toEqual(given);
    expect(ev.layers).not.toBe(given);
    expect(ev.floorY).toBe(0);
  });

  it('sheets off draws no card, single one, heavy two, and the size multiplier scales the card', async () => {
    const run = async (layers: typeof all | { sheets: 'off' | 'single' | 'heavy'; sheetScale: number; droplets: boolean; mist: number; marks: boolean }) => {
      const layer = createImpactSplashLayer({ sheetLoad, shedLoad: async () => shed });
      layer.setSheetCamSlide(0); // the slide scales each card by its own distance; this compares sizes
      layer.emit([0, 1.35, 0.55], [0, 0, 1], 12345, { floorY: 0, layers }).time = 0.3;
      layer.setSpriteMode('sheets');
      await settle();
      layer.sync(cam());
      const mesh = sheetsOf(layer);
      const out = { n: mesh.count, edge: Math.hypot(mesh.instanceMatrix.array[0]!, mesh.instanceMatrix.array[1]!, mesh.instanceMatrix.array[2]!) };
      layer.dispose();
      return out;
    };
    expect((await run({ ...all, sheets: 'off' })).n).toBe(0);
    const one = await run(all);
    expect(one.n).toBe(1);
    expect((await run({ ...all, sheets: 'heavy' })).n).toBe(2);
    const big = await run({ ...all, sheetScale: 2 });
    expect(big.edge).toBeCloseTo(one.edge * 2, 5);
  });

  it('a heavy card comes from the layers, not from the profile, when an event has them', async () => {
    const layer = createImpactSplashLayer({ sheetLoad, shedLoad: async () => shed });
    layer.emit([0, 1.35, 0.55], [0, 0, 1], 1, { floorY: 0, layers: all, profile: { style: 'explosion' } }).time = 0.3;
    layer.setSpriteMode('sheets');
    await settle();
    layer.sync(cam());
    expect(sheetsOf(layer).count).toBe(1);
    layer.dispose();
  });

  it('marks off, or no baked burst, leaves no landings; marks on leaves them, spread by the size', async () => {
    const landings = async (layers: typeof all | { sheets: 'off'; sheetScale: number; droplets: boolean; mist: number; marks: boolean }) => {
      const layer = createImpactSplashLayer({ sheetLoad, shedLoad: async () => shed });
      const ev = layer.emit([0, 0.5, 0], [0, 1, 0], 12345, { floorY: 0, layers });
      layer.setSpriteMode('sheets');
      await settle();
      ev.time = ev.lifetime;
      const out = layer.sheetLandings().slice();
      layer.dispose();
      return out;
    };
    expect(await landings(all)).toHaveLength(2);
    expect(await landings({ ...all, marks: false })).toEqual([]);
    expect(await landings({ ...all, sheets: 'off' })).toEqual([]);
    // the piece 0.4 cells up the spray starts higher on a larger card, so it lands later
    expect((await landings({ ...all, sheetScale: 2 }))[1]!.time).toBeGreaterThan((await landings(all))[1]!.time);
  });

  it('droplets off draws no small droplets (and none of their faint mist)', () => {
    const count = (droplets: boolean) => {
      const layer = createImpactSplashLayer({ sheetLoad, shedLoad: async () => shed });
      layer.emit([0, 1.35, 0.55], [0, 0, 1], 12345, { layers: { ...all, droplets } }).time = 0.3;
      layer.sync(cam());
      const mistQuads = layer.object.children.filter((o) => (o as THREE.InstancedMesh).isInstancedMesh && (o as THREE.InstancedMesh).geometry.type === 'PlaneGeometry' && o.renderOrder === 3) as THREE.InstancedMesh[];
      const out = { droplets: layer.dropletCount, mist: mistQuads.reduce((a, q) => a + q.count, 0) };
      layer.dispose();
      return out;
    };
    expect(count(true).droplets).toBeGreaterThan(0);
    expect(count(false)).toEqual({ droplets: 0, mist: 0 });
  });

  it('builds the mist cloud only for an event that asks for one, and draws its puffs behind and in front', () => {
    const layer = createImpactSplashLayer({ sheetLoad, shedLoad: async () => shed });
    const plain = layer.emit([0, 1.35, 0.55], [0, 0, 1], 1); plain.time = 0.05;
    layer.sync(cam());
    expect(layer.object.getObjectByName('impact-mist')).toBeUndefined();
    expect(layer.mistPuffCount).toBe(0);
    const misty = layer.emit([0, 1.35, 0.55], [0, 0, 1], 2, { layers: { ...all, mist: 1 } }); misty.time = 0.05;
    layer.sync(cam());
    const back = layer.object.getObjectByName('impact-mist-back') as THREE.InstancedMesh;
    const front = layer.object.getObjectByName('impact-mist-front') as THREE.InstancedMesh;
    expect(back.count).toBe(IMPACT_MIST.back);
    expect(front.count).toBe(IMPACT_MIST.front);
    expect(layer.mistPuffCount).toBe(IMPACT_MIST.back + IMPACT_MIST.front);
    // the order is the look: the cloud frames the baked sheets (order 2), the veil is over them
    expect(back.renderOrder).toBeLessThan(2);
    expect(front.renderOrder).toBeGreaterThan(2);
    expect((back.material as THREE.Material).depthWrite).toBe(false);
    expect((back.material as THREE.Material).transparent).toBe(true);
    // scrubbed past the cloud's life: nothing left to draw
    misty.time = 1.0;
    layer.sync(cam());
    expect(layer.mistPuffCount).toBe(0);
    layer.dispose();
  });
});

describe('blood sheets — the default shed loader', () => {
  const good = { version: 1, burst: 'impact', frames: 32, fps: 40, pieces: [{ kind: 'lump', r: 0.02, first: 0, path: [0, 0, 0] }] };
  it('fetches and validates <burst>-shed.json', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => { urls.push(url); return { ok: true, status: 200, json: async () => good }; });
    try {
      expect(await loadBloodSheetShed()).toEqual(good);
      expect(urls).toEqual(['/assets/lab/blood-sheets/impact-shed.json']);
    } finally { vi.unstubAllGlobals(); }
  });
  it('rejects on a 404 and on a malformed file', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: false, status: 404 }));
    try { await expect(loadBloodSheetShed()).rejects.toThrow(/404/); } finally { vi.unstubAllGlobals(); }
    vi.stubGlobal('fetch', async () => ({ ok: true, status: 200, json: async () => ({ ...good, version: 9 }) }));
    try { await expect(loadBloodSheetShed()).rejects.toThrow(/version/); } finally { vi.unstubAllGlobals(); }
  });
});

describe('blood sheets — the default atlas loader', () => {
  const sidecar = (view: string) => ({
    version: 1, burst: 'impact', view, cols: 8, rows: 4, cell: 256, pad: 2, frames: 32, fps: 40, worldSize: 0.9,
    anchor: view === 'side' ? [0.5, 0.1] : [0.5, 0.5],
  });
  /** A fetch that serves both sidecars and both PNGs, except the URLs in `missing` (HTTP 404). */
  const stubNetwork = (missing: string[] = []) => {
    const bitmaps: { close: ReturnType<typeof vi.fn> }[] = [];
    const bitmapOptions: unknown[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      if (missing.some((m) => url.endsWith(m))) return { ok: false, status: 404 };
      if (url.endsWith('.json')) return { ok: true, status: 200, json: async () => sidecar(url.includes('-side') ? 'side' : 'front') };
      return { ok: true, status: 200, blob: async () => ({ png: url }) };
    });
    vi.stubGlobal('createImageBitmap', async (_blob: unknown, options: unknown) => {
      const b = { width: 2048, height: 1024, close: vi.fn() };
      bitmaps.push(b); bitmapOptions.push(options);
      return b;
    });
    return { bitmaps, bitmapOptions };
  };

  it('decodes the atlases as straight-alpha, unconverted bitmaps and uploads them as data', async () => {
    const { bitmaps, bitmapOptions } = stubNetwork();
    try {
      const l = await loadBloodSheets();
      expect(bitmaps).toHaveLength(2);
      for (const o of bitmapOptions) expect(o).toMatchObject({ premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      for (const s of [l.side, l.front]) {
        expect(s.tex.colorSpace).toBe(THREE.NoColorSpace);
        expect(s.tex.premultiplyAlpha).toBe(false);
        expect(s.tex.flipY).toBe(true);          // sheetCellUv's row order
        expect(s.tex.generateMipmaps).toBe(false);
      }
      expect(l.side.meta.view).toBe('side');
      expect(l.front.meta.view).toBe('front');
      // disposing a texture releases its bitmap
      l.side.tex.dispose(); l.front.tex.dispose();
      for (const b of bitmaps) expect(b.close).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllGlobals(); }
  });

  it('disposes the atlas that loaded when its sibling fails', async () => {
    const { bitmaps } = stubNetwork(['impact-front.png']);
    try {
      await expect(loadBloodSheets()).rejects.toThrow(/impact-front.*404/);
      expect(bitmaps).toHaveLength(1);
      expect(bitmaps[0]!.close).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllGlobals(); }
  });
});
