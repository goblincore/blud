// src/lab/sdf-zombie/webgpu/splash/frame.ts
//
// Tessellate a live impact into world-space strands, torn membranes and a core with detached droplets.

import type { Vec3 } from '../../types';
import { buildDroplets } from './droplets';
import { impactSplashBasis, type ImpactSplashEvent } from './event';
import { buildSheets, buildStrands } from './layout';
import { clamp01, lerp, smooth01, splashHash01, TAU } from './sampling';
import { burstScales, coreDisplacement, rotateToWorld, strandPoint, worldFromLocal } from './shape';
import {
  IMPACT_SPLASH_CORE_RINGS, IMPACT_SPLASH_CORE_SECTORS, IMPACT_SPLASH_TUNING, type ImpactSplashTuning,
} from './tuning';

/** A built frame: world-space geometry plus the detached droplets. Pure
 *  arrays, safe to discard; nothing here is retained between builds. */
export interface ImpactSplashFrame {
  positions: Float32Array;
  normals: Float32Array;
  /** Unit centreline tangent per vertex, for material-space micro-normal
   *  variation in the fragment shader. */
  tangents: Float32Array;
  /** Material-space UV per vertex. Strands: x = along (root->tip), y = around
   *  the tube (periodic). Sheets: x = band (inner->outer), y = across span
   *  (embedded on a circle in the shader so it wraps). Core: hashed cell.
   *  The tear noise keys off this, never world space. */
  uvs: Float32Array;
  /** Per-vertex [0,1] wetness mask, a smooth function of (cell, angle). */
  masks: Float32Array;
  /** Per-vertex cell seed in [0,1) — the material cells differ per strand /
   *  sheet / core so the noise never repeats cell to cell. */
  seeds: Float32Array;
  indices: Uint32Array;
  /** xyz + size + vx,vy,vz per detached droplet (IMPACT_SPLASH_DROPLET_STRIDE
   *  floats each). */
  droplets: Float32Array;
  dropletCount: number;
  vertexCount: number;
  triangleCount: number;
  /** 0..1 lifetime progress. */
  progress: number;
  /** 0..1 monotonic dissolve ramp fed to the material (per event). */
  dissolve: number;
  /** Unit basis actually used (w = normalised outward direction). */
  basis: { u: Vec3; v: Vec3; w: Vec3 };
}

/** Per-cell dissolve with stagger: cells drop out piece by piece as the event
 *  dissolve rises, never all at once. `off` in [0, spread]. */
function cellDissolve(eventDissolve: number, off: number): number {
  return clamp01((eventDissolve - off) / Math.max(1e-6, 1 - off));
}

/**
 * Build one event's geometry. PURE and total: no mutation, no RNG state, no
 * GPU. Returns null once the event is at/over its bounded lifetime, which is
 * the frame-side half of the cleanup contract.
 */
