// src/lab/sdf-zombie/webgpu/march/rip-walls.ts
//
// RIPPED WOUNDS IN THE MARCH (wound-rip.ts says what they are and holds the constants and the CPU twin).
//   (absent)               off: every generator here returns '' and the shader text is what it was;
//   ?woundlook=<look>      compiled in, wearing that look: today, torn, burst, gash, mixed or calm. Live after that:
//                          __sdfGame.setWoundLook(look), on the wounds already there too;
//   ?woundlook=mixed,pellet:today   a weapon with a look of its own (pellet, slug, splash, flail, blast);
//                          __sdfGame.setWoundLook('today', 'pellet').
//
// A ripped crater is flags bit 9. Its rows: ROW_WOUND, CAP and META as any crater (META.z is the flaps' height over the
// radius, META.w ripSide), and ROW_WOUND_CUT, free on a crater: xyz the long axis times the stretch, w ripCode.
// It also uploads the torn bit, which gives it the torn wound's wet red shading and the tapped normal.
import { MAX_WOUNDS } from '../../damage';
import { RIP, RIP_LOOKS, RIP_MOTION, ripChoice, ripLookNamed, type RipChoice, type RipKind, type RipLook } from '../../wound-rip';
import { CROWN_AGE, CROWN_STAIN } from './crown-flag';
import { ROW_WOUND, ROW_WOUND_CAP, ROW_WOUND_CUT, ROW_WOUND_FLAGS, ROW_WOUND_META } from './layout';

const asked = new URLSearchParams(globalThis.location?.search).get('woundlook');
export const RIP_ON: boolean = asked !== null && asked.split(',').some(p => RIP_LOOKS.some(l => l === p.split(':').pop()));
let choice: RipChoice = ripChoice(asked);
const OFF: RipChoice = { all: 'today' };
export const ripLooks = (): RipChoice => (RIP_ON ? choice : OFF);
export const ripLook = (): RipLook => ripLooks().all;
/** Every wound's look, or with `kind` that weapon's alone ('' puts it back with the rest). */
export function setRipLook(v: string, kind?: RipKind): RipLook {
  if (!kind) choice = v.includes(':') || v.includes(',') ? ripChoice(v) : { ...choice, all: ripLookNamed(v) };
  else { choice = { ...choice, [kind]: ripLookNamed(v) }; if (!v) delete choice[kind]; }
  return ripLook();
}

export const RIP_BIT = 512;
const f = (v: number) => (Number.isInteger(v) ? `${v}.0` : `${v}`);
const row = (name: string, r: number, band: string) => `let ${name} = textureLoad(data, vec2<i32>(i, ${r} + ${band}), 0);`;

