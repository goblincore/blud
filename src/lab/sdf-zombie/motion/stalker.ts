// src/lab/sdf-zombie/motion/stalker.ts
//
// The STALKER body (MotionProfile.stalker, the imp): it runs on all fours, rears up to throw, and leaps.
//
// Unlike every other gait nothing here is an offset on the authored walk. Four limbs hold fixed WORLD contacts and step
// on one clock; the trunk is laid between hips and shoulders; the limbs are solved to their contacts last. So nothing
// skates and nothing rings: every rig point is placed, and the Verlet rig only takes over when he dies. What he is
// doing (loading a leap, in the air, throwing, reeling) arrives as one StalkCommand from his mind
// (stalk-brain.ts). Pure and deterministic. Body-local axes: +x his left, +y up, +z ahead.
import type { MotionJoints } from './joints';
import type { Vec3 } from '../types';
import type { GaitJointName } from '../gait';
import { rotateYaw } from '../gait';
import { solveElbow } from '../burn-flail';
import { add, cross, dot, len, lerp, qFromAxisAngle, qMul, qRotate, scale, sub } from '../vec';
import { wrapPi } from '../wander';
import { surfacePoint, type Cling } from '../wall-crawl';
import { clamp, smooth01 } from './tuning';

export type StalkMode = 'prowl' | 'throw' | 'load' | 'air' | 'land' | 'claw' | 'down';
export interface StalkCommand {
  mode: StalkMode;
  /** How far through it he is (0..1); 0 for a prowl. */
  phase: number;
  /** 'air': his ground velocity (m/s), and the arc's height (m) and length (s). */
  vel?: Vec3;
  rise?: number;
  sec?: number;
  /** Low to the ground, watching (0..1). */
  low?: number;
  /** World bearing to face; absent = the way he is going. */
  face?: number;
  /** What he looks at. */
  look?: { x: number; z: number } | null;
  /** A body that walks upright (StalkerForm.upright): this move is a rush on all fours. Nothing to one that never does. */
  fours?: boolean;
  /** He is on a wall or a ceiling, or falling off one: how he lies, and what his limbs may hold (wall-crawl.ts). Everything
   *  below is then told in that surface's frame. */
  cling?: Cling;
}

/** Keyed hand places (from the chest) or angles through a move. */
export type HandKeys = readonly (readonly [number, Vec3])[];
export type AngleKeys = readonly (readonly [number, number])[];

/** The measurements of one stalker's body: STALKER is the imp's. */
export interface StalkerForm {
  accel: number; brake: number; turnRate: number;
  fours: { hips: number; chest: number; back: number };
  reared: { hips: number; back: number; pitch: number };
  lane: { feet: number; hands: number };
  reach: { feet: number; hands: number; lowFeet: number; lowHands: number };
  crouch: { hips: number; chest: number };
  reel: { hit: number; other: number; belly: number };
  blow: { up: number; limb: number; wrench: number };
  stride: { walk: number; run: number };
  duty: { walk: number; run: number };
  walkAt: number; runAt: number; gravity: number;
  /** HE STANDS AND WALKS ON HIS HIND LEGS, at `reared`'s height, and goes down on his hands only when told to
   *  (StalkCommand.fours), to load a leap, and when he is knocked down or has lost a leg. Absent: all fours. */
  upright?: {
    /** Where his left hand hangs from his chest as he walks (m). */
    hang: Vec3;
    /** How far his hands swing ahead and behind (m), his hips shift over the standing foot and rise on it (m), and
     *  his shoulders turn against his hips (rad), all at a full walk. */
    swing: number; sway: number; bob: number; counter: number;
    /** How far back his long feet lean (rad). */
    heel: number;
    /** His throw: each hand's path, and his trunk's pitch and turn through it (rad, pitch + = forward). */
    throwR: HandKeys; throwL: HandKeys; pitch: AngleKeys; turn: AngleKeys;
  };
}

export const STALKER = {
  accel: 17, brake: 15,
  turnRate: 8.5,
  /** Hip and shoulder height, and the hips' place behind his centre: on all fours, and reared up (m). */
  fours: { hips: 0.76, chest: 0.71, back: -0.36 },
  reared: { hips: 0.86, back: -0.02, pitch: 0.5 },
  /** Half the width between his feet and between his hands on all fours (m). His hands run in an outer lane and his legs
   *  drive through between them: in one lane each arm cut up to 10 cm into the leg behind it. */
  lane: { feet: 0.13, hands: 0.36 },
  /** How far behind his hips his feet stand and ahead of his shoulders his hands, and how much further both go when he
   *  is low and watching (m): stretched out along the ground. Folded under him, he read as squat. */
  reach: { feet: 0.06, hands: 0.12, lowFeet: 0.28, lowHands: 0.2 },
  /** How much lower he goes flat to the ground (m). */
  crouch: { hips: 0.3, chest: 0.36 },
  /** Hit hard: how high his hips and shoulders are left, at the end that took it and at the other, and how high both are
   *  when he is shot out of a leap onto his belly (m). */
  reel: { hit: 0.27, other: 0.6, belly: 0.27 },
  /** The shot itself: it blows him this fast off the floor (m/s, back down in under a fifth of a second), tears the claws
   *  or feet at the struck end this far up (m), and wrenches his trunk and head round this much harder than a light hit. */
  blow: { up: 1.9, limb: 0.34, wrench: 2 },
  /** One stride's length at a walk and at a full run (m), and the share of it each foot is down. */
  stride: { walk: 0.92, run: 1.45 },
  duty: { walk: 0.62, run: 0.36 },
  walkAt: 1.4, runAt: 4.2,
  gravity: 15,
} as const satisfies StalkerForm;

