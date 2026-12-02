// docs/dev-notes/2026-11-30-dream-look-test/capture-level.mjs
//
// THE SECOND SET OF LESSONS, GAME HALF (2026-11-30, the owner's choice of level): thousands of frames from seeded
// random standing places all over ONE sector level, by default the Doom E1M1 experiment (?level=doom-e1m1; its level
// file is a gitignored dev placeholder, so these frames are for research, not for a network that ships). A place is
// kept when the floor under it and half a metre round it is level and has headroom; about half the headings face a
// nearby enemy, pickup or light so most frames have something in them. Enemies stand at their spawns (frozen).
// Writes <out>/tNNNN.png and frames.json. It can be stopped and started again (frames already written are kept).
//
//   LAB_TMP=.lab-tmp LAB_VITE_PORT=5397 LAB_CDP_PORT=9397 scripts/native-spike/servers.sh \
//     node docs/dev-notes/2026-11-30-dream-look-test/capture-level.mjs 5397 9397 .lab-tmp/dream2/train/frames
//   TRAIN_LEVEL (default doom-e1m1), TRAIN_COUNT (default 3000).
//   Do not edit the game's source while it runs: the dev server reloads the page under it.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyShipDefaults, bootCloseupPage, connectGame, failHard, sleep } from '../../../scripts/lib/sdf-closeup-stage.mjs';
import { waitForLoader } from '../../../scripts/lib/wait-loader.mjs';

const VITE = Number(process.argv[2] ?? 5397);
const CDP = Number(process.argv[3] ?? 9397);
const OUT = process.argv[4] ?? '.lab-tmp/dream2/train/frames';
const LEVEL = process.env.TRAIN_LEVEL ?? 'doom-e1m1';
const COUNT = Number(process.env.TRAIN_COUNT ?? 3000);
mkdirSync(OUT, { recursive: true });

const { send, evaluate } = await connectGame({ vite: VITE, cdp: CDP, width: 1280, height: 800 });
await bootCloseupPage({ send, evaluate, url: `http://localhost:${VITE}/sdf-game.html?level=${LEVEL}&god=1&frozen=1&vhs=off` });
await waitForLoader(evaluate, { fail: failHard });
let crowd = 'pending';
for (let i = 0; i < 1200 && crowd !== 'ready' && crowd !== 'failed'; i++) {
  crowd = await evaluate('__sdfGame.warmBackground().crowd');
  if (crowd !== 'ready') await sleep(1000);
}
if (crowd !== 'ready') failHard(`the crowd program is ${crowd}`);
await applyShipDefaults(evaluate);

// The places, worked out in the page (it has the level's ground): seeded, so a second run asks for the same ones.
const places = JSON.parse(await evaluate(`(async () => {
  const L = await (await fetch('/assets/levels/${LEVEL}.level.json')).json();
  const marks = [...(L.spawns ?? []), ...(L.pickups ?? []), ...(L.lights ?? []), ...(L.barrels ?? [])].map((m) => [m.pos[0], m.pos[2]]);
  const xs = marks.map((m) => m[0]), zs = marks.map((m) => m[1]);
  const box = [Math.min(...xs) - 8, Math.max(...xs) + 8, Math.min(...zs) - 8, Math.max(...zs) + 8];
  let seed = 90210;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const ok = (x, z) => {
    const g = __sdfGame.ground(x, z);
    if (!Number.isFinite(g.floor) || (Number.isFinite(g.ceil) && g.ceil - g.floor < 2.0)) return false;
    for (const [dx, dz] of [[0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5]]) {
      const h = __sdfGame.ground(x + dx, z + dz).floor;
      if (!Number.isFinite(h) || Math.abs(h - g.floor) > 0.4) return false;
    }
    return true;
  };
  const out = [];
  for (let tries = 0; out.length < ${COUNT} && tries < ${COUNT} * 400; tries++) {
    const x = box[0] + rnd() * (box[1] - box[0]), z = box[2] + rnd() * (box[3] - box[2]);
    const a = rnd(), b = rnd(), c = rnd();
    if (!ok(x, z)) continue;
    let yaw = a * Math.PI * 2;
    if (b < 0.5) {
      const near = marks.filter((m) => { const d = Math.hypot(m[0] - x, m[1] - z); return d > 3 && d < 18; });
      if (near.length) { const m = near[Math.floor(c * near.length)]; yaw = Math.atan2(m[0] - x, -(m[1] - z)) + (rnd() - 0.5) * 0.5; }
    }
    out.push({ x, z, yaw, pitch: -0.04 + (rnd() - 0.5) * 0.3 });
  }
  return JSON.stringify(out);
})()`, 300_000));
if (places.length < COUNT) console.log(`only ${places.length} standing places were found`);
const list = [];
for (let i = 0; i < places.length; i++) {
  const p = places[i];
  const name = `t${String(i).padStart(4, '0')}`;
  list.push({ name, level: LEVEL, ...p });
  if (existsSync(join(OUT, `${name}.png`))) continue;
  await evaluate(`(async () => { __sdfGame.placePlayer({ x: ${p.x}, z: ${p.z}, yaw: ${p.yaw}, pitch: ${p.pitch} }); __sdfGame.step(4); await __sdfGame.resolveGpu(); return 1; })()`, 300_000);
  writeFileSync(join(OUT, `${name}.png`), Buffer.from(await evaluate('__sdfGame.presentedShot()'), 'base64'));
  if (i % 200 === 199) console.log(`${i + 1} of ${places.length}`);
}
writeFileSync(join(OUT, 'frames.json'), JSON.stringify(list));
console.log('wrote', OUT, list.length, 'frames');
process.exit(0);
