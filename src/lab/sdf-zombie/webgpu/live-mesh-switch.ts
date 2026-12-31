// src/lab/sdf-zombie/webgpu/live-mesh-switch.ts
//
// When a living enemy may change between its mesh and the march: only in a crowd, and only while nobody is looking.
//
// The two do not match exactly, so the change itself is what shows. Pure: no renderer, no three.

/** What the address asks for: living enemies as meshes unless ?livemesh=0 (or ?corpsemesh=0, which stops all of it).
 *  `cell`: metres (?livecell= is millimetres). `crowd`: ?livecrowd=. `forced` by ?livemesh=1: in replays too, with the label. */
export function liveMeshOptions(search: string): { cell: number; crowd: number | undefined; forced: boolean } | null {
  const q = new URLSearchParams(search);
  if (q.get('livemesh') === '0' || q.get('corpsemesh') === '0') return null;
  return {
    cell: (Number(q.get('livecell')) || 22) / 1000,
    crowd: q.has('livecrowd') ? Number(q.get('livecrowd')) || 0 : undefined,
    forced: q.get('livemesh') === '1',
  };
}

/** Living enemies in view that make a crowd, the share of that it must fall below to end, and the seconds it must stay there. */
export const CROWD = { on: 2, off: 5 / 8, hold: 4 };

/** Whether there are enough enemies in view for meshes to be worth a visible change. Turning round for a moment must not end it. */
export function createCrowdGate(on = CROWD.on) {
  let crowded = false, quiet = 0;
  return {
    /** `n` = 0 meshes always. */
    setOn(n: number) { on = n; },
    update(inView: number, dt: number): boolean {
      if (inView >= on) { crowded = true; quiet = 0; }
      else if (inView >= Math.ceil(on * CROWD.off)) quiet = 0;
      else if (crowded && (quiet += dt) >= CROWD.hold) crowded = false;
      return crowded;
    },
    crowded: () => crowded,
    limit: () => on,
  };
}

/** Half the angle round the aim that the player is taken to be watching, radians: `near` up close, `far` from `farAt` metres on. */
export const WATCHED = { near: 0.26, far: 0.09, farAt: 10 };
/** Half a body's width, metres. */
const HALF_WIDTH = 0.4;
/** A view turning faster than this (radians a second) blurs everything in it. */
export const TURNING = 2.5;

/** Whether the player is unlikely to see a body change. `x`, `z`: from the camera to the body. `aimX`, `aimZ`: where it looks.
 *  `turn`: how fast the view turns. */
export function unwatched(b: { drawn: boolean; x: number; z: number; aimX: number; aimZ: number; turn: number }): boolean {
  if (!b.drawn || b.turn > TURNING) return true;
  const d = Math.hypot(b.x, b.z), aim = Math.hypot(b.aimX, b.aimZ);
  if (d <= HALF_WIDTH || aim < 1e-6) return false;
  const off = Math.acos(Math.max(-1, Math.min(1, (b.x * b.aimX + b.z * b.aimZ) / (d * aim)))) - Math.asin(HALF_WIDTH / d);
  return off > WATCHED.near + (WATCHED.far - WATCHED.near) * Math.min(1, d / WATCHED.farAt);
}

/** Whether a body with a finished mesh shows it this frame. `needsMarch`: its shape matters more than the change (wantsMarch). */
export function showsMesh(b: { shown: boolean; needsMarch: boolean; crowded: boolean; unwatched: boolean }): boolean {
  if (b.needsMarch) return false;
  return b.unwatched ? b.crowded : b.shown;
}