/** Hind left, hind right, fore left, fore right. */
const LIMBS = [0, 1, 2, 3] as const;
/** When in the stride each limb comes down: a diagonal creep, and the same thing quicker at a run, every limb in its own
 *  turn. (A bound, hinds together and then both hands, read as an ape swinging its legs through between its arms.) */
const BEAT = { walk: [0, 0.5, 0.58, 0.08], run: [0, 0.5, 0.6, 0.1] } as const;
const sideOf = (n: number): 1 | -1 => (n % 2 === 0 ? 1 : -1);

interface Spring { x: number; v: number }
const still = (x = 0): Spring => ({ x, v: 0 });
/** How far (m) a knee may stand over its hip joint: about the depth of flesh on his back. */
const KNEE_OVER_HIP = 0.02;

/** Exact critically damped step: never past the target, the same at any frame rate. */
function settle(s: Spring, want: number, rate: number, dt: number): Spring {
  const d = s.x - want, c = s.v + rate * d, e = Math.exp(-rate * dt);
  return { x: want + (d + c * dt) * e, v: (s.v - rate * c * dt) * e };
}

interface Limb { at: Vec3; from: Vec3; t: number; sec: number }
export interface StalkerState {
  vel: Vec3;
  smooth: Vec3;
  turn: number;
  yaw: number;
  /** Strides taken. */
  cycle: number;
  limbs: Limb[] | null;
  /** Height off the floor (m) and vertical speed. */
  y: number;
  vy: number;
  up: Spring;
  low: Spring;
  air: Spring;
  bend: Spring;
  /** Both arms gone (0..1): nothing holds his shoulders up, and his legs shove him along on his chest. */
  armless: Spring;
  jolt: { pitch: Spring; roll: Spring; twist: Spring };
  /** Where his root was last step, for how fast he is really moving. */
  root: Vec3 | null;
  /** He was falling off a wall or a ceiling last step, this fast (m/s). */
  drop: number;
  /** The hard hit he is reeling from: how much it came from ahead (1) or behind (-1), which way it drove him sideways
   *  (+ his left), and how far it caught him off the ground (0..1). */
  reel: { front: number; side: number; belly: number };
  /** The last hit's own `front` and `side`, which `reel` eases to: a second shot must not snap him over. */
  struck: { front: number; side: number };
  mode: StalkMode;
  t: number;
  /** The last standing pose: what a dying body falls from. */
  last: Vec3[] | null;
}

export const makeStalker = (yaw = 0): StalkerState => ({
  vel: [0, 0, 0], smooth: [0, 0, 0], turn: 0, yaw, cycle: 0, limbs: null, y: 0, vy: 0,
  up: still(), low: still(), air: still(), bend: still(), armless: still(),
  jolt: { pitch: still(), roll: still(), twist: still() }, root: null, drop: 0, reel: { front: 1, side: 0, belly: 0 }, struck: { front: 1, side: 0 }, mode: 'prowl', t: 0, last: null,
});

export interface StalkerHit { dirWorld: Vec3; heavy: boolean; at: Vec3 }

/** Speed he may carry toward a target: a body on four legs runs the way it points, so he slows to turn. */
export function stalkerVelocity(vel: Vec3, pos: Vec3, target: Vec3 | null, cruise: number, yaw: number, dt: number, form: StalkerForm = STALKER): Vec3 {
  let want: Vec3 = [0, 0, 0];
  if (target) {
    const dx = target[0] - pos[0], dz = target[2] - pos[2], d = Math.hypot(dx, dz);
    const off = Math.abs(wrapPi(Math.atan2(dx, dz) - yaw));
    const speed = d < 0.08 ? 0 : Math.min(cruise * (0.22 + 0.78 * smooth01((2.1 - off) / 1.5)), Math.sqrt(2 * form.brake * d) * 0.7);
    if (speed > 0) want = [dx / d * speed, 0, dz / d * speed];
  }
  const ex = want[0] - vel[0], ez = want[2] - vel[2], e = Math.hypot(ex, ez);
  const most = (Math.hypot(want[0], want[2]) < Math.hypot(vel[0], vel[2]) ? form.brake : form.accel) * dt;
  return e <= most ? want : [vel[0] + ex / e * most, 0, vel[2] + ez / e * most];
}

/** Climbing, the least from hip to hock (m). */
const FOLD_M = 0.36;

/** A folded leg's knee, kept from rising over his back: where it would stand above the hip it swings down on the side
 *  it is already on, about the line from hip to hock, so neither bone changes length. */
