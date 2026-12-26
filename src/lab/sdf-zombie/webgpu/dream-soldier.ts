// src/lab/sdf-zombie/webgpu/dream-soldier.ts
//
// Set up Soldier Studio captures, facial expressions and per-look head styles and equipment.

import type { Mesh, Object3D } from 'three/webgpu';
import { compileFace } from '../blob-compile';
import { parseBlob } from '../blob-parse';
import { FACE_SIZE, type FaceDetail } from './dream-face';
import type { DreamActor } from './dream-motion';
import type { Vec3 } from '../types';
import { add, qFromAxisAngle, qRotate, sub } from '../vec';

export function soldierStudio(params?: URLSearchParams) {
  return params?.get('dream') === '1' && params.get('dreamSoldier') === '1' &&
    params.get('room') === '1' && params.get('dreamSolo') === '1' &&
    (params.get('dreamManual') === '1' || !!params.get('dreamLook')) &&
    !['dreamPair', 'dreamCrowd', 'dreamStudio', 'dreamRelightData', 'dreamRoom'].some(k => params.has(k));
}

// The firing sneer holds through recoil. Pain overrides a simultaneous
// shot. Both clocks belong to the actor, so slow motion works naturally.
export function soldierExpression(shot: number, damage: number, time = 0, aim = 0) {
  function pulse(t: number, peak: number, release: number, end: number) {
    if (!(t >= 0 && t < end)) return 0;
    const u = Math.min(1, t/peak, (end-t)/(end-release));
    return u*u*(3-2*u);
  }
  const hit = pulse(damage, .056, .14, .58);
  // Start during the wind-up. Follow-up shots reset the hold time,
  // never the expression. Ease out after the last recovery beat.
  const windup = Math.min(1, Math.max(0, aim / .86));
  const release = Math.min(1, Math.max(0, (.99-shot)/.51));
  const grin = Math.max(windup, release);
  const fire = grin*grin*(3-2*grin) * (1-hit);
  // One brief blink in each staggered 5s window. Skip it during a
  // shot or flinch. Simulation time keeps slow motion and replay in sync.
  const window = Math.floor(time / 5);
  const age = time - 5*window - (2.7 + 1.6*Math.sin(2.4*window));
  const blink = grin === 0 && damage > .7 ? pulse(age,.05,.084,.19) : 0;
  const squint = Math.max(blink,pulse(damage, .036, .12, .32));
  return { fire, hit, squint };
}

// Estimate the opening once per frontal portrait. The red channel stays
// relatively bright on bloody lips, but drops inside the mouth. Require a
// broad dark trough beneath the nose before compressing it at rest.
const mouths = new WeakMap<FaceDetail, NonNullable<DreamActor['mouth']>>();
export function soldierMouth(face: FaceDetail): NonNullable<DreamActor['mouth']> {
  const cached = mouths.get(face);
  if (cached) return cached;
  const mouth = fitMouth(face.pixels, (x,y) => 4*(y*FACE_SIZE+x));
  mouths.set(face,mouth);
  return mouth;
}

// The body and the Z pass share the same normalized head crop. Sample
// the native body directly so a player can skip Z or swap it back out.
export function soldierBodyMouth(rect: FaceDetail['rect'], rgba: Uint8Array, w: number, h: number): NonNullable<DreamActor['mouth']> {
  const [u,v,du,dv] = rect;
  const fitted = fitMouth(rgba, (x,y) => {
    const col = Math.max(0,Math.min(w-1,Math.floor(w*(u+du*(x+.5)/FACE_SIZE))));
    const row = Math.max(0,Math.min(h-1,Math.floor(h*(v+dv*(y+.5)/FACE_SIZE))));
    return 4*(row*w+col);
  });
  // On tiny, washed-out body rolls there may be no measurable gap.
  // Still pull the lip area together at idle instead of leaving a smudge.
  if (fitted[2] === 5/FACE_SIZE) return [.5,.65,.035,.067];
  return fitted;
}