/** Module scope, before applyWounds' callers need it: the frame, the outline, the carve, the flaps, the post-hit test. */
export function ripGlobals(on = RIP_ON): string {
  if (!on) return '';
  const c = RIP, m = RIP_MOTION;
  return /* wgsl */ `
// How far into a ripped wound the hit is (woundMask), 0..1.
var<private> gRipIn: f32 = 0.0;
// The loose test for a flap's flesh (saw-walls.ts wallHitCapture). gRipNear: the nearest big wound's flap. gRipRing: on
// the torn ring round a hole, by place alone. How far off the skin a ray stops grows with distance, so a small wound's
// low flaps, told apart by that, went from red to pale and back as you stepped away (owner, 2027-01-02).
var<private> gRipNear: f32 = 1e9;
var<private> gRipRing: bool = false;
// RIPPED WOUNDS (rip-walls.ts). The wound's frame: x across the long axis's own unit, y across, z up, w the 3-D radius.
fn ripPlace(rel: vec3<f32>, wCap: vec4<f32>, wRip: vec4<f32>) -> vec4<f32> {
  let o = -normalize(wCap.xyz);
  let st = max(length(wRip.xyz), 1e-4);
  let a0 = wRip.xyz / st;
  let a = normalize(a0 - o * dot(a0, o));
  let q = sqrt(st);
  let up = dot(rel, o);
  let x = dot(rel, a) / q;
  let y = dot(rel, cross(o, a)) * q;
  return vec4<f32>(x, y, up, max(sqrt(x * x + y * y + up * up), 1e-6));
}
// The outline at direction c: radius over the crater's, how deep in a split, the slow noise.
fn ripOutline(c: vec2<f32>, code: f32, radius: f32) -> vec3<f32> {
  let k = fract(code);
  let n = f32(i32(code) % 8);
  let a = noise3(vec3<f32>(c * 1.5, k * 97.0)) * 0.5 + 0.5;
  let b = noise3(vec3<f32>(c * 4.2, k * 131.0 + 5.0)) * 0.5 + 0.5;
  var split = 0.0;
  if (n > 0.5) {
    // Two is a gash: a split at each end of the long axis.
    let gash = n > 1.5 && n < 2.5;
    let w = 0.5 + 0.5 * cos(atan2(c.y, c.x) * n + select(k * 40.0 + (a - 0.5) * 3.0, (a - 0.5) * 1.2, gash));
    split = pow(max(w, 1e-4), select(6.0, 4.0, gash)) * mix(select(0.35, 0.7, gash), 1.0, b);
  }
  return vec3<f32>(1.0 + min(1.0, min(${f(c.ample)} / max(radius, 1e-4), radius / ${f(c.small)})) * (${f(c.ragged)} * (0.6 * a + 0.4 * b - 0.3) + ${f(c.split)} * split), split, a);
}
fn ripDraw(k: f32, i: f32) -> f32 { return fract(sin((k * 71.0 + i) * 12.9898) * 437.585); }
// The flaps and strands at a placed point: distance, share of the height, 1 if near (crownWall's contract).
fn ripWall(at: vec4<f32>, line: vec3<f32>, dir: vec2<f32>, dIn: f32, depth: f32, wMeta: vec4<f32>, wRip: vec4<f32>, dNow: f32) -> vec3<f32> {
  let k = fract(wRip.w);
  let q = sqrt(max(length(wRip.xyz), 1e-4));
  let age = ${CROWN_AGE === null ? 'max(wMeta.y, 0.0)' : f(CROWN_AGE)};
  let gx = clamp(age / ${f(m.rise)}, 0.0, 1.0);
  let tau = max(age - ${f(m.rise)}, 0.0);
  let grow = gx * gx * (3.0 - 2.0 * gx) * (1.0 + ${f(m.peak - 1)} * exp(-tau / ${f(m.settle)}) * cos(${f(2 * Math.PI / m.wobble)} * tau));
  let hMax = depth * wMeta.z * grow * ${f(1 + c.bias)};
  // Above the body's old skin, floored by the crater's own plane so a part beside it cannot bend the flaps.
  let up = max(dIn, at.z - depth * ${f(c.otherPart)});
  let rho = length(at.xy);
  let R = depth * line.x * ${f(c.root)};
  let lean = mix(${f(c.leanLo)}, ${f(c.leanHi)}, line.z);
  var best = vec3<f32>(1e9, 0.0, 0.0);
  // Exact where it matters: past this the smin would return dNow.
  let far = max(max(max(rho - R - hMax * (lean + ${f(c.curl)}), R - rho), 0.0) / (q * sqrt(1.0 + (lean + ${f(2 * c.curl)}) * (lean + ${f(2 * c.curl)}))), up - hMax) - ${f(c.thickRoot)};
  if (hMax > 1e-4 && far * ${f(c.lipschitz)} < dNow + ${f(4 * c.blend)}) {
    // From three splits up the flesh between them is a broad petal; below, fine flaps.
    var lobe = 0.6;
    var fing = mix(0.6, 1.0, line.z);
    if (i32(wRip.w) % 8 < 3) {
      lobe = noise3(vec3<f32>(dir * (depth / ${f(c.lobe)}), k * 211.0 + 9.0)) * 0.5 + 0.5;
      fing = smoothstep(-0.35, 0.45, noise3(vec3<f32>(dir * (depth / ${f(c.finger)}), k * 173.0 + 3.0)));
    }
    var h = depth * wMeta.z * grow * (1.0 + ${f(c.bias)} * dir.x) * smoothstep(0.1, 0.75, lobe) * mix(0.35, 1.0, fing) * (1.0 - 0.92 * line.y)
      * smoothstep(-0.5, -0.1, at.z / max(depth, 1e-5));
    // Another part's skin beside the wound (ripSide): the flaps fade out before it.
    var sideAt = -1.0;
    if (wMeta.w > 0.5) {
      let code = i32(wMeta.w) - 1;
      let turn = f32(code % 64) * ${f(2 * Math.PI / 64)};
      let sd = vec2<f32>(cos(turn) * q, sin(turn) / q);
      let gap = fract(wMeta.w);
      let away = select(f32(code / 64) * ${f(c.gapStep)}, 9.0, code / 64 > 30);
      let root = dot(dir, sd) * R;
      h = h * (1.0 - smoothstep(-0.045, -0.005, max(root - gap, -root - away)));
      sideAt = max(dot(at.xy, sd) - gap, -dot(at.xy, sd) - away);
    }
    let s = clamp(up, 0.0, h);
    let t = s / max(h, 1e-5);
    let slope = lean + ${f(2 * c.curl)} * t;
    let dh = (rho - (R + s * lean + ${f(c.curl)} * s * t)) / (q * sqrt(1.0 + slope * slope));
    let thick = mix(${f(c.thickRoot)}, ${f(c.thickTip)}, t) * mix(1.0, fing, smoothstep(0.35, 0.95, t)) * min(1.0, h / 0.006);
    best = vec3<f32>(max(max((length(vec2<f32>(dh, up - s)) - thick) * ${f(c.lipschitz)}, sideAt), -(at.z + depth * ${f(c.entrySide)})), t, 1.0);
  }
  let strands = i32(wRip.w) / 8;
  for (var j = 0; j < strands; j = j + 1) {
    let a = ripDraw(k, f32(j));
    let b = ripDraw(k, f32(j) + 4.0);
    let e = at.y / (depth * 1.1);
    let slant = (b - 0.5) * 1.2;
    let du = (at.x - depth * (a - 0.5) * 1.1 - at.y * slant) / (q * sqrt(1.0 + slant * slant));
    let sag = -depth * (0.12 + 0.35 * b) * (1.0 - e * e);
    let d = max((length(vec2<f32>(du, at.z - sag)) - ${f(c.strand)} * (0.75 + 1.8 * e * e)) * ${f(c.lipschitz)}, (abs(at.y) - depth * 1.1) / q);
    if (d < best.x) { best = vec3<f32>(d, 0.55, 1.0); }
  }
  return best;
}
// Every ripped wound's flaps at the hit, as crownAtHit.
fn ripAtHit(p: vec3<f32>, dIn: f32, data: texture_2d<f32>, prim: i32) -> vec3<f32> {
  var best = vec3<f32>(1e9, 0.0, 1e9);
  gRipNear = 1e9;
  gRipRing = false;
  for (var i = 0; i < ${MAX_WOUNDS}; i = i + 1) {
    if (i >= i32(gInstWoundCount)) { break; }
    ${row('wFlags', ROW_WOUND_FLAGS, 'gBand')}
    if ((i32(wFlags.x) & ${RIP_BIT}) == 0) { continue; }
    ${row('w', ROW_WOUND, 'gBand')}
    ${row('wCap', ROW_WOUND_CAP, 'gBand')}
    ${row('wMeta', ROW_WOUND_META, 'gBand')}
    ${row('wRip', ROW_WOUND_CUT, 'gBand')}
    let at = ripPlace(p - w.xyz, wCap, wRip);
    if (at.w > w.w * 4.0) { continue; }
    let dir = at.xy / max(length(at.xy), 1e-6);
    let line = ripOutline(dir, wRip.w, w.w);
    let wall = ripWall(at, line, dir, dIn, w.w, wMeta, wRip, ${f(CROWN_STAIN)});
    if (wall.x < best.x) { best = vec3<f32>(wall.xy, best.z); }
    let big = w.w > 0.07;
    if (big) { gRipNear = min(gRipNear, wall.x); }
    if (length(at.xy) < w.w * line.x * select(1.35, 1.15, big) && abs(at.z) < w.w) { gRipRing = true; }
    if (wFlags.y < 0.5 || (f32(prim) >= wFlags.z && f32(prim) < wFlags.w)) { best.z = min(best.z, wall.x * select(${f(c.stain)}, 1.4, w.w > 0.07)); }
  }
  return best;
}`;
}

