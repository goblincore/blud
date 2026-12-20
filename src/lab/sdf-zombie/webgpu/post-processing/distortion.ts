// src/lab/sdf-zombie/webgpu/post-processing/distortion.ts
//
// Project blast and burn refraction into four bounded uniform slots for the final blit.

import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';
import type { Vec3 } from '../../types';
import {
  BLAST_REFRACTION, blastRefractionPhase, projectBlastRefraction,
} from '../../blast-refraction';

export function createDistortion() {
  // --- BLAST REFRACTION state (experiment, default OFF). See the interface
  // and postAaBlastWarp. Bounded on purpose: FOUR unrolled slots and a ring of
  // at most four live blasts, aged on SIM time by the host's tick so a frozen
  // capture is deterministic. No new target and no per-blast pipeline. --------
  const BLAST_DISTORT_MAX = 4;
  const uBlastDistort = Array.from({ length: BLAST_DISTORT_MAX }, () =>
    uniform(new THREE.Vector4(0, 0, 0, 0)));
  // (count, maxUv, aspect, on)
  const uBlastDistortCfg = uniform(new THREE.Vector4(0, BLAST_REFRACTION.maxOffsetUv, 1, 0));
  // The depth step's per-slot sphere: world radius (0 = no gate, the old ring) and view depth,
  // and (P10, P14, soft width, near floor). See postAaBlastWarp.
  const uBlastShellR = uniform(new THREE.Vector4(0, 0, 0, 0));
  const uBlastShellW = uniform(new THREE.Vector4(0, 0, 0, 0));
  const uBlastShellZ = uniform(new THREE.Vector4(0, 1, BLAST_REFRACTION.depthSoftM, BLAST_REFRACTION.depthNearM));
  let blastDepthOn = false;
  let blastDepthView = 0;
  let blastDistortOn = false;
  let blastDistortStrength = 1;
  /** The camera the live bands are reprojected against, or null (inert). */
  let blastCamera: THREE.PerspectiveCamera | null = null;
  /** Scratch view-projection; recomposed each frame, never a new node. */
  const blastViewProj = new THREE.Matrix4();
  interface LiveBlastDistort {
    world: [number, number, number];
    birthRadiusM: number;
    strength: number;
    age: number;
    /** 'burn' entries skip the blast phase (no expansion, no decay) and are
     *  dropped after the resolve that consumed them — see pushBurnDistort. */
    kind: 'blast' | 'burn';
  }
  const liveBlastDistorts: LiveBlastDistort[] = [];
  /** The last blit's resolved slots — see `blastDistortSlots` (task-2 seam). */
  type ResolvedBlastSlot = {
    world: [number, number, number];
    age: number;
    radiusScale: number;
    decay: number;
    u: number | null;
    v: number | null;
    radiusUv: number | null;
    strength: number;
    reason: 'ok' | 'behind' | 'offscreen' | 'spent';
    /** The sphere the depth gate used this frame; absent on a burn band or with the step off. */
    shell?: { radiusM: number; w: number };
  };
  let lastBlastSlots: ResolvedBlastSlot[] = [];

  return {
    uBlastDistort, uBlastDistortCfg, uBlastShellR, uBlastShellW, uBlastShellZ,
    get depthView() { return blastDepthView; },
    get active() { return blastDistortOn && liveBlastDistorts.length > 0; },
    update(drawSize: THREE.Vector2) {
      // BLAST REFRACTION uniforms, resolved fresh each frame from the bounded
      // ring. Only uniform values change here — never the node graph — so
      // toggling the experiment or firing a blast never triggers a shader
      // compile. Each live blast is REPROJECTED from its WORLD position and the
      // grown world radius, so a camera that moves during the wave's life keeps
      // the band on the blast instead of on where it used to be.
      let active = 0;
      const resolved: ResolvedBlastSlot[] = [];
      if (blastDistortOn && blastCamera !== null) {
        blastViewProj.multiplyMatrices(
          blastCamera.projectionMatrix, blastCamera.matrixWorldInverse);
        for (const b of liveBlastDistorts) {
          // A burn band has no phase: its radius never expands and its
          // strength carries no age decay (burn-distort.ts computes both
          // from burn and char instead). The TS-side shape the blast's
          // phase returns is exactly (1, 1).
          const phase = b.kind === 'burn'
            ? { t: 1, radiusScale: 1, decay: 1 }
            : blastRefractionPhase(b.age, BLAST_REFRACTION);
          if (!phase) {
            resolved.push({ world: b.world, age: b.age, radiusScale: 1, decay: 0, u: null, v: null, radiusUv: null, strength: 0, reason: 'spent' });
            continue;
          }
          const p = projectBlastRefraction(
            b.world, blastViewProj.elements, b.birthRadiusM * phase.radiusScale);
          // Behind-camera / non-finite, and a small margin off-screen: a blast
          // that cannot be seen must not clamp onto an edge and warp it.
          if (!p) {
            resolved.push({ world: b.world, age: b.age, radiusScale: phase.radiusScale, decay: phase.decay, u: null, v: null, radiusUv: null, strength: 0, reason: 'behind' });
            continue;
          }
          if (p.u < -0.3 || p.u > 1.3 || p.v < -0.3 || p.v > 1.3) {
            resolved.push({ world: b.world, age: b.age, radiusScale: phase.radiusScale, decay: phase.decay, u: p.u, v: p.v, radiusUv: p.radiusUv, strength: 0, reason: 'offscreen' });
            continue;
          }
          const strength = b.strength * phase.decay * blastDistortStrength;
          const radiusUv = Math.min(BLAST_REFRACTION.maxScreenRadius, p.radiusUv);
          uBlastDistort[active]!.value.set(
            p.u, p.v,
            radiusUv,
            Math.max(0, strength),
          );
          // A burn band is heat haze around a body, not a wave in the room: it keeps its look.
          const shell = blastDepthOn && b.kind === 'blast'
            ? { radiusM: b.birthRadiusM * phase.radiusScale, w: p.w } : undefined;
          uBlastShellR.value.setComponent(active, shell ? shell.radiusM : 0);
          uBlastShellW.value.setComponent(active, shell ? shell.w : 0);
          resolved.push({ world: b.world, age: b.age, radiusScale: phase.radiusScale, decay: phase.decay, u: p.u, v: p.v, radiusUv, strength: Math.max(0, strength), reason: 'ok', ...(shell ? { shell } : {}) });
          active++;
        }
      }
      lastBlastSlots = resolved;
      for (let i = active; i < BLAST_DISTORT_MAX; i++) {
        uBlastDistort[i]!.value.set(0, 0, 0, 0);
        uBlastShellR.value.setComponent(i, 0);
        uBlastShellW.value.setComponent(i, 0);
      }
      // The projection's own depth terms, every frame, so a fov or near/far change cannot leave
      // the gate reading a stale curve. (Also read by the depth view with no blast live.)
      if (blastCamera !== null) {
        const pe = blastCamera.projectionMatrix.elements;
        uBlastShellZ.value.x = pe[10]!;
        uBlastShellZ.value.y = pe[14]!;
      }
      const aspect = drawSize.y > 0 ? drawSize.x / drawSize.y : 1;
      uBlastDistortCfg.value.set(
        active, BLAST_REFRACTION.maxOffsetUv, aspect,
        blastDistortOn && active > 0 ? 1 : 0,
      );
      // Burn entries are a PER-FRAME feed — the resolve above consumed
      // this frame's pushes, so drop them here and the list returns to
      // blasts-only for stepBlastDistort aging. A host that never resolves
      // (parity path) just leaves at most four of them parked in the ring.
      for (let i = liveBlastDistorts.length - 1; i >= 0; i--) {
        if (liveBlastDistorts[i]!.kind === 'burn') liveBlastDistorts.splice(i, 1);
      }
    },
    setBlastDistort(on: boolean) { blastDistortOn = on; },
    setBlastDistortStrength(v: number) {
      blastDistortStrength = Number.isFinite(v) ? Math.max(0, Math.min(4, v)) : 1;
    },
    setBlastDistortCamera(camera: THREE.PerspectiveCamera) { blastCamera = camera; },
    setBlastDepth(on: boolean) { blastDepthOn = on; },
    get blastDepth() { return blastDepthOn; },
    setBlastDepthView(mode: number) { blastDepthView = mode === 1 || mode === 2 ? mode : 0; },
    pushBlastDistort(world: readonly [number, number, number], birthRadiusM: number, strength: number) {
      if (world.length < 3) return;
      const [x, y, z] = world;
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
      if (!(birthRadiusM > 0) || !(strength > 0)) return;
      liveBlastDistorts.push({
        world: [x, y, z],
        birthRadiusM: Math.max(0.05, Math.min(20, birthRadiusM)),
        strength: Math.max(0, Math.min(BLAST_REFRACTION.maxOffsetUv, strength)),
        age: 0,
        kind: 'blast',
      });
      // BOUNDED: the oldest blast beyond the four unrolled slots is dropped.
      while (liveBlastDistorts.length > BLAST_DISTORT_MAX) liveBlastDistorts.shift();
    },
    pushBurnDistort(world: Vec3, radiusM: number, strength: number) {
      if (world.length < 3) return;
      const [x, y, z] = world;
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
      if (!(radiusM > 0) || !(strength > 0)) return;
      const entry: LiveBlastDistort = {
        world: [x, y, z],
        birthRadiusM: Math.max(0.05, Math.min(20, radiusM)),
        strength: Math.max(0, Math.min(BLAST_REFRACTION.maxOffsetUv, strength)),
        age: 0,
        kind: 'burn',
      };
      if (liveBlastDistorts.length >= BLAST_DISTORT_MAX) {
        // Keep the STRONGEST of the four (see pushBurnDistort's doc): a
        // per-frame feed has no meaningful "oldest", and a weak blast must
        // not evict a strong fire.
        let weakest = 0;
        for (let i = 1; i < liveBlastDistorts.length; i++) {
          if (liveBlastDistorts[i]!.strength < liveBlastDistorts[weakest]!.strength) weakest = i;
        }
        if (entry.strength <= liveBlastDistorts[weakest]!.strength) return;
        liveBlastDistorts.splice(weakest, 1);
      }
      liveBlastDistorts.push(entry);
    },
    stepBlastDistort(dt: number) {
      if (!(dt > 0)) return;
      for (let i = liveBlastDistorts.length - 1; i >= 0; i--) {
        const b = liveBlastDistorts[i]!;
        // Burns are the host's per-frame feed; nobody ages them.
        if (b.kind === 'burn') continue;
        b.age += dt;
        if (!blastRefractionPhase(b.age, BLAST_REFRACTION)) liveBlastDistorts.splice(i, 1);
      }
    },
    get blastDistortCount() { return liveBlastDistorts.length; },
    get blastDistortSlots() { return lastBlastSlots; },
    get blastDistort() { return blastDistortOn; },
    get blastDistortStrength() { return blastDistortStrength; },
  };
}