function fitMouth(pixels: Uint8Array | Uint8ClampedArray, at: (x: number, y: number) => number): NonNullable<DreamActor['mouth']> {
  const n = FACE_SIZE;
  const red = (x: number, y: number) => pixels[at(x,y)]!;
  // In a 512px crop the eyes sit at y≈237. Search below the nose and
  // above the chin. Teeth can fill the center, so look for two dark
  // corners on the same scanline. A streak on one cheek is insufficient.
  const center = n/2, start = 298;
  const rows: number[] = [];
  for (let y = start; y <= 374; y++) {
    function corner(direction: number) {
      let sum = 0, darkest = Infinity;
      for (let i = 0; i <= 33; i++) {
        sum += red(center+direction*i,y);
        if (i >= 8) sum -= red(center+direction*(i-8),y);
        if (i >= 7) darkest = Math.min(darkest,sum/8);
      }
      return darkest;
    }
    rows.push(Math.max(corner(-1),corner(1)));
  }
  const bright = [...rows].sort((a,b) => b-a)[8]!;
  const limit = .81*bright;
  // Fit the strongest sustained opening. Bridge small highlights inside
  // it, but let clear skin separate the mouth from a chin wound.
  let top = 0, bottom = 0, best = 0, first = 0, score = 0;
  // Closed mouths are often lighter than the crease under the chin.
  // Use the lower rows for exposure only. Taper the last 12px so a
  // dark stripe continuing down the chin cannot drag the fit with it.
  for (let i = 0; start+i <= 352; i++) {
    score += limit-rows[i]! - Math.max(0,start+i-340)*.018*bright;
    if (score < 0) { first = i+1; score = 0; }
    if (score > best && start+first <= 344 && i >= 10) {
      top = first; bottom = i; best = score;
    }
  }
  // A Snarl can show a solid white row ABOVE the shadow search window.
  // Follow coherent white/yellow bands on either side of the opening,
  // stopping at the lips. A single highlight or pale skin is not a row.
  const gapTop = top, gapBottom = bottom;
  if (best >= 65 && gapBottom-gapTop >= 3) {
    for (const direction of [-1, 1]) {
      let misses = 0, run = 0;
      for (let step = 1; step <= 34; step++) {
        const i = direction < 0 ? gapTop-step : gapBottom+step;
        const y = start+i;
        if (y < 272 || y > 377) break;
        // Pale skin may also be neutral. Require contrast against the
        // sides of the mouth or the bright end of the row profile.
        const edge = (pixels[at(center-46,y)+1]! + pixels[at(center+46,y)+1]!)*.5;
        const white = Math.max(135, Math.min(bright+10, edge+21));
        let teeth = 0;
        for (let x = center-20; x <= center+20; x++) {
          const j = at(x,y);
          const r = pixels[j]!, g = pixels[j+1]!, b = pixels[j+2]!;
          if ((g > 95 && g-b > 30 && r-g < 75) || (y < 360 && g > white && r-g < 32)) teeth++;
        }
        if (teeth < 13) {
          run = 0;
          if (++misses > 8) break;
          continue;
        }
        misses = 0;
        if (++run >= 3) {
          top = Math.min(top,i);
          bottom = Math.max(bottom,i);
        }
      }
    }
  }
  const half = best < 65 ? 0 : Math.min(40,(bottom-top+1)*.5);
  const y = Math.round((top+bottom)*.5)+start;
  // Pressed lips have no cavity. Find a narrow reddish crease with
  // lighter skin above and below, even on faces with a short midface.
  // Keep a genuine open jaw (and any tooth bands) authoritative.
  if (half < 13) {
    let crease = 0, contrast = 45;
    for (let row = 278; row <= 345; row++) {
      let sum = 0;
      for (let x = center-25; x <= center+25; x++) {
        const g = pixels[at(x,row)+1]!;
        const around = .5*(pixels[at(x,row-12)+1]! + pixels[at(x,row+12)+1]!);
        sum += around-g + .32*(red(x,row)-g);
      }
      if (sum/51 > contrast) { contrast = sum/51; crease = row; }
    }
    if (crease && (half < 3 || Math.abs(crease-y) > 14)) return [.5,crease/n,5/n,36/n];
  }
  let left = center, right = center;
  for (let x = center-40; x <= center+40; x++) {
    if ((red(x,y-2)+red(x,y)+red(x,y+2))/3 < .88*bright) {
      left = Math.min(left,x);
      right = Math.max(right,x);
    }
  }
  return [
    half < 3 ? .5 : (left+right)*.5/n, half < 3 ? .65 : y/n,
    Math.max(5,half + Math.min(6,half*.85))/n, Math.max(30,half,(right-left)*.5+3)/n,
  ];
}