export function buildImpactSplashFrame(
  ev: ImpactSplashEvent, tuning: ImpactSplashTuning = IMPACT_SPLASH_TUNING,
): ImpactSplashFrame | null {
  if (!(ev.lifetime > 0) || ev.time < 0 || ev.time >= ev.lifetime) return null;
  const basis = impactSplashBasis(ev.direction);
  const scales = burstScales(ev.time, tuning);
  const strands = buildStrands(ev.seed, tuning);
  const flakes = buildSheets(ev.seed, tuning);

  const seg = Math.max(2, Math.round(tuning.strandSegments));
  const sides = Math.max(3, Math.round(tuning.strandSides));
  const band = Math.max(2, Math.round(tuning.radialSegments));
  const spanN = Math.max(3, Math.round(tuning.angularSegments));
  const coreRings = IMPACT_SPLASH_CORE_RINGS;
  const coreSectors = IMPACT_SPLASH_CORE_SECTORS;

  const vertsStrands = strands.length * (seg + 1) * (sides + 1);
  const vertsSheets = flakes.length * (band + 1) * (spanN + 1);
  const vertsCore = (coreRings + 1) * (coreSectors + 1);
  const vertexCount = vertsStrands + vertsSheets + vertsCore;
  const triangleCount =
    strands.length * seg * sides * 2 + flakes.length * band * spanN * 2 + coreRings * coreSectors * 2;

  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const tangents = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const masks = new Float32Array(vertexCount);
  const seeds = new Float32Array(vertexCount);
  const indices = new Uint32Array(triangleCount * 3);

  const lp: [number, number, number] = [0, 0, 0];
  const ln: [number, number, number] = [0, 0, 0];
  let v = 0;
  let ii = 0;

  // ---- STRAND TUBES -------------------------------------------------------
  // World sag is applied to the POSITION after the basis rotation; the tube
  // normals rotate with the basis only (sag is a translation field, and its
  // gradient effect on a 0.4 m strand is second-order).
  for (const st of strands) {
    const base = v;
    const dLoc = cellDissolve(scales.dissolve, st.dissolveOffset);
    const thin = Math.pow(1 - dLoc, 0.8); // strands thin, then vanish, staggered
    const sagK = scales.gravity;
    for (let i = 0; i <= seg; i++) {
      const u = i / seg;
      // world sag grows toward the tip (u^1.5) and only past droopStart.
      const sag = sagK * Math.pow(u, 1.5);
      for (let j = 0; j <= sides; j++) {
        const gamma = (j / sides) * TAU;
        strandPoint(st, u, gamma, scales, tuning, lp, ln, thin);
        const p = worldFromLocal(ev.origin, basis, lp[0], lp[1], lp[2], sag);
        positions[v * 3] = p[0]; positions[v * 3 + 1] = p[1]; positions[v * 3 + 2] = p[2];
        const n = rotateToWorld(basis, ln[0], ln[1], ln[2]);
        normals[v * 3] = n[0]; normals[v * 3 + 1] = n[1]; normals[v * 3 + 2] = n[2];
        // Centreline tangent in world space (finite difference along u).
        const u1 = Math.min(1, u + 0.02);
        const u0 = Math.max(0, u - 0.02);
        strandPoint(st, u1, gamma, scales, tuning, lp, null, thin);
        const p1w = worldFromLocal(ev.origin, basis, lp[0], lp[1], lp[2], sagK * Math.pow(u1, 1.5));
        strandPoint(st, u0, gamma, scales, tuning, lp, null, thin);
        const p0w = worldFromLocal(ev.origin, basis, lp[0], lp[1], lp[2], sagK * Math.pow(u0, 1.5));
        let tx = p1w[0] - p0w[0], ty = p1w[1] - p0w[1], tz = p1w[2] - p0w[2];
        let tl = Math.hypot(tx, ty, tz);
        if (!(tl > 1e-9) || !Number.isFinite(tl)) {
          const rw = rotateToWorld(basis, Math.sin(st.cone) * Math.cos(st.azimuth), Math.sin(st.cone) * Math.sin(st.azimuth), Math.cos(st.cone));
          tx = rw[0]; ty = rw[1]; tz = rw[2]; tl = 1;
        }
        tangents[v * 3] = tx / tl; tangents[v * 3 + 1] = ty / tl; tangents[v * 3 + 2] = tz / tl;
        uvs[v * 2] = u; uvs[v * 2 + 1] = j / sides;
        masks[v] = clamp01(st.mask + 0.12 * (u - 0.5));
        seeds[v] = st.seed;
        v++;
      }
    }
    for (let i = 0; i < seg; i++) {
      for (let j = 0; j < sides; j++) {
        const p0 = base + i * (sides + 1) + j;
        const p1 = p0 + 1;
        const p2 = p0 + (sides + 1);
        const p3 = p2 + 1;
        indices[ii++] = p0; indices[ii++] = p2; indices[ii++] = p1;
        indices[ii++] = p1; indices[ii++] = p2; indices[ii++] = p3;
      }
    }
  }

  // ---- SHEET FLAKES -------------------------------------------------------
  // Small spherical-band patches at a cone band off the axis, partial in
  // azimuth. Normals are central differences of the drawn (world) surface,
  // oriented outward like the old shells did.
  for (const fl of flakes) {
    const base = v;

    const thin = 1;
    const sheetTime = Math.max(0, ev.time - fl.seed * 0.055);
    const sheetGrow = Math.max(1e-4, burstScales(sheetTime, tuning).grow);
    const coneSpan = Math.max(1e-6, fl.cone1 - fl.cone0);
    const surfaceR = (psi: number, tn: number): [number, number, number] => {
      const ph2 = fl.azimuth - fl.span / 2 + fl.span * tn;
      const wob = 0.14 * Math.sin(3.3 * ph2 + fl.seed * 91.0) + 0.035 * Math.sin(3.1 * tn * TAU + fl.seed * 57.0);
      const sN = clamp01((psi - fl.cone0) / coneSpan);
      const scallop = 0.055 * Math.sin(tn * 23 + fl.seed * 17)
        + 0.025 * Math.sin(tn * 47 + fl.seed * 39);
      const R2 = fl.radius * sheetGrow * (0.26 + 0.74 * sN)
        * (1 + wob + scallop * sN * sN) * thin;
      return [Math.cos(ph2) * Math.sin(psi) * R2, Math.sin(ph2) * Math.sin(psi) * R2, Math.cos(psi) * R2
        + 0.055 * scales.grow * Math.sin(tn * 14 + sN * 5 + fl.seed * 19) * sN
        + Math.max(0, ev.time - 0.22) * 0.20];
    };
    for (let i = 0; i <= band; i++) {
      const s = i / band;
      const psi = lerp(fl.cone0, fl.cone1, s);
      for (let j = 0; j <= spanN; j++) {
        const tn = j / spanN;
        const lp3 = surfaceR(psi, tn);
        const sag = scales.gravity * Math.pow(s, 1.4);
        const p = worldFromLocal(ev.origin, basis, lp3[0], lp3[1], lp3[2], sag);
        positions[v * 3] = p[0]; positions[v * 3 + 1] = p[1]; positions[v * 3 + 2] = p[2];
        // central differences over (psi, tn) in LOCAL space, rotated after
        const ds = 0.06; const dt = 0.06;
        const q1 = surfaceR(lerp(fl.cone0, fl.cone1, Math.min(1, s + ds)), tn);
        const q0 = surfaceR(lerp(fl.cone0, fl.cone1, Math.max(0, s - ds)), tn);
        const t1 = surfaceR(psi, Math.min(1, tn + dt));
        const t0 = surfaceR(psi, Math.max(0, tn - dt));
        const sxv = q1[0] - q0[0], syv = q1[1] - q0[1], szv = q1[2] - q0[2];
        const axv = t1[0] - t0[0], ayv = t1[1] - t0[1], azv = t1[2] - t0[2];
        let nx = ayv * szv - azv * syv;
        let ny = azv * sxv - axv * szv;
        let nz = axv * syv - ayv * sxv;
        let nl = Math.hypot(nx, ny, nz);
        if (!(nl > 1e-9) || !Number.isFinite(nl)) { nx = lp3[0]; ny = lp3[1]; nz = lp3[2]; nl = Math.hypot(nx, ny, nz) || 1; }
        nx /= nl; ny /= nl; nz /= nl;
        // orient outward: local radial is lp3 itself (a spherical-band patch
        // around the origin), so flip if pointing inward.
        if (nx * lp3[0] + ny * lp3[1] + nz * lp3[2] < 0) { nx = -nx; ny = -ny; nz = -nz; }
        const nw = rotateToWorld(basis, nx, ny, nz);
        normals[v * 3] = nw[0]; normals[v * 3 + 1] = nw[1]; normals[v * 3 + 2] = nw[2];
        // unit tangent = local "across span" direction, rotated
        let tax = axv, tay = ayv, taz = azv;
        let tl2 = Math.hypot(tax, tay, taz);
        if (!(tl2 > 1e-9) || !Number.isFinite(tl2)) { tax = nx; tay = ny; taz = nz; tl2 = 1; }
        const tw = rotateToWorld(basis, tax / tl2, tay / tl2, taz / tl2);
        tangents[v * 3] = tw[0]; tangents[v * 3 + 1] = tw[1]; tangents[v * 3 + 2] = tw[2];
        uvs[v * 2] = s; uvs[v * 2 + 1] = tn;
        masks[v] = clamp01(fl.mask + 0.12 * (s - 0.5));
        seeds[v] = -fl.seed - 0.001; // Negative tags a translucent membrane.
        v++;
      }
    }
    for (let i = 0; i < band; i++) {
      for (let j = 0; j < spanN; j++) {
        // Holes open in material coordinates and expand into the rim.
        // Removing geometry makes holes visible from either side, without
        // relying on overlapping alpha-tested surfaces to suggest tearing.
        const su = (i + 0.5) / band;
        const tv = (j + 0.5) / spanN;
        let torn = false;
        for (let hole = 0; hole < 14; hole++) {
          const h = (n: number) => splashHash01(Math.floor(fl.seed * 100000), hole * 7 + n);
          const hu = 0.18 + h(1) * 0.90;
          const hv = h(2);
          const opening = 0.40 + 2.2 * smooth01((ev.time - 0.08 - h(5) * 0.14) / 0.70);
          const ru = (0.065 + h(3) * 0.12) * opening;
          const rv = (0.025 + h(4) * 0.07) * opening;
          if (((su - hu) / ru) ** 2 + ((tv - hv) / rv) ** 2 < 1) { torn = true; break; }
        }
        if (torn) continue;
        const p0 = base + i * (spanN + 1) + j;
        const p1 = p0 + 1;
        const p2 = p0 + (spanN + 1);
        const p3 = p2 + 1;
        indices[ii++] = p0; indices[ii++] = p2; indices[ii++] = p1;
        indices[ii++] = p1; indices[ii++] = p2; indices[ii++] = p3;
      }
    }
  }

  // ---- CORE (displaced UV sphere at the wound mouth) ----------------------
  {
    const base = v;
    const coreSeed = splashHash01(ev.seed, 4001);
    const coreDissolve = clamp01(scales.dissolve * 0.9);
    const coreScale = tuning.coreRadius * scales.grow * (1 - 0.55 * coreDissolve);
    const squashU = 0.85 + 0.4 * splashHash01(ev.seed, 4002);
    const squashV = 0.85 + 0.4 * splashHash01(ev.seed, 4003);
    for (let i = 0; i <= coreRings; i++) {
      const phiV = Math.PI * (i / coreRings); // 0..pi from +w pole
      const cw = Math.cos(phiV); const sw = Math.sin(phiV);
      for (let j = 0; j <= coreSectors; j++) {
        const theta = TAU * (j / coreSectors);
        const dx = sw * Math.cos(theta); const dyv = sw * Math.sin(theta); const dzv = cw;
        const disp = coreDisplacement(dx, dyv, dzv, ev.seed);
        const rr = coreScale * disp;
        // Local dir (u/v around, w along the axis) with an anisotropic squash.
        const lx = dx * rr * squashU; const ly = dyv * rr * squashV; const lz = dzv * rr;
        const p = worldFromLocal(ev.origin, basis, lx, ly, lz, 0);
        positions[v * 3] = p[0]; positions[v * 3 + 1] = p[1]; positions[v * 3 + 2] = p[2];
        const n = rotateToWorld(basis, dx, dyv, dzv);
        normals[v * 3] = n[0]; normals[v * 3 + 1] = n[1]; normals[v * 3 + 2] = n[2];
        tangents[v * 3] = n[0]; tangents[v * 3 + 1] = n[1]; tangents[v * 3 + 2] = n[2];
        uvs[v * 2] = i / coreRings; uvs[v * 2 + 1] = j / coreSectors;
        masks[v] = 0.28 + 0.3 * coreSeed; // the core is the dark wet centre
        seeds[v] = coreSeed;
        v++;
      }
    }
    for (let i = 0; i < coreRings; i++) {
      for (let j = 0; j < coreSectors; j++) {
        const p0 = base + i * (coreSectors + 1) + j;
        const p1 = p0 + 1;
        const p2 = p0 + (coreSectors + 1);
        const p3 = p2 + 1;
        indices[ii++] = p0; indices[ii++] = p2; indices[ii++] = p1;
        indices[ii++] = p1; indices[ii++] = p2; indices[ii++] = p3;
      }
    }
  }

  return {
    positions, normals, tangents, uvs, masks, seeds, indices,
    ...buildDroplets(ev, tuning, basis, strands),
    vertexCount, triangleCount,
    progress: scales.progress, dissolve: scales.dissolve, basis,
  };
}
