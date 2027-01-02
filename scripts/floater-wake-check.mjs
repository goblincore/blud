// scripts/floater-wake-check.mjs — enemy behaviour in the running game, hand-stepped at 60 Hz (so the seconds are game
// seconds, whatever the machine does):
//   floater   arena, a teratoma in front of the player: first sight -> wind-up -> first shot, per distance
//   rooms     the ring testbed: gunfire in one room; who knows about the player after it, by rooms away
// Usage: node scripts/floater-wake-check.mjs <vite port> <cdp port> [floater|rooms|all] [shots dir]
// Start the two servers with scripts/lab-servers.sh.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openGame } from './lib/cdp-game.mjs';

const [VITE, CDP, WHAT = 'all', SHOTS] = process.argv.slice(2);
const g = await openGame(Number(VITE), Number(CDP), SHOTS ? {} : { width: 160, height: 90 });   // small: every step draws
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const snap = async (name) => { if (SHOTS) writeFileSync(join(SHOTS, `${name}.png`), await g.shot()); };

if (WHAT === 'floater' || WHAT === 'all') {
  await g.boot('level=arena&spawn=teratoma');
  for (const [dist, shoot] of [[9.5], [8], [6], [4], [4, true], [9, true]]) {
    const r = await g.ev(`(() => {
      const G = __sdfGame;
      const settle = () => {   // behind a fresh body, out of its sight, until every old fireball has burst
        const at = G.zombies()[0], put = a => G.placePlayer({ x: a.pos[0] - Math.sin(a.yaw) * 7, z: a.pos[2] - Math.cos(a.yaw) * 7, yaw: 0 });
        put(at); G.arena(0);
        for (let f = 0; f < 120; f++) { put(G.zombies()[0]); G.step(1); }
        return G.zombies()[0];
      };
      const a = settle(), p0 = a.pos, d = ${dist}, shoot = ${!!shoot};
      // In front of it, on the line it faces, looking back at it.
      const x = p0[0] + Math.sin(a.yaw) * d, z = p0[2] + Math.cos(a.yaw) * d;
      const yaw = Math.atan2(p0[0] - x, -(p0[2] - z));
      const shots = []; let seen = null, aim = null, broke = null, shotAt = null, last = '', minD = d;
      for (let f = 0; f < 60 * 12 && shots.length < (d === 6 ? 4 : 1); f++) {
        G.placePlayer({ x, z, yaw });
        G.step(1);
        const b = G.brains().find(q => q.id === a.id); if (!b) break;
        const t = (f + 1) / 60;
        if (seen === null && G.encounter().orders.find(o => o.id === a.id)?.visible) seen = t;
        if (aim === null && b.state === 'aim') aim = t;
        // shoot: one barrel into it half-way through its first wind-up. Did that stop the shot?
        if (shoot && shotAt === null && b.state === 'aim' && b.aimT > .5) { G.fire(1); shotAt = t; }
        if (shotAt !== null && broke === null && b.state !== 'aim') broke = b.state;
        if (b.state === 'fire' && last !== 'fire') shots.push(+(t - (seen ?? 0)).toFixed(2));
        last = b.state; minD = b.dist;
        if (G.setHealth) G.setHealth(100);
      }
      return { dist: d, seen, aim: aim === null ? null : +(aim - seen).toFixed(2), shots, ...(shoot ? { shotAt, then: broke } : {}), endDist: +minD.toFixed(1) };
    })()`, 180000);
    console.log(JSON.stringify(r));
  }
}

if (WHAT === 'rooms' || WHAT === 'all') {
  // The ring: four rooms in a square (1-2-3-4-1) round a solid block, so 1 and 3 are two rooms apart and under 12 m.
  await g.boot('');
  for (const [room, x, z] of [[1, -4.8, -4.8], [3, 4.8, 4.8]]) {
    const r = await g.ev(`(() => {
      const G = __sdfGame;
      const put = () => G.placePlayer({ x: ${x}, z: ${z}, yaw: 0, pitch: 0.6 });
      // There BEFORE the cast comes back: a body that saw the last spot would already be awake.
      put(); G.step(1); G.resetCast(); put();
      const cast = G.zombies().map(a => ({ id: a.id, room: a.room, pos: a.pos }));
      const woke = new Map(), saw = new Set(), first = new Map();
      for (let f = 0; f < 60 * 4; f++) {
        put();
        if (f % 60 === 5) G.fire(1);
        G.step(1);
        if (G.setHealth) G.setHealth(100);
        for (const o of G.encounter().orders) {
          if (o.visible) saw.add(o.id);
          if (!woke.has(o.id) && !['idle', 'return'].includes(o.mode)) { woke.set(o.id, +(f / 60).toFixed(2)); first.set(o.id, o.visible ? 'sight' : 'told'); }
        }
      }
      const now = new Map(G.zombies().map(a => [a.id, a]));
      return cast.map(c => ({ room: c.room, id: c.id, dist: +Math.hypot(c.pos[0] - ${x}, c.pos[2] - ${z}).toFixed(1),
        woke: woke.get(c.id) ?? null, by: first.get(c.id) ?? null, moved: now.get(c.id) ? +Math.hypot(now.get(c.id).pos[0] - c.pos[0], now.get(c.id).pos[2] - c.pos[2]).toFixed(1) : null }));
    })()`, 180000);
    const reach = { 1: { 1: 0, 2: 1, 4: 1 }, 3: { 3: 0, 2: 1, 4: 1 } }[room];
    console.log(`player in room ${room}, one shot a second for 4 s (rooms away: 0 same, 1 joined, 2+ farther)`);
    for (const e of r.sort((a, b) => (reach[a.room] ?? 2) - (reach[b.room] ?? 2) || a.dist - b.dist)) console.log(`   away ${reach[e.room] ?? '2+'}`, JSON.stringify(e));
  }
}
await snap('end');
const errs = g.errors();
if (errs.length) console.log('page errors:', JSON.stringify(errs.slice(0, 5)));
g.close();
process.exit(0);