/** In applyWounds' loop, before the plain crater: carves, raises the flaps and continues. */
export function ripTerm(on = RIP_ON): string {
  if (!on) return '';
  const c = RIP;
  return /* wgsl */ `
    // RIPPED (rip-walls.ts, ?woundlook): an outline of its own, flaps the size of the saw's, strands across.
    if ((i32(wFlags.x) & ${RIP_BIT}) != 0) {
      ${row('wRip', ROW_WOUND_CUT, 'band')}
      let rAt = ripPlace(p - w.xyz, wCap, wRip);
      let rRho = length(rAt.xy);
      let rDir = rAt.xy / max(rRho, 1e-6);
      let rLine = ripOutline(rDir, wRip.w, w.w);
      let rLat = rRho / rAt.w;
      let rN = rAt.w / mix(1.0, rLine.x, rLat * rLat);
      let rK = woundCfg.y * clamp(w.w / 0.05, 0.1, 1.0) * 0.5;
      let rBefore = d;
      d = smax(d, min((w.w - rN) * ${f(c.carveK)}, capEff - dot(p - w.xyz, wCap.xyz)), rK);
      if (d > rBefore) { gWoundRaisers = gWoundRaisers | (1u << u32(owner)); gWoundThreat = gWoundThreat | threat; }
      if (rN < w.w * 2.0) { near = 1.0; }
      let rWall = ripWall(rAt, rLine, rDir, dIn, w.w, wMeta, wRip, d);
      d = smin(d, rWall.x, ${f(c.blend)});
      if (gWoundCluster == 0.0) { gWoundAmp[u32(owner)] = gWoundAmp[u32(owner)] + w.w * wMeta.z * ${f(RIP_MOTION.peak * (1 + c.bias))}; }
      if (rWall.z > 0.5 && rWall.x < 0.012) { near = 1.0; }
      continue;
    }`;
}

