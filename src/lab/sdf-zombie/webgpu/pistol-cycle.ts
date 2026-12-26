// src/lab/sdf-zombie/webgpu/pistol-cycle.ts
//
// A semi-automatic sidearm with a locking slide and a detachable magazine on player time.

export const PISTOL_CAPACITY = 12;
export const PISTOL_INTERVAL = 0.38;
export const PISTOL_IGNITION = 0.034;
export const PISTOL_RELOAD = 1.62;
export const PISTOL_RACK = 0.9;
const RELEASE = 0.5;
const CHAMBERED = RELEASE + 0.065;

export function freshPistol() {
  return { loaded: PISTOL_CAPACITY, shots: 0, age: 1, reload: 0, rack: PISTOL_RACK };
}
type PistolState = ReturnType<typeof freshPistol>;

export function reloadPistol(s: PistolState) {
  if (s.rack || s.reload || s.loaded === PISTOL_CAPACITY || s.age < 0.23) return s;
  return { ...s, reload: PISTOL_RELOAD };
}

// One press, one round. A dry press starts a reload and never queues a shot.
export function pressPistol(s: PistolState) {
  if (s.rack || s.reload || s.age < PISTOL_INTERVAL) return s;
  if (!s.loaded) return reloadPistol(s);
  return { ...s, loaded: s.loaded - 1, shots: s.shots + 1, age: 0 };
}

export function stepPistol(s: PistolState, dt: number, reloadDt: number, equipped: boolean) {
  const age = Math.min(1, s.age + dt);
  // Freeze the pending first draw until equipped. An interrupted pull
  // must finish on the next draw, but a chambered pistol stays ready.
  if (s.rack) {
    const rack = equipped ? Math.max(0, s.rack - reloadDt)
      : s.rack > PISTOL_RACK - CHAMBERED ? PISTOL_RACK : 0;
    return rack === s.rack ? s : { ...s, rack };
  }
  if (!s.reload) return age === s.age ? s : { ...s, age };
  // Holstering cancels an incomplete swap, even on the last frame.
  if (!equipped) return { ...s, age, reload: 0 };
  const reload = Math.max(0, s.reload - reloadDt);
  return { ...s, age, reload, loaded: reload ? s.loaded : PISTOL_CAPACITY };
}

function ramp(t: number, a: number, b: number) {
  const u = Math.max(0, Math.min(1, (t - a) / (b - a)));
  return u * u * (3 - 2 * u);
}

export function pistolMotion(s: PistolState, firstFrame = false) {
  const t = firstFrame ? Math.min(s.age, PISTOL_IGNITION) : s.age;
  const r = s.reload ? PISTOL_RELOAD - s.reload : 0;
  // Keep the ignition pose through a 30 Hz frame. The slide leads the
  // wrist, which rolls up, dips just below aim, then settles before refire.
  const kick = ramp(t, PISTOL_IGNITION, 0.099) * (1 - ramp(t, 0.099, 0.302));
  const settle = ramp(t, 0.21, 0.298) - ramp(t, 0.298, 0.374);
  const lift = ramp(r, 0, 0.36) - ramp(r, 1.19, 1.62);
  // Hand arrives before the magazine unseats and follows the replacement
  // all the way into the well. Let go before rolling the gun upright.
  const reach = ramp(r, 0.01, 0.34) - ramp(r, 1.12, 1.55);
  const swap = ramp(r, 0.37, 0.68) - ramp(r, 0.8, 1.045);
  const seat = ramp(r, 0.99, 1.055) - ramp(r, 1.055, 1.19);
  // Hold the action open past peak kick, then close it while the
  // frame is settling. The full stroke reads even at 30 fps.
  const close = s.loaded ? ramp(t, 0.147, 0.232) : ramp(r, 1.14, 1.22);
  const shotSlide = ramp(t, PISTOL_IGNITION, 0.076) * (1 - close);

  // Plant over the serrations before pulling. The support hand carries
  // on past release while the spring drives the slide back into battery.
  const a = PISTOL_RACK - s.rack;
  const present = ramp(a, 0, .3) - ramp(a, .6, PISTOL_RACK);
  const over = ramp(a, .025, .29) - ramp(a, .54, .86);
  const catchSlide = ramp(a, .235, .32) - ramp(a, RELEASE - .015, RELEASE + .04);
  const pull = ramp(a, .322, .465);
  const drag = pull - ramp(a, RELEASE, CHAMBERED);
  const follow = pull - ramp(a, .55, .78);
  const peel = ramp(a, RELEASE - .005, .585) - ramp(a, .585, .735);
  const snap = ramp(a, .545, .573) - ramp(a, .573, .67);
  const slide = shotSlide + drag;
  return { kick, settle, lift, reach, swap, seat, slide, present, over, catchSlide, follow, peel, snap };
}
