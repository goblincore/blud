// scripts/bullet-time-volley-capture.mjs - bullet time's environment with every part on together: air trails, wall debris, deep holes.
//
// volley: both barrels at a wall 3.5 m away through bullet time. close: the same at 1.5 m. normal: at normal speed. enemy: a soldier's burst
// past the player's head. body: two volleys past a zombie by a wall, which the dust must not lose for long. bays: ten pellets into each wall of fixtures/materials.
// cost: all parts on and off alternated in one page, by view. spikes: a volley stepped frame by frame, on and off. boot: first-frame time, on and off.
// PNGs (gitignored) and metrics-*.json go to GAME_OUT. Env: GAME_OUT, ONLY, TUNE (JSON for setWallDebris), TRAILS (for setBulletTrails). Run through the .sh.
import { mkdirSync, writeFileSync } from 'node:fs';
import { openGame } from './lib/cdp-game.mjs';

const OUT = process.env.GAME_OUT ?? 'docs/dev-notes/2027-01-02-volley-tuning';
const ONLY = new Set((process.env.ONLY ?? 'volley,close,normal,enemy,body').split(','));
mkdirSync(OUT, { recursive: true });
const metrics = {}, game = await openGame(process.env.LAB_VITE_PORT ?? '5397', process.env.LAB_CDP_PORT ?? '9397', { width: 1200, height: 800 });
const GPU = /webgpu|wgsl|pipeline|shader|validation|device (was )?lost|uncaptured|formats do not match/i;
const t0 = Date.now(), log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s]`, ...a);
const ev = body => game.ev(`(async () => { const g = __sdfGame; ${body} })()`, 170000);
const ALL = '&bullettrails=1&walldebris=1&markrelief=1', NONE = '&bullettrails=0&walldebris=0&markrelief=0', E = 'Math.PI / 2';
const any = (...names) => names.some(n => ONLY.has(n));
const check = () => { const bad = game.events().filter(e => e.type === 'exception' || (/error|warning/.test(e.type) && GPU.test(e.text)));
  if (bad.length) { metrics.bad = bad.slice(0, 5); process.exitCode = 1; console.log('BAD', JSON.stringify(metrics.bad, null, 1)); } };
async function room(level) {
  await game.boot(`level=${level}&seed=123&frozen&god${ALL}`);
  for (let i = 0; i < 100 && !(await ev('return g.bulletTrailsReady() && g.wallDebris().drawn')); i++) await game.sleep(200);
  await game.sleep(2500);   // the loading screen fades
  await ev(`g.freeze(true); g.setAdaptive?.(false); g.setVhs?.(null); g.setSmear?.(0); g.setInfiniteAmmo?.(true); g.selectSlot('shotgun'); g.setLightClockFrozen(true); g.step(60);
    ${process.env.TUNE ? `g.setWallDebris(${process.env.TUNE});` : ''} ${process.env.TRAILS ? `g.setBulletTrails(${process.env.TRAILS});` : ''}
    globalThis.fresh = (x, z, yaw, pitch = 0, slow = true) => { g.enemyRounds().length = 0; g.setBulletTime(false); g.step(90); g.clearWallDebris(); g.clearDamageMarks(); g.setPose(x, z, yaw, pitch); g.setBulletTime(slow); g.step(50); };`);
  if (!(await ev('return g.damageMarks().relief'))) throw new Error('relief never became ready');
}
const shot = async name => { await ev('await g.timeDraws(1)'); await game.sleep(80); writeFileSync(`${OUT}/${name}.png`, await game.shot()); };
/** Steps (1/60 s real) after the trigger to photograph. */
const through = async (name, fire, at) => { let done = 0; await ev(fire); for (const n of at) { await ev(`g.step(${n - done})`); done = n; await shot(`${name}-${String(n).padStart(3, '0')}`); }
  const d = await ev('return g.wallDebris()'), t = await ev('return g.bulletTrails()'); log(name, `chunks ${d.chunks} dust ${d.dust} sparks ${d.sparks} trails ${t.live} dropped ${t.dropped} hits ${d.lastHitsMs.toFixed(1)} ms`); };

if (any('volley', 'close', 'normal', 'enemy', 'body', 'own', 'cost', 'spikes')) await room('arena&spawn=zombie');
if (ONLY.has('volley')) { await ev(`fresh(8.5, -14, ${E})`); await through('volley', 'g.fire(2)', [8, 16, 30, 60, 140, 300]); }
if (ONLY.has('close')) { await ev(`fresh(10.5, -14, ${E})`); await through('close', 'g.fire(2)', [8, 20, 60, 140, 300]); }
if (ONLY.has('normal')) { await ev(`fresh(8.5, -14, ${E}, 0, false)`); await through('normal', 'g.fire(2)', [4, 12, 30, 90]); }
if (ONLY.has('enemy')) { await ev(`fresh(8.2, -12.5, ${E} - 0.5)`);
  await through('enemy', `for (let i = 0; i < 8; i++) g.enemyRounds().push({ pos: [8 - i * 0.6, 1.2 + (i % 3) * 0.25, -14.2 + i * 0.2], vel: [35, 0, 0], ageSec: 0, radius: 0.05, kind: 'pellet' })`, [20, 45, 80]); }
if (ONLY.has('body')) {
  // A real double blast into the floor in front of a zombie, then look up at it through the dust.
  const z = await ev('const z = g.zombies()[0]; return z.pos ?? [z.x, 0, z.z]');
  await ev(`fresh(${z[0]}, ${z[2]} + 3.2, 0, -0.1)`); await shot('body-before');
  await ev(`g.setPose(${z[0]}, ${z[2]} + 3.2, 0, -0.62)`);
  await through('body', `g.fire(2); g.step(8); g.setPose(${z[0]}, ${z[2]} + 3.2, 0, -0.1);`, [20, 60, 140]); }
if (ONLY.has('own')) for (const own of (process.env.OWN ?? '0.35').split(',')) {   // the player's own trails, against a lit wall 6 m away
  await ev(`g.setBulletTrails({ ownMul: ${own} }); fresh(6, -14, ${E})`); await through(`own-${own}`, 'g.fire(2)', [18, 26, 36, 60]); }
if (ONLY.has('cost')) {
  metrics.cost = {};
  const views = {
    // Two double blasts at the wall, a soldier's burst crossing, dust near full size: the most play should show.
    volley: `fresh(8.5, -14, ${E}); g.fire(2); g.step(40); g.fire(2); burst(8); g.step(24);`,
    close: `fresh(10.5, -14, ${E}); g.fire(2); g.step(40); g.fire(2); burst(8); g.step(30);`,
    // Every cap full, which play does not reach.
    caps: `fresh(8.5, -14, ${E}); g.setWallDebris({ sparks: 4 }); for (let i = 0; i < 216; i++) { g.markShot([8, 1.5, -14], [14, 0.2 + (i % 11) * 0.28, -18 + (i % 23) * 0.35], 'pellet'); if (i % 8 === 7) g.step(1, 0); } burst(48); g.step(14); g.setWallDebris({ sparks: 1 });` };
  await ev(`globalThis.burst = n => { for (let i = 0; i < n; i++) g.enemyRounds().push({ pos: [10.9 + (i % 3) * 0.3, 0.5 + (i % 8) * 0.3, -18 + (i >> 3) * 0.4], vel: [0, 0, 35], ageSec: 0, radius: 0.05, kind: 'pellet' }); };`);
  const only = process.env.VIEWS?.split(',');
  for (const [name, lay] of Object.entries(views)) { if (only && !only.includes(name)) continue;
    metrics.cost[name] = await ev(`${lay}
      const sort = v => [...v].sort((a, b) => a - b), med = v => +sort(v)[v.length >> 1].toFixed(2), on = [], off = [], diff = [];
      const show = s => { g.bulletTrailsVisible(s && g.bulletTrails().live > 0); g.wallDebrisVisible(s); g.setMarkRelief(s); };
      const { chunks, dust, sparks } = g.wallDebris(), trails = g.bulletTrails().live; g.setLoopRunning(false); await g.timeDraws(5);
      for (let i = 0; i < 60; i++) { const t = {}; for (const s of i % 2 ? [true, false] : [false, true]) { show(s); await g.timeDraws(1); t[s] = await g.timeDraws(3); } on.push(t[true]); off.push(t[false]); diff.push(t[true] - t[false]); }
      show(true); await g.timeDraws(1); return { chunks, dust, sparks, trails, offMs: med(off), onMs: med(on), pairedMs: med(diff), middleHalf: [sort(diff)[15], sort(diff)[45]].map(v => +v.toFixed(2)) };`);
    writeFileSync(`${OUT}/cost-${name}.png`, await game.shot()); await ev('g.setLoopRunning(true)'); log('cost', name, JSON.stringify(metrics.cost[name])); }
}
if (ONLY.has('spikes')) {
  // The step alone (game code) and the step with its draw, from the trigger on. Medians over six volleys, and the worst frame of each.
  metrics.spikes = await ev(`const med = v => +[...v].sort((a, b) => a - b)[v.length >> 1].toFixed(2), out = {}, runs = { on: [], off: [] };
    for (let r = 0; r < 12; r++) { const on = r % 2 === 0; g.setBulletTrails(on); g.setWallDebris(on); g.setMarkRelief(on); fresh(8.5, -14, ${E}); g.setLoopRunning(false); await g.timeDraws(2);
      g.fire(2); const cpu = [], all = []; for (let i = 0; i < 40; i++) { const a = performance.now(); g.step(1); const b = performance.now(); cpu.push(b - a); all.push(b - a + await g.timeDraws(1)); }
      runs[on ? 'on' : 'off'].push({ cpuWorst: Math.max(...cpu), cpuMed: med(cpu), worst: Math.max(...all), med: med(all), hitsMs: g.wallDebris().lastHitsMs }); g.setLoopRunning(true); }
    for (const k of ['on', 'off']) out[k] = Object.fromEntries(Object.keys(runs[k][0]).map(f => [f, med(runs[k].map(x => x[f]))])); g.setBulletTrails(true); g.setWallDebris(true); g.setMarkRelief(true); return out;`);
  log('spikes', JSON.stringify(metrics.spikes));
}
check();
if (ONLY.has('bays')) {
  await room('fixtures/materials&breathe=0');
  for (const [i, name] of ['stone', 'metal', 'wood', 'soft'].entries()) { const x = -6 + i * 4 + [0.55, 0.5, 0.35, 0][i];
    await ev(`fresh(${x}, -2.9, 0)`);
    await through(`bay-${name}`, `for (let i = 0; i < 10; i++) { const a = i * 2.4, r = 0.17 * Math.sqrt(i); g.markShot([${x}, 1.6, -2.9], [${x} + Math.cos(a) * r, 1.6 + Math.sin(a) * r, -6], 'pellet'); }`, [10, 40, 120, 340]); }
  check();
}
if (ONLY.has('boot')) {
  metrics.boot = { on: [], off: [] };
  for (let i = 0; i < 6; i++) { const on = i % 2 === 1; await game.boot(`level=arena&spawn=zombie&seed=123&frozen&god${on ? ALL : NONE}`);
    const p = await game.ev('window.__warmDone?.phases'); metrics.boot[on ? 'on' : 'off'].push(Math.round(p?.drawOnce)); log('boot', on ? 'on' : 'off', JSON.stringify(p)); }
}
writeFileSync(`${OUT}/metrics-${[...ONLY].join('-')}.json`, JSON.stringify(metrics, null, 1) + '\n');
await game.send('Page.navigate', { url: 'about:blank' });
game.close();
process.exit();
