// scripts/bullet-trails-capture.mjs - bullet trails check (src/lab/sdf-zombie/bullet-trails.ts) in the arena.
//
// proof: with no bend the picture must match trails off, which shows the frame copy is upright, in place and in the
//        right colours. looks: one enemy volley from the side, three-quarters and head on, the old ring beside it, and
//        the player's own volley. cost: 48 trails on screen, on and off alternated in one page.
// One page, one boot. Env: GAME_OUT, ONLY (proof,looks,cost by default), QUERY (extra URL switches).
import { mkdirSync, writeFileSync } from 'node:fs';
import { openGame } from './lib/cdp-game.mjs';

const OUT = process.env.GAME_OUT ?? 'docs/dev-notes/2027-01-01-bullet-trails';
const ONLY = new Set((process.env.ONLY ?? 'proof,looks,cost').split(','));
/** Tunings to film; null is trails off, which shows the old ring. */
const LOOKS = process.env.LOOKS ? JSON.parse(process.env.LOOKS) : { off: null, on: {} };
mkdirSync(OUT, { recursive: true });
const metrics = {}, game = await openGame(process.env.LAB_VITE_PORT ?? '5393', process.env.LAB_CDP_PORT ?? '9393', { width: 1200, height: 800 });
const GPU = /webgpu|wgsl|pipeline|shader|validation|device (was )?lost|uncaptured|formats do not match/i;
const t0 = Date.now(), log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s]`, ...a);

await game.boot(`level=arena&spawn=zombie&seed=123&frozen&god&bullettrails=1${process.env.QUERY ?? ''}`);
for (let i = 0; i < 100 && !(await game.ev('__sdfGame.bulletTrailsReady()')); i++) await game.sleep(200);
await game.sleep(2500);   // the loading screen fades
log('ready', await game.ev('__sdfGame.bulletTrailsReady()'));
await game.ev(`(() => { const g = __sdfGame; g.freeze(true); g.setAdaptive?.(false); g.setVhs?.(null); g.setSmear?.(0);
  g.setInfiniteAmmo?.(true); g.setViewModelVisible(false); g.selectSlot('shotgun'); g.setLightClockFrozen(true); g.step(60);
  // Enemy rounds, as the soldier fires them. Rows of them fly along +x, past the camera or at it.
  globalThis.volley = (from, dir, n, gap = 0.35) => { const l = Math.hypot(...dir);
    for (let i = 0; i < n; i++) g.enemyRounds().push({ pos: [from[0], from[1] + (i % 3) * gap, from[2] + Math.floor(i / 3) * gap],
      vel: dir.map(d => d / l * 35), ageSec: 0, radius: 0.05, kind: 'pellet' }); };
  globalThis.calm = () => { g.enemyRounds().length = 0; g.setBulletTime(false); g.step(40); g.setBulletTime(true); g.step(40); }; })()`);
const shot = async (name) => { await game.ev('__sdfGame.timeDraws(1)'); await game.sleep(120); const png = await game.shot(); if (name) writeFileSync(`${OUT}/${name}.png`, png); return png; };
/** Mean and greatest channel difference between two PNGs, decoded in the page. */
const differ = (a, b) => game.ev(`(async () => { const px = async (s) => { const i = await createImageBitmap(await (await fetch('data:image/png;base64,' + s)).blob());
  const c = new OffscreenCanvas(i.width, i.height).getContext('2d'); c.drawImage(i, 0, 0); return c.getImageData(0, 0, i.width, i.height).data; };
  const [a, b] = [await px('${a.toString('base64')}'), await px('${b.toString('base64')}')]; let sum = 0, max = 0, moved = 0;
  for (let i = 0; i < a.length; i += 4) { const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])); sum += d; max = Math.max(max, d); if (d > 2) moved++; }
  return { mean: +(sum / (a.length / 4)).toFixed(4), max, movedPct: +(moved / (a.length / 4) * 100).toFixed(2) }; })()`);
/** An enemy volley crossing the room, in mid-flight; the camera then looks from (x, z). */
const crossing = async (pose) => { await game.ev(`calm(); __sdfGame.setPose(${pose}); __sdfGame.step(2); volley([-7, 1.2, -9], [1, 0, 0], 6); __sdfGame.step(95);`); };

if (ONLY.has('proof')) {
  await crossing('0, -3, 0, 0');
  const hide = (on) => game.ev(`__sdfGame.bulletTrailsVisible(${on})`);
  await game.ev('__sdfGame.setBulletTrails({ bendM: 0, shade: 0, sheen: 0 })');
  const flat = await shot('proof-no-bend'); await hide(false); const off = await shot('proof-off'), again = await shot();
  await hide(true); await game.ev('__sdfGame.setBulletTrails({ reset: true })');
  const bent = await shot('proof-bend');
  metrics.proof = { noise: await differ(off, again), noBend: await differ(off, flat), bend: await differ(off, bent), stats: await game.ev('__sdfGame.bulletTrails()') };
  log('proof', JSON.stringify(metrics.proof));
}
if (ONLY.has('debug')) {
  await game.ev('__sdfGame.setLightClockFrozen(true)');
  await crossing('0, -3, 0, 0'); await game.ev('__sdfGame.setBulletTrails({ bendM: 0.3, shade: 1, tailRadiusM: 0.3, headRadiusM: 0.1 })'); await game.ev('__sdfGame.step(1)'); await shot('debug-strong');
  await game.ev('__sdfGame.bulletTrailsVisible(false)'); await shot('debug-off'); await game.ev('__sdfGame.bulletTrailsVisible(true)');
  console.log(JSON.stringify(await game.ev('__sdfGame.bulletTrails()')), JSON.stringify(await game.ev('__sdfGame.bulletTime()')).slice(0, 300));
  console.log(JSON.stringify(game.events().filter(e => e.type !== 'log').slice(-12), null, 1).slice(0, 4000));
}
if (ONLY.has('looks')) {
  // Rows of rounds along the lit east wall (x = 12), 2 m in front of it, or straight at it.
  const along = (pose, steps = 75) => game.ev(`calm(); __sdfGame.setPose(${pose}); __sdfGame.step(30); volley([10, 1.1, -18], [0, 0, 1], 3, 0.4); __sdfGame.step(${steps});`);
  const atWall = (pose) => game.ev(`calm(); __sdfGame.setPose(${pose}); __sdfGame.step(30); volley([5.2, 1.2, -14.5], [1, 0, 0.04], 6, 0.5); __sdfGame.step(45);`);
  for (const [name, tune] of Object.entries(LOOKS)) {
    await game.ev(`__sdfGame.setBulletTrails(${tune === null ? 'false' : 'true'}); ${tune ? `__sdfGame.setBulletTrails(${JSON.stringify({ reset: true, ...tune })})` : ''}`);
    await along('7, -14, Math.PI / 2, 0'); await shot(`side-${name}`);
    await along('8.6, -15.5, Math.PI / 2 + 0.8, 0'); await shot(`three-quarter-a-${name}`);
    await along('8.6, -12.5, Math.PI / 2 - 0.8, 0'); await shot(`three-quarter-b-${name}`);
    await atWall('4, -14.2, Math.PI / 2, 0'); await shot(`head-on-${name}`);
    await game.ev('calm(); __sdfGame.setPose(-8, -14, Math.PI / 2, 0); __sdfGame.step(30); __sdfGame.fire(1); __sdfGame.step(22);'); await shot(`own-${name}`);
    log('look', name);
  }
  await game.ev('__sdfGame.setBulletTrails(true); __sdfGame.setBulletTrails({ reset: true })');
}
if (ONLY.has('cost')) {
  metrics.cost = {};
  for (const n of (process.env.COUNTS ?? '1,12,48').split(',')) {
    metrics.cost[n] = await game.ev(`(async () => { const g = __sdfGame; calm(); g.setPose(7, -14, Math.PI / 2, 0); g.step(30); 
      // Spread over the whole view: eight heights, six distances.
      for (let i = 0; i < ${n}; i++) volley([9 + (i >> 3) * 0.45, 0.35 + (i % 8) * 0.34, -19 + (i % 5) * 0.3], [0, 0, 1], 1);
      g.step(70);
      const sort = v => [...v].sort((a, b) => a - b), med = v => +sort(v)[v.length >> 1].toFixed(2);
      g.setLoopRunning(false);   // no game frame inside a timed one
      await g.timeDraws(5);
      const on = [], off = [], diff = [];
      for (let i = 0; i < 80; i++) { const t = {}; for (const s of i % 2 ? [true, false] : [false, true]) { g.bulletTrailsVisible(s); await g.timeDraws(1); t[s] = await g.timeDraws(3); }
        on.push(t[true]); off.push(t[false]); diff.push(t[true] - t[false]); }
      g.bulletTrailsVisible(true); await g.timeDraws(1);
      return { live: g.bulletTrails().live, onMs: med(on), offMs: med(off), pairedMs: med(diff), quartiles: [sort(diff)[20], sort(diff)[60]].map(v => +v.toFixed(2)) }; })()`, 170000);
    writeFileSync(`${OUT}/cost-${n}.png`, await game.shot()); await game.ev('__sdfGame.setLoopRunning(true)');
    log('cost', n, JSON.stringify(metrics.cost[n]));
  }
}
const bad = game.events().filter(e => e.type === 'exception' || (/error|warning/.test(e.type) && GPU.test(e.text)));
if (bad.length) { metrics.bad = bad.slice(0, 5); process.exitCode = 1; console.log('BAD', JSON.stringify(metrics.bad, null, 1)); }
writeFileSync(`${OUT}/metrics.json`, JSON.stringify(metrics, null, 1) + '\n');
await game.send('Page.navigate', { url: 'about:blank' });
game.close();
process.exit();