// Kept lists contain only summary metadata. Mark the id so zombie crowds can
// skip soldiers without fetching every saved pixel buffer.
export const isSoldierLook = (id: string) => id.startsWith('soldier-');
const undeadSoldier = (id?: string | null) => id === 'soldier-four' || id === 'soldier-decayed';

// A look can move between patrol slots. Its head and gear must agree.
export function soldierHeadStyle(look: string | null | undefined, params: URLSearchParams) {
  const undead = undeadSoldier(look);
  return {
    undead,
    pointed: undead && params.get('dreamEars') !== 'round',
    spikes: undead && params.get('dreamHair') === 'spikes',
  };
}

// Select at spawn so the damage, occlusion and debris paths all see
// the same surviving plates. The patrol can reorder or replace its looks.
export function soldierEquipment(look: string | null | undefined, kit?: string | null) {
  if (kit === 'stock') return undefined;
  const broken = undeadSoldier(look);
  return {
    kit: broken ? '/assets/lab/soldier-undead.glb' : '/assets/lab/soldier-salvage.glb',
    prop: '/assets/lab/soldier-maw.glb',
  };
}

// Keep a little profile under the portrait. The authored tip projects far
// enough to look like a second nose as the camera moves off axis.
// Raise the lower jaw 10 mm to meet the chin of a frontal portrait.
export function soldierStudioFace(source: string) {
  return { ...compileFace(parseBlob(source)), noseLength: .006, noseWidth: .56, jawDrop: .062, browHeavy: 0 };
}

export function soldierCapturePose({ names, points }: { names: readonly string[]; points: Vec3[] }) {
  const pose = points.slice();
  for (const side of ['L', 'R']) {
    const index = (joint: string) => names.indexOf(joint + side);
    const sign = Math.sign(points[index('shoulder')]![0] - points[names.indexOf('chest')]![0]);
    // Rotate each segment from its original direction about its new parent.
    function swing(parent: string, child: string, degrees: number) {
      const a = index(parent), b = index(child);
      if (a < 0 || b < 0) return;
      const rotation = qFromAxisAngle([0, 0, 1], sign * degrees * Math.PI / 180);
      pose[b] = add(pose[a]!, qRotate(rotation, sub(points[b]!, points[a]!)));
    }
    swing('shoulder', 'elbow', 24);
    swing('elbow', 'hand', 17);
    swing('hand', 'handTip', 17);
    swing('hip', 'knee', 4);
    swing('knee', 'foot', 4);
    swing('foot', 'toe', 4);
  }
  return pose;
}

// Bake a faint cool stain and branching capillaries into each roll once.
// Capture tags keep this out of the room, fatigues and equipment. Bending
// the arms then carries the detail with the same paint as the generated skin.
export function tintSoldierSkin(input: ArrayBuffer, result: ArrayBuffer, width: number,
                                regions: readonly Pick<DreamActor['regions'][number], 'limb'>[], variation: number) {
  const source = new Uint8Array(input), paint = new Uint8ClampedArray(result);
  const scale = 640 / width;
  const phase = variation * 2.39996;
  for (let i = 0; i < paint.length; i += 4) {
    const tag = source[2 * i + 3]!;
    if ((tag & 15) !== 1) continue;
    const part = regions[(tag >>> 4) - 1]?.limb;
    if (part !== 'head' && part !== 'armL' && part !== 'armR' && part !== 'torso') continue;
    // At full-body framing the model sees only a few dozen face pixels.
    // Retain the soldier's eyes and jaw when a roll invents a mask.
    if (part === 'head') {
      for (let c = 0; c < 3; c++) {
        paint[i + c] = .6 * source[2 * i + c]! + .4 * paint[i + c]!;
      }
    }
    const r = paint[i]!, g = paint[i + 1]!, b = paint[i + 2]!;
    // Reject olive fabric, hair, deep shadows and neutral highlights.
    const skin = Math.max(0, Math.min(1, (r - 38) / 52, (r - b + 5) / 22,
      (255 - b) / 34, (r - g) / 8));
    if (!skin) continue;
    const x = (i / 4 % width) * scale + 29 * phase;
    const y = Math.floor(i / 4 / width) * scale;
    const patch = 0.5 + 0.25 * Math.sin(x * .16 + y * .07) + 0.25 * Math.sin(y * .19 - x * .08);
    // Two warped ridges share a trunk, then diverge in patches.
    const u = x * .28 + Math.sin(y * .23 + phase) + .32 * Math.sin(.53 * y + .2 * x)
      + 1.6 * Math.sin(.11 * y - .08 * x) + .14 * Math.sin(y * 1.35);
    const fork = Math.max(0, Math.sin(.14 * y + .09 * x));
    const line = Math.min(Math.abs(Math.sin(u)), Math.abs(Math.sin(u + 1.6 * fork)) + .1);
    const vein = Math.max(0, 1 - line * 3.7);
    const tint = skin * (.08 + patch * (.25 + .62 * vein));
    paint[i] = r * (1 - .53 * tint);
    paint[i + 1] = g * (1 - .44 * tint);
    paint[i + 2] = b + (r - b) * .32 * tint;
    if (part === 'armL' || part === 'armR') {
      // Scuffed skin and broken, rust-colored scratches between the veins.
      // Bake once in the roll so the marks travel with the limb.
      const grain = Math.sin(32*x + 53*y) * Math.sin(7*y - 11*x);
      const seam = Math.sin(.09*x + .19*y + .36*Math.sin(.33*x) + .13*grain);
      const scuff = Math.max(0, 1 - 6*Math.abs(seam)) * Math.max(0, Math.sin(.23*x - .1*y));
      const shade = skin*(.13*grain - .19*patch*patch);
      paint[i] = paint[i]! * (1 + shade - .25*skin*scuff);
      paint[i+1] = paint[i+1]! * (1 + shade - .68*skin*scuff);
      paint[i+2] = paint[i+2]! * (1 + shade - .57*skin*scuff);
    }
  }
}