export function kneeUnder(hip: Vec3, hock: Vec3, knee: Vec3): Vec3 {
  const top = hip[1] + KNEE_OVER_HIP;
  if (knee[1] <= top) return knee;
  const line = sub(hock, hip), l = len(line);
  if (l < 1e-6) return knee;
  const n = scale(line, 1 / l), k = dot(sub(knee, hip), n), foot = add(hip, scale(n, k)), r = len(sub(knee, foot));
  const flat = Math.sqrt(Math.max(0, 1 - n[1] * n[1]));   // how much of a turn about the line is up and down
  if (flat < 1e-3 || r < 1e-6) return knee;
  const up: Vec3 = scale(sub([0, 1, 0], scale(n, n[1])), 1 / flat);
  let out = cross(up, n);
  if (dot(out, sub(knee, foot)) < 0) out = scale(out, -1);
  const spoke = sub(knee, foot), now = Math.atan2(dot(spoke, out), dot(spoke, up));
  // Under a leg that stands near upright a turn about it hardly lowers the knee and "up" has no steady direction: let go.
  const want = Math.acos(clamp((top - foot[1]) / (r * flat), -1, 1));
  const turn = now + Math.max(0, want - now) * smooth01((flat - 0.3) / 0.35);
  return add(foot, add(scale(up, r * Math.cos(turn)), scale(out, r * Math.sin(turn))));
}

/** A path through keyed points, eased between them. */
function keyed(phase: number, keys: HandKeys): Vec3 {
  for (let i = 1; i < keys.length; i++) {
    const [t1, b] = keys[i]!, [t0, a] = keys[i - 1]!;
    if (phase <= t1) return lerp(a, b, smooth01((phase - t0) / (t1 - t0)));
  }
  return keys[keys.length - 1]![1];
}
const keyedNumber = (phase: number, keys: AngleKeys) =>
  keyed(phase, keys.map(([t, v]) => [t, [v, 0, 0]] as const))[0];

/** Where a free hand's fingertips hang when he is reared up, from his chest (his left; mirrored for the right). */
const HANG: Vec3 = [0.36, -0.46, 0.3];
/** The throw, from the chest: the right hand cocks up behind his ear, whips over and through. fireball.ts IMP_TUNING.fireAt
 *  (0.49) is the release. */
const THROW_R = [[0, [-0.36, -0.46, 0.3]], [0.2, [-0.5, -0.05, 0.05]], [0.42, [-0.42, 0.36, -0.34]], [0.5, [-0.14, 0.34, 0.52]],
  [0.6, [0.12, -0.24, 0.56]], [0.74, [0.08, -0.5, 0.3]], [1, [-0.36, -0.46, 0.3]]] as const satisfies readonly (readonly [number, Vec3])[];
const THROW_L = [[0, HANG], [0.4, [0.3, 0.1, 0.56]], [0.52, [0.52, -0.2, 0.05]], [0.7, [0.45, -0.4, 0]], [1, HANG]] as const satisfies readonly (readonly [number, Vec3])[];
/** A rake across with the right claws. */
const CLAW_R = [[0, [-0.36, -0.46, 0.3]], [0.38, [-0.6, 0.22, -0.02]], [0.52, [-0.02, 0.02, 0.66]], [0.64, [0.3, -0.25, 0.42]], [1, [-0.36, -0.46, 0.3]]] as const satisfies readonly (readonly [number, Vec3])[];

export interface StalkerStep {
  dt: number;
  /** The root on the ground now; its y is the floor under him. Clinging, the point of the surface under him. */
  root: Vec3;
  yaw: number;
  turn: number;
  vel: Vec3;
  cmd: StalkCommand;
  hit: StalkerHit | null;
  joints: MotionJoints;
  missing: { armL: boolean; armR: boolean; legL: boolean; legR: boolean };
  floorAt?: (x: number, z: number) => number;
  /** His measurements; absent = the imp's (STALKER). */
  form?: StalkerForm;
}

