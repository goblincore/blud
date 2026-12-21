// src/lab/sdf-zombie/webgpu/head-damage/melee.ts
//
// Turn melee head events into lasting dents, region wounds, exposed eyes and collapse.

import type { GameContext } from '../game-context';
import type { ZombieActor } from '../game-actor';
import type { Vec3 } from '../../types';
import { EYEBALL_R } from '../../head-pop';
import { clothifyWound, tearWound, worldHitToWound, type Wound } from '../../damage';
import { flailTear } from '../../torn-lips';
import { sdBody } from '../../validate';
import { REGION_TUNING, headHit, type HeadEvent } from '../../head-damage';
import { addDent, kickWobble, rotate } from '../../head-deform';
import { makeStalk, popEyeR } from '../../head-eye';
import { CROWN, brainLaunch, brainLumps, brainPiece, skullChips } from '../../head-crown';
import { FLAIL_HEAD } from '../flail-strike';
import { headAlive } from '../flame-anchors';
import { rngStreams } from '../rng';
import { actorSpawnCentre } from '../game-hit-trace';
import type { HeadHitFeel, HeadDamageDeps, Orbit } from './contract';
import { HEAD_LEAF } from './tuning';
import { add, sub, scale, dot } from '../../vec';
import { conj, unit, orbitRegion, normalAt } from './geometry';
import { tracker, localEnds, attach } from './attachments';
import type { HeadActors } from './actors';
import type { Craters } from './craters';
import { orbitNow, inOrbitPrims, danglingPrims, snapEye } from './eyes';

// EVENTS → WORLD.
//   strip          the region's ONE crater, stamped or replaced (Wound.headRegion) at the region's surface
//                  point — traced toward the head centre from its ANCHOR's hs direction (the model's
//                  state.anchor: where the first blow that struck the region landed), or from the region
//                  centre's while it has none (only spilled on; the orbits always) — radius
//                  REGION_TUNING.craterR(region, flesh), 'keep', no sever. One lasting dent per hit.
//   orbit-exposed  that eye's painted glow off (view.setEyeGlow) + the IN-ORBIT eyeball: one piece of
//                  eyeballPrims (no nerve, life-size ORBIT_EYE_R) inside the orbit's surface point along −forward,
//                  looking along the head forward.
//                  If this hit carries no strip event for that orbit (v1.5a: the OTHER eye, exposed by the first
//                  one's pop — the model set its flesh to the threshold), its crater is stamped here as a strip
//                  would; if the same hit pops that eye, no in-orbit piece is attached.
//   eye-pop        the in-orbit piece is disposed; the DANGLING piece is attached: stalkPrims(stalk, iris,
//                  headForward, eyeR — growing ORBIT_EYE_R → EYEBALL_R over POP_GROW_S) followed by the SOCKET PLUG (a matte near-black sphere, r 0.024) at the socket.
//                  v1.5a: BOTH eyes pop in the same hit (head-damage.ts), each with its own orbit, trackers, stalk and
//                  piece — 2 draws while both dangle.
//   eye-snap       the stalk's free half and the eyeball fly off as a gib; the dangling piece is disposed and a
//                  PLUG-ONLY piece is attached in its place. One per dangling eye: the next head hit (or death) snaps both.
//   skull-exposed  nothing extra: from the threshold on the region's crater carves past the measured skull depth;
//                  above it the carve stays in the flesh (HEAD_LEAF.carve, regionCarve).
//   brain          the brain mesh + lumps + chips from the CRACKED region's (anchored) surface point, the reduced blood,
//                  and a CROWN.brainR cavity there (headRegion 'brain').
//   kill           forceCollapse.

