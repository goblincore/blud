// scripts/wall-debris-capture.mjs - wall debris check (src/lab/sdf-zombie/wall-debris.ts) in the arena.
//
// slug, volley: one shot at the east wall through bullet time. close: a volley into a wall 1.5 m away. floor, enemy: the
// floor and enemy rounds. skin: dust in front of a zombie. rubble: what is left after many shots. cost: both caps full,
// on and off alternated in one page, and the CPU of a volley.
// materials (LEVEL=night-train or the-wake): what rays from inside each room meet, then a slug and a volley into metal, wood and
// something soft. One page, one boot. Env: GAME_OUT, ONLY (also: both, with the trails; sector; bays, each wall class in the LEVEL=fixtures/materials test room), LEVEL, TUNE (JSON for setWallDebris), QUERY (extra URL switches).
import { mkdirSync, writeFileSync } from 'node:fs';
import { openGame } from './lib/cdp-game.mjs';

const OUT = process.env.GAME_OUT ?? 'docs/dev-notes/2027-01-01-wall-debris';
const ONLY = new Set((process.env.ONLY ?? 'slug,volley,close,floor,enemy,skin,rubble,cost').split(','));
mkdirSync(OUT, { recursive: true });
const metrics = {}, game = await openGame(process.env.LAB_VITE_PORT ?? '5395', process.env.LAB_CDP_PORT ?? '9395', { width: 1200, height: 800 });
const GPU = /webgpu|wgsl|pipeline|shader|validation|device (was )?lost|uncaptured|formats do not match/i;
const t0 = Date.now(), log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s]`, ...a);

await game.boot(`level=${process.env.LEVEL ?? 'arena&spawn=zombie'}&seed=123&frozen&god&walldebris=1${process.env.QUERY ?? ''}`);
for (let i = 0; i < 100 && !(await game.ev('__sdfGame.wallDebris().drawn')); i++) await game.sleep(200);
await game.sleep(2500);   // the loading screen fades
await game.ev(`(() => { const g = __sdfGame; g.freeze(true); g.setAdaptive?.(false); g.setVhs?.(null); g.setSmear?.(0); g.setInfiniteAmmo?.(true);
  g.setViewModelVisible(false); g.selectSlot('shotgun'); g.setLightClockFrozen(true); g.step(60); ${process.env.TUNE ? `g.setWallDebris(${process.env.TUNE});` : ''}
  globalThis.fresh = (x, z, yaw, pitch = 0, slow = true) => { g.setBulletTime(false); g.step(90); g.clearWallDebris(); g.clearDamageMarks(); g.setPose(x, z, yaw, pitch); g.setBulletTime(slow); g.step(50); }; })()`);
const E = 'Math.PI / 2';
const shot = async (name) => { await game.ev('__sdfGame.timeDraws(1)'); await game.sleep(120); writeFileSync(`${OUT}/${name}.png`, await game.shot()); };
/** Steps (1/60 s real) after the trigger to photograph. */
const through = async (name, fire, at) => { let done = 0; await game.ev(fire); for (const n of at) { await game.ev(`__sdfGame.step(${n - done})`); done = n; await shot(`${name}-${String(n).padStart(3, '0')}`); } log(name, 'drawOnce', await game.ev('window.__warmDone?.phases?.drawOnce'), JSON.stringify(await game.ev('__sdfGame.wallDebris()'))); };

if (ONLY.has('slug')) { await game.ev(`fresh(9, -14, ${E})`); await through('slug', '__sdfGame.fireSlug()', [12, 24, 60, 140, 400]); }
if (ONLY.has('volley')) { await game.ev(`fresh(8.5, -14, ${E})`); await through('volley', '__sdfGame.fire(1)', [12, 24, 60, 140, 400]); }
if (ONLY.has('close')) { await game.ev(`fresh(10.5, -14, ${E})`); await through('close', '__sdfGame.fire(1)', [10, 40, 120]); }
if (ONLY.has('floor')) { await game.ev(`fresh(6, -14, ${E}, -0.6)`); await through('floor', '__sdfGame.fire(1)', [24, 90]); }
if (ONLY.has('enemy')) {
  await game.ev(`fresh(8.2, -12.5, ${E} - 0.5)`);
  await through('enemy', `for (let i = 0; i < 6; i++) __sdfGame.enemyRounds().push({ pos: [9 - i * 0.5, 1.1 + (i % 3) * 0.3, -14.6 + i * 0.25], vel: [35, 0, 0], ageSec: 0, radius: 0.05, kind: 'pellet' })`, [30, 60, 110]);
}
if (ONLY.has('skin')) {
  // Slugs into the floor between the camera and the zombie: the dust must veil its skin.
  const z = await game.ev('__sdfGame.zombies()[0]'), [x, , zz] = z.pos ?? [z.x, 0, z.z];
  await game.ev(`fresh(${x}, ${zz} + 3, 0, -0.1)`); await shot('skin-before');
  await through('skin', `for (const dx of [-0.35, 0.3]) __sdfGame.markShot([${x} + dx, 1, ${zz} + 1.2], [${x} + dx, -1, ${zz} + 1.1], 'slug')`, [30, 90]);
}
if (ONLY.has('rubble')) {
  await game.ev(`fresh(9.5, -14, ${E}, -0.35, false); for (let i = 0; i < 5; i++) { __sdfGame.setPose(9.5, -15 + i * 0.5, ${E}, 0); i % 2 ? __sdfGame.fire(1) : __sdfGame.fireSlug(); __sdfGame.step(70); } __sdfGame.setPose(9.6, -14, ${E}, -0.5); __sdfGame.step(150);`);
  await shot('rubble');
  await game.ev(`__sdfGame.setPose(10.8, -14, ${E}, -0.95); __sdfGame.step(20)`); await shot('rubble-near');
  log('rubble', JSON.stringify(await game.ev('__sdfGame.wallDebris()')));
}
if (ONLY.has('both')) { await game.ev(`__sdfGame.setBulletTrails(true); fresh(7, -14, ${E})`); await through('both', '__sdfGame.fireSlug()', [14, 40]); }
if (ONLY.has('sector')) {   // needs LEVEL=fixtures/sectors: floors and risers from the level's sectors
  await game.ev('__sdfGame.setBulletTime(true); __sdfGame.step(50); __sdfGame.fireSlug(); __sdfGame.step(24)'); await shot('sector-slug');
  await game.ev('__sdfGame.step(60); __sdfGame.fire(1); __sdfGame.step(20)'); await shot('sector');
  await game.ev('__sdfGame.step(200)'); await shot('sector-rest'); log('sector', JSON.stringify(await game.ev('__sdfGame.wallDebris()')));
}
if (ONLY.has('bays')) {   // needs LEVEL=fixtures/materials: a slug into each bay
  for (const [i, name] of ['stone', 'metal', 'wood', 'soft'].entries()) { const x = -6 + i * 4;
    await game.ev(`fresh(${x}, -2.9, 0)`); await through(`bay-${name}`, `__sdfGame.markShot([${x}, 1.6, -3], [${x}, 1.6, -6], 'slug')`, [12, 40]); }
}
if (ONLY.has('materials')) {
  const { readFileSync } = await import('node:fs');
  const def = JSON.parse(readFileSync(`public/assets/levels/${process.env.LEVEL}.level.json`, 'utf8')), from = [];
  for (const r of def.rooms) for (let z = r.min[1] + 1.5; z < r.max[1] - 1; z += 1.5) for (const k of [0.3, 0.5, 0.7]) from.push([r.min[0] + (r.max[0] - r.min[0]) * k, 1.45, z]);
  const met = await game.ev(`(() => { const out = []; for (const f of ${JSON.stringify(from)}) for (let a = 0; a < 16; a++) for (const dy of [0, -1.5]) { const yaw = a * Math.PI / 8;
    const h = __sdfGame.wallAt(f, [f[0] + Math.sin(yaw) * 6, f[1] + dy, f[2] - Math.cos(yaw) * 6]); if (!h) continue;
    const n = h.normal, around = [[-0.3, 0], [0.3, 0], [0, 0.25], [0, -0.25]].filter(([u, v]) => { const q = [h.pos[0] + n[2] * u, h.pos[1] + v, h.pos[2] - n[0] * u];
      return __sdfGame.wallAt(f, q.map((c, i) => c + (c - f[i]) * 0.1))?.material === h.material; }).length;
    out.push({ ...h, f, broad: around, d: Math.hypot(h.pos[0] - f[0], h.pos[1] - f[1], h.pos[2] - f[2]) }); } return out; })()`);
  const by = {}; for (const m of met) by[`${m.kind} ${m.material}`] = (by[`${m.kind} ${m.material}`] ?? 0) + 1;
  log('met', JSON.stringify(Object.entries(by).sort((a, b) => b[1] - a[1])));
  // Square on to the wall, 1.6 to 2.6 m away; the most common material of each class first.
  const square = m => { const d = [0, 1, 2].map(i => (m.f[i] - m.pos[i]) / m.d); return d[0] * m.normal[0] + d[2] * m.normal[2]; };
  for (const kind of ['metal', 'wood', 'soft']) {
    const all = met.filter(m => m.kind === kind && m.d > 1.5 && m.d < 2.7 && square(m) > 0.75).sort((a, b) => b.broad - a.broad || by[`${kind} ${b.material}`] - by[`${kind} ${a.material}`] || square(b) - square(a));
    const m = all[Number(process.env.NTH ?? 0) % Math.max(1, all.length)]; if (!m) { log(kind, 'no spot'); continue; }
    log(kind, m.material, JSON.stringify(m.pos.map(v => +v.toFixed(2))));
    const look = `${m.f[0]}, ${m.f[2]}, ${Math.atan2(m.pos[0] - m.f[0], m.f[2] - m.pos[2])}, ${Math.atan2(m.pos[1] - m.f[1], Math.hypot(m.pos[0] - m.f[0], m.pos[2] - m.f[2]))}`;
    const to = m.pos.map((v, i) => v + (v - m.f[i]) * 0.2), side = [m.normal[2], 0, -m.normal[0]];
    await game.ev(`fresh(${look}); __sdfGame.step(60)`);
    await through(`${kind}-slug`, `__sdfGame.markShot(${JSON.stringify(m.f)}, ${JSON.stringify(to)}, 'slug')`, [6, 16, 50, 160]);
    await game.ev(`fresh(${look})`);
    await through(`${kind}-volley`, `for (let i = 0; i < 10; i++) { const a = i * 2.4, r = 0.11 * Math.sqrt(i); __sdfGame.markShot(${JSON.stringify(m.f)}, ${JSON.stringify(to)}.map((v, k) => v + ${JSON.stringify(side)}[k] * Math.cos(a) * r + (k === 1 ? Math.sin(a) * r : 0)), 'pellet') }`, [10, 40]);
  }
}
if (ONLY.has('cost')) {
  metrics.cost = {};
  const hits = [];
  for (let i = 0; i < 5; i++) { await game.ev(`fresh(8.5, -14, ${E}, 0, false); __sdfGame.fire(2); __sdfGame.step(12)`); hits.push((await game.ev('__sdfGame.wallDebris()')).lastHitsMs); }
  metrics.cost.volleyCpuMs = hits.map(v => +v.toFixed(2)); metrics.cost.volleyChunks = (await game.ev('__sdfGame.wallDebris()')).chunks;
  const S = { full: 'for (let i = 0; i < 128; i++) { g.markShot([8, 1.5, -14], [14, 0.2 + (i % 11) * 0.28, -18 + (i % 23) * 0.35], "pellet"); if (i % 8 === 7) g.step(1, 0); }',
    sparks: 'g.setBulletTime(true); g.step(50); g.setWallDebris({ sparks: 4 }); for (let i = 0; i < 128; i++) { g.markShot([8, 1.5, -14], [14, 0.2 + (i % 11) * 0.28, -18 + (i % 23) * 0.35], "pellet"); if (i % 8 === 7) g.step(1, 0); }',   // stone throws one a pellet: four times that fills the cap
    close: 'g.setPose(10.5, -14, Math.PI / 2, 0); g.step(5); for (let i = 0; i < 16; i++) { g.markShot([10.5, 1.5, -14], [14, 1 + (i % 4) * 0.4, -15 + (i % 5) * 0.5], i % 4 ? "pellet" : "slug"); if (i % 8 === 7) g.step(1, 0); }' };
  const only = process.env.COST?.split(',');   // COST=close times one view, PART=chunks|dust|sparks one of the draws
  for (const [name, lay] of Object.entries(S)) {
    if (only && !only.includes(name)) continue;
    metrics.cost[name] = await game.ev(`(async () => { const g = __sdfGame; fresh(8.5, -14, ${E}); ${lay} g.step(${name === 'sparks' ? 6 : 120});   // the dust near its full size, or every spark in flight

      const sort = v => [...v].sort((a, b) => a - b), med = v => +sort(v)[v.length >> 1].toFixed(2);
      g.setLoopRunning(false); await g.timeDraws(5);
      const on = [], off = [], diff = [];
      for (let i = 0; i < 80; i++) { const t = {}; for (const s of i % 2 ? [true, false] : [false, true]) { g.wallDebrisVisible(s${process.env.PART ? `, '${process.env.PART}'` : ''}); await g.timeDraws(1); t[s] = await g.timeDraws(3); }
        on.push(t[true]); off.push(t[false]); diff.push(t[true] - t[false]); }
      g.wallDebrisVisible(true); await g.timeDraws(1);
      const { chunks, dust, sparks } = g.wallDebris(); g.setWallDebris({ sparks: 1 });
      return { chunks, dust, sparks, onMs: med(on), offMs: med(off), pairedMs: med(diff), quartiles: [sort(diff)[20], sort(diff)[60]].map(v => +v.toFixed(2)) }; })()`, 170000);
    writeFileSync(`${OUT}/cost-${name}.png`, await game.shot()); await game.ev('__sdfGame.setLoopRunning(true)');
  }
  log('cost', JSON.stringify(metrics.cost));
}
const bad = game.events().filter(e => e.type === 'exception' || (/error|warning/.test(e.type) && GPU.test(e.text)));
if (bad.length) { metrics.bad = bad.slice(0, 5); process.exitCode = 1; console.log('BAD', JSON.stringify(metrics.bad, null, 1)); }
writeFileSync(`${OUT}/metrics.json`, JSON.stringify(metrics, null, 1) + '\n');
await game.send('Page.navigate', { url: 'about:blank' });
game.close();
process.exit();
