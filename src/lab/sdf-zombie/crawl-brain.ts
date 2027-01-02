// src/lab/sdf-zombie/crawl-brain.ts
//
// THE WALL CRAWLER'S DECISIONS (the thin imp, off the floor): climb, lurk over you, gather himself, drop on you. Where
// he may go is wall-crawl.ts; stalk-brain.ts is the same animal on the floor and hands him over here at a wall's foot.
//
// Fair by these rules: every drop is preceded by a wait in one place (`poise`), longer when you are not looking at him;
// it is aimed once, when he lets go; a hard hit, or any hit in the air, sends him down on his back. Pure: the rolls are
// passed in.
import type { StalkCommand } from './motion/stalker';
import {
  aimPlunge, ceilingPerch, clingOf, crawlMid, gazeOff, letGo, stepCrawl, stepFree, type Crawl, type CrawlPrey, type CrawlWorld,
} from './wall-crawl';
import type { Vec3 } from './types';
import { qRotate } from './vec';

export interface CrawlTuning {
  /** Along a surface, and shifting his place on a ceiling (m/s). */
  climb: number; creep: number;
  /** Between climbs, before the first, and after finding no way up (s); how often he takes a way he has. */
  cooldown: number; first: number; retry: number; chance: number;
  /** He runs at most this long to a wall (s). */
  mountMost: number;
  /** How long he waits over you before he gathers himself, and the most he hangs in all (s). */
  lurk: { least: number; most: number }; hangMost: number;
  /** The warning before a drop (s), and what is added while you look away. */
  poise: { sec: number; unseen: number };
  /** His fastest across the floor in a drop (m/s), the push up and off a wall, and how near he must come to hit. */
  plunge: { fastest: number; offWall: number; touch: number };
}

/** `hang`: he was up there before you came, and keeps still until he has seen you. */
export type CrawlState = 'hang' | 'climb' | 'lurk' | 'poise' | 'plunge' | 'tumble';
export const isCrawlState = (s: string): s is CrawlState => s === 'hang' || s === 'climb' || s === 'lurk' || s === 'poise' || s === 'plunge' || s === 'tumble';

export interface Climb {
  body: Crawl;
  /** Off the floor this long (s). */
  hung: number;
  /** His speed along the surface (m/s), eased. */
  speed: number;
  /** This drop can hurt: false once it has, and for one that is only a way down. */
  armed: boolean;
  /** Where the game should find him next step: elsewhere, something has moved him. */
  ground: Vec3;
}

export interface CrawlInput {
  dt: number;
  world: CrawlWorld;
  self: { x: number; z: number };
  prey: (CrawlPrey & { vx: number; vz: number }) | null;
  lostFor: number;
  /** Both arms on. */
  hands: boolean;
  /** Hanging, he lets you by: what he waits for has not happened yet. */
  held?: boolean;
  roll: number;
  roll2: number;
}

export interface CrawlStep {
  state: CrawlState | 'land' | 'down' | 'lost';
  /** The state is new, and lasts this long (s). */
  fresh: boolean; sec: number;
  climb: Climb;
  command: StalkCommand;
  contact: 'pounce' | null;
  /** He landed having hit. */
  struck: boolean;
}

/** Knocked loose: he drops away from his surface, keeping some of a fall he was already in. */
export function knockLoose(c: Climb): Climb {
  const free = c.body.on === 'free', out = qRotate(c.body.tilt, [0, 1, 0]);
  const vel: Vec3 = free ? [c.body.vel[0] * 0.5, Math.min(0, c.body.vel[1]), c.body.vel[2] * 0.5] : [out[0] * 1.1, 0, out[2] * 1.1];
  return { ...c, armed: false, body: free ? { ...c.body, vel } : letGo(c.body, null, vel, null) };
}