export function createMeleeHit(ctx: GameContext, deps: HeadDamageDeps, actors: HeadActors, craters: Craters) {
  return function hit(a: ZombieActor, point: Vec3, dir: Vec3, feel: HeadHitFeel): boolean {
    if (deps.splitOpen?.(a)) return false;
    const posed = a.posed();
    const yaw = a.pose().yaw;
    const field = (q: Vec3) => sdBody(q, posed);
    // The UN-deformed head frame (the deform hook's last measurement): measured on the posed body mid-wobble,
    // headShape reads the squashed, dented head — its centre and axes move by centimetres, so hs (and the
    // nearest region) would drift with every hit landing while the last one still rings.
    const frame = headAlive(posed) ? (actors.currentFrame(a, posed)) : null;
    const impulse = { at: point, vel: [dir[0] * feel.shove, dir[1] * feel.shove, dir[2] * feel.shove] as Vec3 };
    if (!frame) {
      // No head to damage (off, or no head prims): the flail's plain face crater.
      const w = worldHitToWound(posed.prims, point, FLAIL_HEAD.faceCraterR, 'blast', yaw, field);
      w.severRadius = 0;
      clothifyWound(posed.prims, w, 'heavy');
      tearWound(w, flailTear('head'));   // torn lips (v1.5b, torn-lips.ts)
      a.blast({ wounds: [w], meterCredit: feel.meterCredit * HEAD_LEAF.meterScale, impulse, reaction: 'blast', gain: feel.gain });
      deps.bleed(a, w, point, dir, 'slug');
      actors.throwFlesh(a, point, dir, normalAt(field, point), feel);
      return true;
    }
    const h = actors.headOf(a);
    const dirLocal = rotate(conj(frame.quat), dir);
    const local = rotate(conj(frame.quat), sub(point, frame.centre));
    const hs: Vec3 = [local[0] / frame.axes[0], local[1] / frame.axes[1], local[2] / frame.axes[2]];
    const strip = HEAD_LEAF.strip[feel.side ?? 'R'];
    const r = headHit(h.model, { hs, strip }, h.rand);
    h.model = r.state;

    const { surfaceOf, crater } = craters.forHit(h, frame, posed, yaw, field);

    const wounds: Wound[] = [];
    let bleedAt: Wound | null = null;
    let forceCollapse = false;
    let dented = false;
    for (const ev of r.events as HeadEvent[]) {
      switch (ev.kind) {
        case 'wobble':
          h.deform = kickWobble(h.deform, dirLocal);
          break;
        case 'strip': {
          if (!dented) { dented = true; h.deform = addDent(h.deform, dirLocal, HEAD_LEAF.dentDepth, frame.axes); }
          const w = crater(ev.region, surfaceOf(ev.region), REGION_TUNING.craterR(ev.region, ev.flesh));
          wounds.push(w);
          bleedAt ??= w;
          break;
        }
        case 'orbit-exposed': {
          a.view.setEyeGlow(ev.side, false);
          const at = surfaceOf(orbitRegion(ev.side));
          const pi = worldHitToWound(posed.prims, at, 0.01, 'blast', yaw).primIdx;
          const fwd = rotate(frame.quat, [0, 0, 1]);
          const o: Orbit = {
            at: tracker(posed.prims, pi, at, yaw),
            // Straight back along −forward, NOT toward the head centre: the orbit is off-centre, so the centre
            // line ran ~2 cm toward the nose and the plug's dark hole (and the in-orbit eye) sat off the painted eye.
            inner: tracker(posed.prims, pi, add(at, scale(fwd, -0.01)), yaw),
            front: tracker(posed.prims, pi, add(at, scale(fwd, 0.02)), yaw),
            inOrbit: null, stalk: null, dangling: null, plug: null, popAge: 0, danglingR0: [],
          };
          h.orbits[ev.side] = o;
          // BOTH EYES POP AT ONCE (v1.5a): the other eye is exposed and popped in the same hit. Its orbit then has
          // no strip event of its own (the model only set its flesh to the threshold): stamp its crater here, as a
          // strip would. And its in-orbit piece would be disposed by the eye-pop a few events on: skip it.
          const region = orbitRegion(ev.side);
          if (!r.events.some(e => e.kind === 'strip' && e.region === region)) {
            wounds.push(crater(region, at, REGION_TUNING.craterR(region, h.model.flesh[region])));
          }
          if (!r.events.some(e => e.kind === 'eye-pop' && e.side === ev.side)) {
            o.inOrbit = attach(deps, a, inOrbitPrims(orbitNow(posed.prims, o, yaw)), at);
          }
          break;
        }
        case 'eye-pop': {
          const o = h.orbits[ev.side];
          if (!o) break;
          o.inOrbit?.dispose();
          o.inOrbit = null;
          const n = orbitNow(posed.prims, o, yaw);
          const nrm = normalAt(field, n.at);
          const k = dot(dir, nrm);
          const out = unit([dir[0] - 2 * k * nrm[0], dir[1] - 2 * k * nrm[1], dir[2] - 2 * k * nrm[2]]);
          // makeStalk lays the rope STRAIGHT at full length: the piece's bound is fixed from these prims.
          o.stalk = makeStalk(n.at, out, HEAD_LEAF.popSpeed);
          // THE COMIC POP: the eye leaves the orbit life-size and swells to the cartoon EYEBALL_R over POP_GROW_S.
          // The piece's radius rows are packed once (attach), so it is attached at the FULL size — its bound and radii
          // — and every update re-scales the eyeball's prims (morph's per-prim scale) down to popEyeR(age).
          o.popAge = 0;
          const full = danglingPrims(o.stalk, n, EYEBALL_R);
          o.danglingR0 = full.map(p => p.radius);
          o.dangling = attach(deps, a, full, n.at);
          o.dangling?.update(n.at, localEnds(danglingPrims(o.stalk, n, popEyeR(0)), n.at, o.danglingR0));
          break;
        }
        case 'eye-snap':
          snapEye(deps, a, h, ev.side, dir);
          break;
        case 'skull-exposed':
          break;   // the region's crater at this flesh reaches bone (regionCarve)
        case 'brain': {
          const c = surfaceOf(ev.region);
          wounds.push(crater('brain', c, CROWN.brainR));
          const rand = rngStreams.misc;
          // The whole brain is the modelled MESH (spec §14); the SDF brainPiece only while the GLB loads.
          const l = brainLaunch(c, dir, rand);
          const thrown = deps.brain?.throw(l.pos, l.vel, l.angVel, actorSpawnCentre(ctx, a)) ?? false;
          const cracked = deps.crackSkull?.(a,c,dir) ?? 0;
          deps.gore(a, [...(thrown ? [] : [brainPiece(c, dir, rand)]), ...brainLumps(c, dir, rand), ...(cracked ? [] : skullChips(c, dir, rand))]);
          // Up, leaning out of the cracked region (0.4 × its outward normal). Straight out of a brow crack the burst
          // sprayed at the player and the brain went unseen behind streaks (smoke, b2-brain-3f).
          const outN = normalAt(field, c);
          deps.burst(a, c, unit([outN[0] * 0.4, outN[1] * 0.4 + 1, outN[2] * 0.4]));
          break;
        }
        case 'kill':
          forceCollapse = true;
          break;
      }
    }
    a.blast({ wounds, meterCredit: feel.meterCredit * HEAD_LEAF.meterScale, impulse, reaction: 'blast', forceCollapse, gain: feel.gain });
    // Head strips bleed a PELLET's gout (spec §15), and so does the brain stage (spec §14: so the brain is seen).
    if (bleedAt) deps.bleed(a, bleedAt, point, dir, 'pellet');
    actors.throwFlesh(a, point, dir, normalAt(field, point), feel);
    return true;
  };
}