/** In woundMask, before a crater's own footprint is read: the colour follows the ripped outline. Writes rM. */
export function ripMask(on = RIP_ON): string {
  return !on ? '' : `
    if ((fBits & ${RIP_BIT}) != 0) {
      ${row('mCap', ROW_WOUND_CAP, 'gBand')}
      ${row('mRip', ROW_WOUND_CUT, 'gBand')}
      let mAt = ripPlace(p - w.xyz, mCap, mRip);
      let mLat = length(mAt.xy) / mAt.w;
      // Tighter than a crater's 1.6 radii: the round halo is half of what made them all look alike.
      let mOut = ripOutline(mAt.xy / max(length(mAt.xy), 1e-6), mRip.w, w.w).x;
      gRipIn = max(gRipIn, 1.0 - smoothstep(0.75, 1.1, length(mAt.xy) / (w.w * mOut)));
      rM = mAt.w / mix(1.0, mOut, mLat * mLat) * select(1.9, 1.3, w.w > 0.07);
      let mIn = 1.0 - smoothstep(0.0, w.w * 1.6, rM);
      if (mIn > gSawCut) { gSawCut = mIn; gSawAlong = mRip.xyz / max(length(mRip.xyz), 1e-4); }
    }`;
}

/** Round the crown's colour block (trace.wgsl.ts): a ripped flap keeps half of the torn flesh's own red, and the hole
 *  between the flaps goes dark with depth, so it is the hole that reads and not the ring. */
export function ripColour(crown: string, on = RIP_ON): string {
  return !on ? crown : `
  let ripBase = albedo;${crown}
  if (crwHit && crwAtR.x <= crwAt.x) { albedo = mix(albedo, ripBase * vec3<f32>(0.9, 0.7, 0.7), ${f(RIP.fresh)}); }
  else if (gRipIn > 0.0) { albedo = albedo * mix(vec3<f32>(1.0), vec3<f32>(1.0, 0.45, 0.45) * select(${f(RIP.pit)}, ${f(RIP.pitBone)}, isBone || isOrgan), gRipIn * smoothstep(0.008, 0.035, -hitField.w)); }`;
}