export function stepClimb(was: CrawlState, t: number, sec: number, prev: Climb, input: CrawlInput, K: CrawlTuning): CrawlStep {
  const { dt, world: w, prey: p } = input;
  let state: CrawlStep['state'] = was, fresh = false, contact: 'pounce' | null = null, struck = false, next = sec;
  let c: Climb = { ...prev, hung: prev.hung + dt };
  const go = (s: CrawlStep['state'], howLong = 0) => { state = s; fresh = true; next = howLong; };
  const look = p ? { x: p.x, z: p.z } : null, eye: Vec3 | null = p ? [p.x, w.floorAt(p.x, p.z) + 1.4, p.z] : null;
  const answer = (mode: StalkCommand['mode'], phase: number, more: Partial<StalkCommand> = {}): CrawlStep => {
    const cling = clingOf(c.body, w, c.speed);
    c = { ...c, ground: cling.ground };
    return { state, fresh, sec: next, climb: c, contact, struck, command: { mode, phase, look, ...more, cling } };
  };
  if (Math.hypot(input.self.x - prev.ground[0], input.self.z - prev.ground[2]) > 1) {
    return { state: 'lost', fresh: true, sec: 0, climb: c, contact, struck, command: { mode: 'prowl', phase: 0, look } };
  }

  if (was === 'plunge' || was === 'tumble') {
    const f = stepFree(c.body, dt, w);
    c = { ...c, body: f.crawl, speed: 0 };
    if (was === 'plunge' && c.armed && p && t > 0.08) {
      const mid = crawlMid(c.body), feet = w.floorAt(p.x, p.z);
      if (Math.hypot(mid[0] - p.x, mid[2] - p.z) < K.plunge.touch && mid[1] < feet + 1.9 && mid[1] > feet - 0.2) {
        contact = 'pounce'; struck = true;
        // Stopped by what he hit.
        c = { ...c, armed: false, body: { ...c.body, vel: [c.body.vel[0] * 0.15, c.body.vel[1], c.body.vel[2] * 0.15] } };
        // The landing of one who hit is the quicker.
        next = -1;
      }
    }
    if (f.landed) { struck ||= sec === -1; go(was === 'plunge' ? 'land' : 'down'); }
    const spin = c.body.spin, phase = spin ? Math.min(1, spin.t / spin.sec * 0.85) : 1;
    return was === 'tumble' ? answer('down', 0) : answer('air', phase, { vel: [c.body.vel[0], 0, c.body.vel[2]], rise: 0, sec: spin ? spin.sec / 0.85 : 0.4 });
  }

  const fall = () => { c = { ...knockLoose(c), speed: 0 }; go('tumble'); return answer('down', 0); };
  /** Down with nothing meant by it. */
  const drop = () => {
    const out = qRotate(c.body.tilt, [0, 1, 0]);
    c = { ...c, armed: false, speed: 0, body: letGo(c.body, w, [out[0] * 1.1, 0, out[2] * 1.1], null) };
    go('plunge');
    return answer('air', 0, { rise: 0, sec: 0.4 });
  };
  if (!input.hands) return fall();
  if (was === 'hang') {
    c = { ...c, hung: 0 };
    if (p && input.lostFor === 0 && !input.held) go('lurk', K.lurk.least * input.roll);
    return answer('prowl', 0, { low: 0.35 });
  }
  if (was !== 'climb' && (!p || input.lostFor > 1.5 || (c.hung > K.hangMost && was !== 'poise'))) return drop();

  const want = was === 'climb' ? (c.body.on === 'ceiling' ? Math.min(K.climb, K.creep + 0.8) : K.climb) : 0;
  const speed = c.speed + (want - c.speed) * (1 - Math.exp(-dt / 0.12));
  const s = stepCrawl(c.body, dt, speed, eye);
  c = { ...c, body: s.crawl, speed: s.there ? 0 : speed };
  if (was === 'climb') {
    if (s.there) go('lurk', K.lurk.least + (K.lurk.most - K.lurk.least) * input.roll);
    return answer('prowl', 0, { low: s.there ? 0.35 : 0 });
  }
  if (was === 'lurk') {
    if (t >= sec && p) {
      if (plungeAt(c.body, w, p, K)) go('poise', K.poise.sec + (gazeOff(p, { x: c.body.at[0], z: c.body.at[2] }) > 0.9 ? K.poise.unseen : 0));
      else {
        // You have moved off: after you along the ceiling, if there is a way; if not he waits a little, or comes down.
        const on = c.body.on === 'ceiling' ? ceilingPerch(w, c.body.at, c.body.at[1], p, input.roll2) : null;
        if (on) { c = { ...c, body: { ...c.body, goal: on.at } }; go('climb'); }
        else if (c.hung > K.hangMost * 0.5) return drop();
        else go('lurk', 0.5);
      }
    }
    return answer('prowl', 0, { low: 0.35 });
  }
  if (t < sec) return answer('load', t / sec);
  const aim = plungeAt(c.body, w, p!, K);
  if (!aim) return drop();
  c = { ...c, armed: true, speed: 0, body: letGo(c.body, w, aim.vel, Math.atan2(aim.vel[0], aim.vel[2])) };
  go('plunge');
  return answer('air', 0, { vel: [aim.vel[0], 0, aim.vel[2]], rise: 0, sec: aim.sec });
}

/** The drop onto the player: where they will be if they keep on, or else where they are. */
function plungeAt(c: Crawl, w: CrawlWorld, p: { x: number; z: number; vx: number; vz: number }, K: CrawlTuning) {
  const start = c.on === 'route' ? K.plunge.offWall : 0, lead = 0.3;
  return aimPlunge(c, w, { x: p.x + p.vx * lead, z: p.z + p.vz * lead }, K.plunge.fastest, start) ?? aimPlunge(c, w, p, K.plunge.fastest, start);
}