// The clavicles branch off spine2, so the longer neck leaves both grips
// and the shoulders in their original rest pose. Keep the stock skull rig.
// Leave both authored hair shapes alone. Add a chin below the jaw at
// the end of the flesh section, before the internal bones begin.
export function soldierStudioBody(source: string) {
  return source
    .replace(/(bone neck\s+parent=spine2[^\n]*len=)0\.096\b/, (_, prefix: string) => prefix + '0.136')
    // Follow the 10 mm chin lift, plus 1.5 mm to keep the fine mesh
    // at least 4 mm inside the skin at both mandibular angles.
    .replace('on skull at=0.18 offset=(0,-0.022,0.035)', 'on skull at=0.18 offset=(0,-0.0105,0.035)')
    .replace(/(browHeavy\s+)0\.0168\b/, (_, prefix: string) => prefix + '0')
    .replace(/^bones$/m, [
      // Two low orbital ridges rise from the bridge and recede at the temples.
      // A single projecting shelf reads as a brim when a shot exposes the jaw.
      ...[-1,1].map(side => `  blob head on skull at=0.45 offset=(${side*.011},0.021,0.084) tip=(${side*.034},0.013,-0.016) r=0.013 r2=0.009 wide=1.14 tall=0.86 deep=0.91 blend=0.005`),
      // Short roots sit within the skull silhouette, underneath the posed ear surfaces.
      ...[-1,1].map(side => `  blob head on skull at=0.45 offset=(${side*.077},-0.007,0.006) tip=(${-side*.005},-0.029,0.004) r=0.009 r2=0.006 deep=0.73 blend=0.004`),
      '  blob head on skull at=0.45 offset=(0,-0.098,0.077) r=0.034 wide=1.21 tall=0.87 deep=1.07 box round=0.83 blend=0.004',
      '',
      'bones',
    ].join('\n'));
}

// The GLB loader clones materials per kit. The occlusion proxy is a child
// of the source mesh and detached debris shares its material.
const collars = new WeakMap<Object3D, Mesh | null>();
export function showSoldierCollar(kit: Object3D, enabled: boolean) {
  if (!collars.has(kit)) {
    let guard: Mesh | null = null;
    kit.traverse(o => {
      const mesh = o as Mesh;
      if (mesh.isMesh && !Array.isArray(mesh.material) && mesh.material.name === 'gorget') guard = mesh;
    });
    collars.set(kit, guard);
  }
  const mesh = collars.get(kit);
  if (!mesh || Array.isArray(mesh.material)) return;
  mesh.material.visible = enabled;
  mesh.visible = enabled && mesh.geometry.index?.count !== 0;
}
