// src/lab/sdf-zombie/webgpu/game-level-guide.ts
//
// THE PLAYTEST GUIDE on screen: N steps through the way on, the secrets not yet found, and off (`?guide=1` starts it on).
// One line of text and a marker on the next corner of the walk, which sits at the screen's edge when that is behind the
// player. The rules are level-guide.ts; this leaf reads the player and draws DOM, so nothing in the scene changes.

import * as THREE from 'three/webgpu';
import type { Vec3 } from '../types';
import type { GameContext } from './game-context';
import type { GuideDef } from './level-def';
import { nextStep, stepText, type GuideStep } from './level-guide';
import type { SectorGround } from './sector-ground';

/** How often the walk to the marker is looked up again (sim frames), and how near counts as there (m). */
const LOOK_EVERY = 12, THERE_M = 0.9;
const MODES = ['off', 'way', 'secrets'] as const;

export interface LevelGuide {
  mode(): typeof MODES[number];
  cycle(): void;
  step(ctx: GameContext): void;
  /** Readback: the step shown and the marker's place. */
  state(): { mode: string; text: string; step: GuideStep | null; mark: Vec3 | null; found: number; secrets: number };
}

export function createLevelGuide(def: GuideDef, on: boolean): LevelGuide {
  const div = (style: string) => {
    const d = document.createElement('div');
    d.setAttribute('style', `position:fixed; z-index:33; pointer-events:none; display:none; ${style}`);
    document.body.appendChild(d);
    return d;
  };
  const line = div('left:0; right:0; top:84px; text-align:center; font:700 16px/1.2 ui-monospace,Menlo,monospace; color:#ffe08a; text-shadow:0 2px 0 #000; letter-spacing:.06em;');
  const dot = div('width:14px; height:14px; margin:-7px 0 0 -7px; border:2px solid #000; background:#ffd24a; transform:rotate(45deg);');
  const secrets = [...new Set(def.secrets.map(s => s.sector))], found = new Set<number>(), v = new THREE.Vector3();
  let mode = on ? 1 : 0, sector = -1, key = '', step: GuideStep | null = null, mark: Vec3 | null = null, tick = 0;
  return {
    mode: () => MODES[mode]!,
    cycle() {
      mode = (mode + 1) % MODES.length;
      key = '';
    },
    state: () => ({ mode: MODES[mode]!, text: line.textContent ?? '', step, mark, found: found.size, secrets: secrets.length }),
    step(ctx) {
      const rt = ctx.world.loop!, feet = ctx.player.player.pos;
      const s = (ctx.world.level.ground as SectorGround).sectorAt(feet[0], feet[2]);
      if (s >= 0) sector = s;
      if (secrets.includes(sector) && ctx.player.player.grounded) found.add(sector);
      const show = MODES[mode] !== 'off' && !rt.done && !rt.vitals.dead && sector >= 0;
      line.style.display = show ? 'block' : 'none';
      if (!show) { dot.style.display = 'none'; return; }
      const left = secrets.filter(x => !found.has(x)), wantSecret = MODES[mode] === 'secrets';
      const held = new Set([...rt.fired, ...rt.inventory.keys.map(k => `key-${k}`)]);
      const now = `${mode}|${sector}|${held.size}|${left.length}`;
      if (now !== key || tick++ % LOOK_EVERY === 0) {
        key = now;
        step = wantSecret && left.length === 0 ? null : nextStep(def, sector, feet, held, wantSecret ? left : null);
        mark = null;
        if (step) {
          // The next crossing not already underfoot, then the first corner of the walk to it.
          const stops = [...step.via.map(w => w.at), step.at];
          const goal = stops.find(p => Math.hypot(p[0] - feet[0], p[2] - feet[2]) > THERE_M) ?? step.at;
          const nav = ctx.world.encounterNav, path = nav.route(feet, goal);
          mark = (path.length > 0 ? nav.follow(feet, path) : null) ?? goal;
        }
        const tally = wantSecret ? `SECRETS ${found.size}/${secrets.length}` : '';
        line.textContent = step ? [tally, stepText(step, !!step.via[0]?.pad)].filter(Boolean).join(' · ')
          : wantSecret && left.length === 0 ? `${tally} · ALL FOUND` : [tally, 'NO WAY KNOWN FROM HERE'].filter(Boolean).join(' · ');
      }
      dot.style.display = mark ? 'block' : 'none';
      if (!mark) return;
      const cam = ctx.boot.handle.camera;
      v.set(mark[0], mark[1] + 0.9, mark[2]).applyMatrix4(cam.matrixWorldInverse);
      const behind = v.z > -0.05;
      if (behind) v.z = -0.05;
      v.applyMatrix4(cam.projectionMatrix);
      const far = Math.max(Math.abs(v.x) / 0.92, Math.abs(v.y) / 0.86), k = far > 1 || behind ? 1 / Math.max(far, 1e-3) : 1;
      const pic = ctx.boot.handle.renderer.domElement.getBoundingClientRect();   // letterboxed in a tall window
      dot.style.left = `${pic.x + (v.x * k * 0.5 + 0.5) * pic.width}px`;
      dot.style.top = `${pic.y + (0.5 - v.y * k * 0.5) * pic.height}px`;
    },
  };
}