export function stepStalker(prev: StalkerState, input: StalkerStep): { state: StalkerState; targets: Vec3[] } {
  const { dt, root, yaw, cmd, joints, vel, missing } = input, S: StalkerForm = input.form ?? STALKER, tall = S.upright, { index: idx, base } = joints;
  // How fast his root really went, whoever moved it (his legs, a leap, a slug, a wall): his limbs must keep up with that.
  const cling = cmd.cling, loose = !!cling && !cling.holds.length;
  let moved: Vec3 = prev.root && dt > 0 ? [(root[0] - prev.root[0]) / dt, cling ? (root[1] - prev.root[1]) / dt : 0, (root[2] - prev.root[2]) / dt] : [0, 0, 0];
  const placed = Math.hypot(moved[0], moved[2]) > 25;
  if (placed) moved = [0, 0, 0];
  const speed = loose ? 0 : len(moved);
  const run = smooth01((speed - S.walkAt) / (S.runAt - S.walkAt));
  const airborne = cmd.mode === 'air', p = clamp(cmd.phase, 0, 1);
  /** How far through the leap his limbs are: still at the end of it while they come down onto their contacts. */
  const flight = airborne ? p : 1;
  /** His own frame to the world's and back: turned to his yaw, then laid on the surface he is on. */
  const out = (v: Vec3): Vec3 => cling ? qRotate(cling.tilt, rotateYaw(v, yaw)) : rotateYaw(v, yaw);
  const back = (v: Vec3): Vec3 => rotateYaw(cling ? qRotate([-cling.tilt[0], -cling.tilt[1], -cling.tilt[2], cling.tilt[3]], v) : v, -yaw);
  const world = (v: Vec3): Vec3 => add(root, out(v));

  // --- height: the leap's arc, and a real fall when a hit takes him out of it ---
  let y = prev.y, vy = prev.vy;
  if (cling) { y = 0; vy = 0; }
  else if (airborne) {
    y = 4 * (cmd.rise ?? 0.5) * p * (1 - p);
    vy = dt > 0 ? (y - prev.y) / dt : 0;
  } else if (y > 0 || vy > 0) {
    // Shot out of the air he drops; he does not finish the arc.
    vy = cmd.mode === 'down' ? Math.min(vy, prev.mode === 'down' ? S.blow.up : 0.3) - 1.5 * S.gravity * dt : Math.min(vy, 2.5) - S.gravity * dt;
    y = Math.max(0, y + vy * dt);
    if (y === 0) vy = 0;
  }
  else if (cmd.mode === 'down' && prev.mode !== 'down') vy = S.blow.up;
  const landed = y === 0 && prev.y > 0 || (!loose && prev.drop > 0) || (prev.mode === 'air' && !airborne && y === 0);

  // --- slow shape: each eased, none can ring ---
  const reared = cmd.mode === 'throw' ? smooth01(p / 0.2) * (1 - smooth01((p - 0.8) / 0.2))
    : cmd.mode === 'claw' ? 0.62 * smooth01(p / 0.25) * (1 - smooth01((p - 0.7) / 0.3)) : 0;
  // One that walks upright stands unless he is going on his hands, and he needs both legs for it.
  const stands = tall && !missing.legL && !missing.legR
    && (cmd.mode === 'throw' || cmd.mode === 'claw' || (cmd.mode === 'prowl' && !cmd.fours) || (cmd.mode === 'down' && p > 0.62));
  // He spawns on his feet.
  const up = settle(tall && prev.t === 0 ? { x: 1, v: 0 } : prev.up, tall ? (stands ? 1 : 0) : reared, tall && stands ? 9 : 16, dt);
  /** His feet are set one ahead of the other to throw or claw from. */
  const braced = tall ? (stands ? reared : 0) : clamp(up.x, 0, 1);
  let low = settle(prev.low, cmd.mode === 'load' ? 1 : cmd.mode === 'air' ? 0 : cmd.low ?? 0, cmd.mode === 'load' ? 15 : 9, dt);
  if (landed) low = { ...low, v: low.v + clamp(Math.max(-prev.vy, prev.drop), 0, 6) * 3 };
  const air = settle(prev.air, airborne ? 1 : 0, airborne ? 15 : 26, dt);
  const bend = settle(prev.bend, clamp(input.turn * 0.05, -0.32, 0.32), 11, dt);
  const armless = settle(prev.armless, missing.armL && missing.armR ? 1 : 0, 10, dt);
  let { pitch: jp, roll: jr, twist: jt } = prev.jolt, struck = prev.struck;
  jp = settle(jp, 0, 13, dt); jr = settle(jr, 0, 13, dt); jt = settle(jt, 0, 13, dt);
  if (input.hit) {
    const { dirWorld, heavy, at } = input.hit, [dx, , dz] = back(dirWorld), l = Math.hypot(dx, dz) || 1;
    const side = clamp(back(sub(at, root))[0] / 0.2, -1, 1), k = (!heavy ? 0.42 : cmd.mode === 'down' ? S.blow.wrench : 1) * 13 * Math.E;
    // Peaks near a quarter radian for a slug: a kick of k on a critically damped spring peaks at k / (rate e).
    jp = { ...jp, v: jp.v + 0.26 * dz / l * k };
    jr = { ...jr, v: jr.v - 0.3 * dx / l * Math.min(k, 13 * Math.E * 1.15) };   // wrenched, never rolled over
    jt = { ...jt, v: jt.v + 0.34 * (side * dz / l * -1 + 0.4 * dx / l) * k };
    struck = { front: -dz / l, side: dx / l };
  }
  const fresh = cmd.mode === 'down' && prev.mode !== 'down', kr = cmd.mode !== 'down' ? 0 : fresh ? 1 : 1 - Math.exp(-dt / 0.06);
  const reel = { front: prev.reel.front + (struck.front - prev.reel.front) * kr, side: prev.reel.side + (struck.side - prev.reel.side) * kr,
    belly: loose ? 1 : fresh ? clamp(prev.y / 0.2, 0, 1) : prev.reel.belly };
  const ks = 1 - Math.exp(-dt / 0.14);
  const smooth = lerp(prev.smooth, vel, ks);
  const surge = clamp(rotateYaw(sub(vel, smooth), -yaw)[2], -4, 4);
  // The shot slams the struck end into the floor and tears its limbs loose; they slap down, he slides, and shoves himself up.
  const down = cmd.mode === 'down' ? smooth01(p / 0.12) * (1 - smooth01((p - 0.5) / 0.5)) : 0;
  const torn = cmd.mode === 'down' && p < 0.28 ? S.blow.limb * Math.sin(Math.PI * Math.sqrt(p / 0.28)) * (1 - reel.belly) : 0;

  // --- the stride clock ---
  const stride = S.stride.walk + (S.stride.run - S.stride.walk) * run;
  const hz = speed > 0.12 ? Math.max(1.15, speed / stride) : 0;
  const grounded = !airborne && !loose && y < 0.05;
  const cycle = prev.cycle + (grounded ? hz * dt : 0);
  const duty = S.duty.walk + (S.duty.run - S.duty.walk) * run;
  const beat = (n: number) => BEAT.walk[n]! + (BEAT.run[n]! - BEAT.walk[n]!) * run;

  // --- the trunk ---
  const u = clamp(up.x, 0, 1), lw = clamp(low.x, 0, 1.25), a = clamp(air.x, 0, 1);
  const swingHz = 2 * Math.PI * cycle;
  const creep = smooth01(speed / 0.9) * (1 - run);
  // A small rise off every diagonal pair, hips and shoulders in turn.
  const rock = run * (1 - u) * (1 - a) * Math.sin(2 * swingHz - 0.9);
  /** His spine snakes: each shoulder reaches with the hand that is going forward. */
  const snake = (0.1 * creep + 0.13 * run) * (1 - u) * (1 - a) * Math.sin(swingHz + 0.6);
  const climb = airborne ? Math.atan2((4 * (cmd.rise ?? 0.5) * (1 - 2 * p)) / (cmd.sec ?? 0.5), Math.max(1, Math.hypot(...(cmd.vel ?? [0, 0, 0])))) : 0;
  const wiggle = cmd.mode === 'load' ? 0.035 * Math.sin(p * 21) * smooth01((p - 0.35) / 0.3) : 0;
  /** Walking on his hind legs: over the foot he stands on, and up on it. His left foot is down for the first part of the cycle. */
  const pace = tall ? u * smooth01(speed / 0.8) * (1 - a) : 0, over = 2 * Math.PI * (cycle - duty / 2);
  const breath = (tall ? 0.011 : 0.007) * Math.sin(prev.t * 2 * Math.PI * 0.55);
  let hipH = S.fours.hips + (S.reared.hips - S.fours.hips) * u - S.crouch.hips * lw * (1 - 0.6 * u) + 0.025 * rock;
  // Lower at a run: his hands have to reach the whole length of the stride.
  let chestH = S.fours.chest - 0.05 * run * (1 - u) - S.crouch.chest * lw - 0.025 * rock + breath;
  if (tall) hipH += tall.bob * pace * Math.cos(2 * over);
  // Off the ground he is one long line; the shoulders reach first and the hips follow over.
  hipH += (0.5 - hipH) * a; chestH += (0.55 - chestH) * a;
  const ahead = (reel.front + 1) / 2, buckled = (hit: number) => S.reel.other + (S.reel.hit - S.reel.other) * hit;
  hipH += (buckled(1 - ahead) + (S.reel.belly - buckled(1 - ahead)) * reel.belly - hipH) * down;
  chestH += (buckled(ahead) + (S.reel.belly - buckled(ahead)) * reel.belly - chestH) * down;
  chestH += (S.reel.belly - chestH) * clamp(armless.x, 0, 1) * (1 - a) * (1 - u);
  const hipBack = S.fours.back + (S.reared.back - S.fours.back) * u - 0.1 * lw * (1 - u) + 0.012 * surge;
  const hips: Vec3 = [wiggle + (tall ? tall.sway * pace * Math.cos(over) + 0.02 * creep * (1 - u) * Math.sin(swingHz) : 0.02 * creep * Math.sin(swingHz)), hipH, hipBack];
  const spineLen = len(sub(base[idx.chest]!, base[idx.hips]!));
  const foursPitch = Math.acos(clamp((chestH - hipH) / spineLen, -0.75, 0.95));
  const thrown = cmd.mode === 'throw' && tall ? keyedNumber(p, tall.pitch) : cmd.mode === 'throw' ? keyedNumber(p, [[0, 0], [0.4, -0.34], [0.52, 0.42], [0.66, 0.5], [1, 0]])
    : cmd.mode === 'claw' ? keyedNumber(p, [[0, 0], [0.38, -0.12], [0.54, 0.4], [1, 0]]) : 0;
  const wound = cmd.mode === 'throw' && tall ? keyedNumber(p, tall.turn) : cmd.mode === 'throw' ? keyedNumber(p, [[0, 0], [0.42, -0.75], [0.52, 0.5], [0.66, 0.6], [1, 0]])
    : cmd.mode === 'claw' ? keyedNumber(p, [[0, 0], [0.38, -0.55], [0.56, 0.6], [1, 0]]) : 0;
  const pitch = foursPitch + (S.reared.pitch - foursPitch) * u + thrown - climb * 0.75 * a + jp.x - 0.02 * surge * (1 - a);
  const twist = bend.x * (1 - 0.5 * u) + wound + jt.x - snake + 0.5 * reel.side * down
    + (tall ? tall.counter * pace * Math.cos(swingHz) : 0);
  const roll = jr.x - 0.34 * reel.side * down - clamp(input.turn * speed * 0.012, -0.22, 0.22) * (1 - u) + 0.05 * (creep + run * (1 - u) * (1 - a)) * Math.sin(swingHz + 0.4);
  // Pitch about his hips, then his turn about the vertical; the roll is about his own spine.
  const along = (ang: number, l: number, yawBy: number): Vec3 => rotateYaw([0, Math.cos(ang) * l, Math.sin(ang) * l], yawBy);
  const chest = add(hips, along(pitch, spineLen, twist));
  const pelvisLen = len(sub(base[idx.hips]!, base[idx.pelvis]!));
  // His rump slopes down off the back of his spine, it does not carry on level behind him.
  const pelvis = sub(hips, along(0.55 * pitch, pelvisLen, -bend.x * 0.4));
  const across = (x: number, yawBy: number): Vec3 => {
    const spine = scale(sub(chest, hips), 1 / spineLen);
    return qRotate(qFromAxisAngle(spine, roll), rotateYaw([x, 0, 0], yawBy));
  };

  // --- the head: level, looking at what he hunts; it rides out in front of his shoulders ---
  const neckLen = joints.neck[0], headLen = joints.neck[1];
  const neckPitch = 0.86 + 0.1 * u + 0.3 * lw * (1 - u) - 0.45 * climb * a + 0.35 * ahead * down - (tall ? 0.26 * u : 0);
  const neck = add(chest, along(neckPitch + 0.5 * jp.x, neckLen, twist * 0.7));
  let lookYaw = bend.x * 0.8, lookUp = 0;
  if (cmd.look && !cling) {
    const at = rotateYaw(sub([cmd.look.x, 0, cmd.look.z], [root[0], 0, root[2]]), -yaw);
    if (Math.hypot(at[0], at[2]) > 0.3) lookYaw = clamp(Math.atan2(at[0], at[2]), -0.8, 0.8);
  } else if (cmd.look && cling) {
    // Off a wall or a ceiling he cranes back to see the floor: out from his surface is over his back.
    const at = sub(back(sub([cmd.look.x, cling.ground[1] + 1.4, cmd.look.z], root)), neck);
    lookYaw = clamp(Math.atan2(at[0], Math.max(at[2], 0.1)), -0.8, 0.8);
    lookUp = clamp(Math.atan2(at[1], Math.hypot(at[0], at[2])), 0, 0.95);
  }
  const restHead = sub(base[idx.head]!, base[idx.neck]!);
  const head = add(neck, scale(qRotate(qMul(qFromAxisAngle([0, 1, 0], lookYaw), qFromAxisAngle([1, 0, 0], clamp(-0.3 * climb * a + 0.9 * jp.x, -0.65, 0.65) - lookUp)), restHead), headLen / len(restHead)));

  // --- limbs: contacts, steps ---
  // Half the distance between the pair: `base` stands at his spawn point, so a coordinate of it is not a width.
  const shoulderX = Math.abs(base[idx.shoulderL]![0] - base[idx.shoulderR]![0]) / 2, hipX = Math.abs(base[idx.hipL]![0] - base[idx.hipR]![0]) / 2;
  /** Clinging or falling: a point of a limb (his frame) brought back out of whatever is close round him. */
  const keep = (v: Vec3, off: number): Vec3 => {
    if (!cling) return v;
    let at = world(v);
    for (const h of cling.near) { const d = dot(sub(at, h.at), h.normal); if (d < off) at = add(at, scale(h.normal, off - d)); }
    return back(sub(at, root));
  };
  const floor = (v: Vec3): Vec3 => {
    // Out from under his middle through where the limb wants to be, to the first thing there is to hold: on the flat the
    // place itself, in a corner the wall ahead and the floor behind.
    if (cling) { const at = back(sub(v, root)); return surfacePoint(cling.holds, world([at[0] * 0.8, 0.5, at[2] * 0.35]), v).at; }
    const f = input.floorAt?.(v[0], v[2]);
    return [v[0], f !== undefined && Number.isFinite(f) && Math.abs(f - root[1]) < 0.35 ? f : root[1], v[2]];
  };
  /** Where a limb wants to stand under him, from his centre. */
  const stalk = lw * (1 - u) * (cmd.mode === 'load' ? 0 : 1);
  const home = (n: number): Vec3 => n < 2
    ? [sideOf(n) * (S.lane.feet + 0.03 * u), 0, hipBack + 0.09 * u - S.reach.feet * (1 - u) + (n === 0 ? 0.13 : -0.12) * braced - S.reach.lowFeet * stalk]
    : [sideOf(n) * (S.lane.hands + 0.05 * lw) + 0.5 * chest[0], 0, S.fours.back + spineLen + S.reach.hands + S.reach.lowHands * lw];
  const gone = (n: number) => [missing.legL, missing.legR, missing.armL, missing.armR][n]!;
  const handsFree = u > 0.12;
  const old = (placed ? null : prev.limbs) ?? LIMBS.map(n => { const at = floor(world(home(n))); return { at, from: at, t: 1, sec: 0 }; });
  const swinging = old.map(l => l.t < l.sec);
  function tipOf(l: Limb, n: number): Vec3 {
    if (l.t >= l.sec) return l.at;
    const k = l.t / l.sec, lift = (n < 2 ? 0.09 + 0.03 * run : 0.1 + 0.1 * run) * (1 - 0.65 * Math.min(1, lw));
    return add(lerp(l.from, l.at, smooth01(k)), scale(out([0, 1, 0]), lift * Math.sin(Math.PI * Math.pow(k, 0.85))));
  }
  const limbs: Limb[] = old.map((l, n) => {
    const hold = floor(world(home(n)));
    // In the air a limb has no contact; down again it lands ahead of where he comes down.
    if (airborne || (n >= 2 && handsFree)) return airborne && a < 0.6 ? l : { at: hold, from: hold, t: 1, sec: 0 };
    // Reeling: claws and feet spread and drag along the floor under him, then hold while he gets up.
    if (cmd.mode === 'down') {
      const s = sideOf(n), h = home(n), from = tipOf(l, n);
      const brace = floor(world(n < 2 ? [h[0] + 0.05 * s, 0, h[2] - 0.06 - 0.36 * reel.belly] : [h[0] + 0.06 * s, 0, h[2] + 0.12]));
      const at = p < 0.5 ? lerp(from, brace, 1 - Math.exp(-dt / 0.075)) : from;
      return { at, from: at, t: 1, sec: 0 };
    }
    if (loose) return { at: hold, from: hold, t: 1, sec: 0 };
    if (landed) { const at = floor(add(hold, scale(moved, 0.05))); return { at, from: at, t: 1, sec: 0 }; }
    const landing = (left: number): Vec3 => {
      // His body turns under the step too: he plants for where it will be facing.
      const turned = out(rotateYaw(home(n), clamp(input.turn, -6, 6) * (left + 0.05)));
      return floor(add(add(root, turned), scale(moved, left + (hz > 0 ? duty / hz / 2 : 0))));
    };
    if (l.t < l.sec) {
      const t = l.t + dt, left = Math.max(0, l.sec - t);
      const at = t / l.sec < 0.8 ? landing(left) : l.at;
      return { at, from: l.from, t, sec: l.sec };
    }
    const phase = (((cycle - beat(n)) % 1) + 1) % 1, was = (((prev.cycle - beat(n)) % 1) + 1) % 1;
    const astray = cling ? len(sub(l.at, hold)) : Math.hypot(l.at[0] - hold[0], l.at[2] - hold[2]);
    const lift = hz > 0 ? phase >= duty && (was < duty || astray > 0.12)
      : astray > 0.11 && !swinging.some((s, m) => s && (m >> 1 === n >> 1 || m % 2 === n % 2));
    // Dragged past what the limb can hold, whatever the clock says.
    const dragged = astray > (n < 2 ? 0.62 : 0.52) + 0.25 * run;
    if (!lift && !dragged) return l;
    const sec = dragged && !lift ? 0.1 : hz > 0 ? clamp((1 - duty) / hz, 0.09, 0.4) : 0.17;
    return { from: l.at, at: landing(sec), t: 0, sec };
  });

  const local: Vec3[] = base.map(b => [b[0] - joints.pelvis[0], b[1], b[2] - joints.pelvis[2]] as Vec3);
  const put = (name: GaitJointName, v: Vec3) => { const i = idx[name]; if (i !== undefined) local[i] = v; };
  put('pelvis', pelvis); put('hips', hips); put('chest', chest); put('neck', neck); put('head', head);
  const toLocal = (v: Vec3): Vec3 => { const d = back(sub(v, root)); return [d[0], d[1] - y, d[2]]; };
  /** Whipping round, his body turns over a planted hand or foot: it pivots along rather than cross into the other lane. */
  const inLane = (n: number, v: Vec3): Vec3 => {
    const side = sideOf(n) * v[0], held = n < 2 ? clamp(side, 0.04, S.lane.feet + 0.05) : Math.max(side, S.lane.hands - 0.07);
    return [sideOf(n) * (held + (side - held) * u), v[1], v[2]];
  };
  const soleH = idx.toeTipL === undefined ? 0 : base[idx.toeL]![1];

  for (const n of LIMBS) {
    const s = sideOf(n), S2 = s === 1 ? 'L' : 'R', contact = add(inLane(n, toLocal(tipOf(limbs[n]!, n))), [0, torn * (n < 2 ? 1 - ahead : ahead), 0]);
    const swing = limbs[n]!.t < limbs[n]!.sec ? limbs[n]!.t / limbs[n]!.sec : -1;
    if (n < 2) {
      const hip = add(hips, across(s * hipX, -bend.x * 0.4));
      // Pushed off and trailing, then tucked up under him to land.
      const flown = add(hips, lerp([s * 0.13, -0.24, -0.72], [s * 0.21, -0.4, 0.16], smooth01((flight - 0.35) / 0.5)));
      let toe = lerp(contact, flown, a);
      if (gone(n)) toe = add(hips, [s * 0.2, -0.3, -0.35]);
      // The toe joint stands a little way up in the foot's own flesh.
      const sole = cling ? Math.min(0, contact[1]) + soleH : soleH - y;
      if (toe[1] < sole) toe = [toe[0], sole, toe[2]];
      // The long foot: heel up behind the toes, laid back in a crouch, rolling forward as he pushes off it.
      // Running it trails through the swing: upright there, it shoved his hock up under his hip and folded the leg shut.
      const metatarsal = len(sub(base[idx.footL]!, base[idx.toeL]!));
      const reach = clamp((toe[2] - hip[2]) / 0.45, -1, 1);
      const back = (tall ? 0.42 + (tall.heel - 0.42) * u : 0.42) + 0.35 * lw * (1 - a) + 0.45 * reach + (swing >= 0 ? (0.75 * run - 0.3) * Math.sin(Math.PI * swing) : 0) - 1.3 * a * (1 - smooth01((flight - 0.2) / 0.6))
        + 0.7 * reel.belly * down;
      const hock = add(toe, [0, Math.cos(back) * metatarsal, -Math.sin(back) * metatarsal]);
      const [thigh, shin] = joints.leg[S2];
      // Stepping from floor to wall a foot comes up beside his hip: a leg folded that small has no steady knee, and it flicked
      // about. The foot swings wide and low of the hip instead.
      const near = cling ? Math.max(0, FOLD_M - len(sub(hock, hip))) : 0;
      const r = solveElbow(hip, near ? add(hock, [s * 0.5 * near, -0.9 * near, 0]) : hock, thigh, shin, [s * (0.05 + 0.28 * u), 0, 1]);
      put(`hip${S2}`, hip); put(`knee${S2}`, kneeUnder(hip, r.hand, r.elbow)); put(`foot${S2}`, r.hand);
      const ball = add(r.hand, sub(toe, hock));
      put(`toe${S2}`, ball);
      // The toes lie flat whatever the long foot does over them; off the floor they hang, and trail behind him in a leap.
      const droop = Math.max(swing >= 0 ? 0.75 * Math.sin(Math.PI * swing) : 0, a * (0.5 + 0.9 * (1 - flight)));
      const toes = idx[`toeTip${S2}`] === undefined ? 0 : len(sub(base[idx[`toeTip${S2}`]]!, base[idx[`toe${S2}`]]!));
      const low = Math.max(ball[1] - Math.sin(droop) * toes, Math.min(ball[1], sole));
      const dy = low - ball[1];
      put(`toeTip${S2}`, add(ball, [0, dy, Math.sqrt(Math.max(0, toes * toes - dy * dy))]));
      continue;
    }
    // Shoulder blades ride up over the arm that carries him.
    const phase = cycle - beat(n), carry = (creep * 0.028 + run * 0.02) * Math.sin(2 * Math.PI * (phase + 0.05)) * (1 - u) * (1 - a);
    const shoulder = add(add(chest, across(s * shoulderX, twist)), [0, carry, 0]);
    let hang: Vec3 = [s * HANG[0], HANG[1], HANG[2]];
    if (tall) {
      // Each hand goes forward with the other side's foot.
      const ahead = -s * Math.cos(swingHz) * pace;
      const at: Vec3 = [s * tall.hang[0], tall.hang[1] + 0.25 * tall.swing * Math.max(0, ahead) + 0.6 * breath, tall.hang[2] + tall.swing * ahead];
      const going = cmd.mode === 'throw' ? smooth01(p / 0.12) * (1 - smooth01((p - 0.88) / 0.12)) : 0;
      hang = going > 0 ? lerp(at, keyed(p, s === 1 ? tall.throwL : tall.throwR), going) : at;
    } else if (cmd.mode === 'throw') hang = s === 1 ? keyed(p, THROW_L) : keyed(p, THROW_R);
    if (cmd.mode === 'claw') hang = s === 1 ? hang : keyed(p, CLAW_R);
    const free = add(chest, rotateYaw(hang, twist * 0.6));
    let tip = lerp(contact, free, smooth01((u - 0.1) / 0.5));
    // Claws first, then down to take the landing.
    const flown = add(chest, lerp([s * 0.24, -0.02, 0.62], [s * 0.2, -0.46, 0.42], smooth01((flight - 0.55) / 0.4)));
    tip = lerp(tip, flown, a);
    if (gone(n)) tip = add(chest, [s * 0.3, -0.3, 0.05]);
    if (cling) tip = keep(tip, 0.005);
    else if (tip[1] < -y) tip = [tip[0], -y, tip[2]];
    // On the ground the palm is laid back from the knuckles; free, it carries on the line of the arm.
    const palm = len(sub(base[idx.handTipL]!, base[idx.handL]!));
    const reachDir = sub(tip, shoulder), rl = len(reachDir) || 1;
    const flat: Vec3 = scale([s * 0.1, -0.72, 0.6 - (swing >= 0 ? 0.9 * Math.sin(Math.PI * swing) : 0)], 1);
    const loose = smooth01((u - 0.1) / 0.5) + a > 1 ? 1 : smooth01((u - 0.1) / 0.5) + a;
    const handDir = lerp(scale(flat, 1 / len(flat)), scale(reachDir, 1 / rl), loose);
    let handBy = scale(handDir, palm / (len(handDir) || 1));
    if (cling) for (let i = 0; i < 2; i++) { const d = sub(keep(tip, 0.005), keep(sub(tip, handBy), 0.03)); handBy = scale(d, palm / (len(d) || 1)); }
    const [upper, fore] = joints.arm[S2];
    const pole: Vec3 = [s * (1 - 0.45 * u + 0.4 * lw), 0.15 - 0.4 * u, -0.8];
    let r = solveElbow(shoulder, sub(tip, handBy), upper, fore, pole);
    if (cling) {
      // An elbow that would go into a wall folds the other way, out of it.
      const clear = keep(r.elbow, 0.03);
      const into = len(sub(clear, r.elbow)), away = sub(clear, lerp(shoulder, r.hand, 0.5));
      if (into > 1e-4) r = solveElbow(shoulder, sub(tip, handBy), upper, fore, lerp(pole, scale(away, len(pole) / (len(away) || 1)), smooth01(into / 0.08)));
    }
    put(`clavicle${S2}`, chest); put(`shoulder${S2}`, shoulder); put(`elbow${S2}`, r.elbow); put(`hand${S2}`, r.hand);
    if (cling) { const d = sub(keep(add(r.hand, handBy), 0), r.hand); handBy = scale(d, palm / (len(d) || 1)); }
    put(`handTip${S2}`, add(r.hand, handBy));
  }

  const targets = local.map(v => world([v[0], v[1] + y, v[2]]));
  return {
    targets,
    state: {
      vel, smooth, turn: input.turn, yaw, cycle, limbs, y, vy, up, low, air, bend, armless,
      jolt: { pitch: jp, roll: jr, twist: jt }, root, drop: loose ? cling.drop : 0, reel, struck, mode: cmd.mode, t: prev.t + dt, last: targets,
    },
  };
}
