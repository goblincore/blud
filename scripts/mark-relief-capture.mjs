// scripts/mark-relief-capture.mjs - deep bullet holes (src/lab/sdf-zombie/mark-atlas.ts) against the flat ones, on the same marks.
//
// (A breathing flesh wall swells over its marks, so it is held still.)
// materials: fixtures/materials, a bay each of stone, metal, wood and flesh: head on and from the side. arena: a real slug and
// volley by torchlight, near and far. cost: the ring full, flat and deep alternated in one page, and marks off; then a close view.
// boot: the first frame's time. PNGs (gitignored) and metrics.json go to GAME_OUT. Env: GAME_OUT, ONLY, WALLS (stone,metal,wood,soft). Run through scripts/mark-relief-capture.sh.
import { mkdirSync, writeFileSync } from 'node:fs';
import { openGame } from './lib/cdp-game.mjs';

const OUT = process.env.GAME_OUT ?? 'docs/dev-notes/2027-01-02-mark-relief';
const ONLY = new Set((process.env.ONLY ?? 'materials,arena,cost').split(','));
mkdirSync(OUT, { recursive: true });
const metrics = {}, game = await openGame(process.env.LAB_VITE_PORT ?? '5396', process.env.LAB_CDP_PORT ?? '9396', { width: 1200, height: 800 });
const GPU = /webgpu|wgsl|pipeline|shader|validation|device (was )?lost|uncaptured/i;
const t0 = Date.now(), log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s]`, ...a);
const ev = body => game.ev(`(async () => { const g = __sdfGame; ${body} })()`, 170000);
async function section(name, query, run) {
  if (!ONLY.has(name)) return;
  await game.boot(`${query}&seed=123&frozen&god`);
  await game.sleep(2000);   // the loading screen fades
  await ev(`g.freeze(true); g.setAdaptive?.(false); g.setVhs?.(null); g.setSmear?.(0); g.setInfiniteAmmo?.(true); g.setViewModelVisible(false); g.setLightClockFrozen(true);
    globalThis.torch = () => { for (const type of ['keydown', 'keyup']) { dispatchEvent(new KeyboardEvent(type, { code: 'KeyF' })); g.step(1); } };
    g.selectSlot('shotgun'); g.step(60); g.setMarkRelief(true); for (let i = 0; i < 300 && !g.damageMarks().relief; i++) g.step(1);`);
  if (!(await ev('return g.damageMarks().relief'))) throw new Error('relief never became ready');
  await run();
  const bad = game.events().filter(e => e.type === 'exception' || (/error|warning/.test(e.type) && GPU.test(e.text)));
  if (bad.length) { metrics.bad = bad.slice(0, 5); process.exitCode = 1; console.log('BAD', JSON.stringify(metrics.bad, null, 1)); }
  log(name, 'done; boot', JSON.stringify(await game.ev('window.__warmDone?.phases?.drawOnce')), 'marks', JSON.stringify(await game.ev('__sdfGame.damageMarks()')));
}
/** The same picture with deep holes and with flat ones. */
const pair = async name => { for (const [on, tag] of [[true, 'deep'], [false, 'flat']]) {
  await ev(`g.setMarkRelief(${on}); g.step(2, 0); await g.timeDraws(1);`); await game.sleep(80); writeFileSync(`${OUT}/${name}-${tag}.png`, await game.shot()); }
  await ev('g.setMarkRelief(true); g.step(1, 0);'); };

await section('materials', 'level=fixtures/materials&breathe=0', async () => {
  for (const [i, name] of ['stone', 'metal', 'wood', 'soft'].entries()) {
    if (process.env.WALLS && !process.env.WALLS.split(',').includes(name)) continue;
    const x = -6 + i * 4 + [0.55, 0.5, 0.35, 0][i], spots = [[-0.34, 0.16], [-0.3, -0.2], [0.42, 0.24], [0.38, -0.22], [0.02, 0.3]];
    log(name, JSON.stringify(await ev(`g.clearDamageMarks(); g.markShot([${x}, 1.6, -3], [${x}, 1.58, -6], 'slug');
      for (const [u, v] of ${JSON.stringify(spots)}) g.markShot([${x}, 1.6, -3], [${x} + u * 1.5, 1.6 + v * 1.5, -6], 'pellet');
      g.setPose(${x}, -3.9, 0, 0); g.step(10); return g.wallAt([${x}, 1.6, -3], [${x}, 1.6, -6]);`)));
    await pair(`${name}-front`);
    await ev(`g.setPose(${x} - 0.85, -4.35, Math.atan2(0.8, 0.65), 0); g.step(10);`); await pair(`${name}-side`);
    // By the bay's own lamp, up and to the left.
    await ev(`torch(); g.setPose(${x} + 0.1, -4.05, 0, 0); g.step(10);`); await pair(`${name}-lamp`);
    await ev('torch(); g.step(120);');
  }
});
await section('arena', 'level=arena&spawn=zombie', async () => {
  await ev('g.setPose(9.6, -14, Math.PI / 2, 0); g.fireSlug(); g.step(60); g.setPose(9.6, -13.2, Math.PI / 2, 0); g.fire(1); g.step(40); g.setPose(10.6, -13.6, Math.PI / 2, 0); g.step(20);');
  await pair('arena-near');
  await ev('g.setPose(11.2, -12.6, Math.PI / 2 - 0.95, 0); g.step(20);'); await pair('arena-side');
  await ev('g.setPose(7, -13.6, Math.PI / 2, 0); g.step(20);'); await pair('arena-far');
});
await section('cost', 'level=arena&spawn=zombie', async () => {
  metrics.cost = await ev(`const sort = v => [...v].sort((a, b) => a - b), med = v => +sort(v)[v.length >> 1].toFixed(2), out = {};
    const states = { off: () => g.setDamageMarks(false), flat: () => { g.setDamageMarks(true); g.setMarkRelief(false); }, deep: () => { g.setDamageMarks(true); g.setMarkRelief(true); } };
    const compare = async (n = 60) => {
      const t = { off: [], flat: [], deep: [] }, keys = Object.keys(t);
      for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { const s = keys[(k + i) % 3]; states[s](); await g.timeDraws(1); t[s].push(await g.timeDraws(3)); }
      const diff = (a, b) => { const d = sort(t[a].map((v, i) => v - t[b][i])); return { median: med(d), middleHalf: [+d[n >> 2].toFixed(2), +d[(3 * n) >> 2].toFixed(2)] }; };
      states.deep();
      return { holes: g.damageMarks().holes, offMs: med(t.off), deepOverFlat: diff('deep', 'flat'), deepOverOff: diff('deep', 'off') };
    };
    g.setPose(8, -6, Math.PI / 2, 0); g.step(30); g.setLoopRunning(false);
    for (let i = 0; i < 384; i++) { const a = i * 2.399963, r = 2.6 * Math.sqrt(i / 384); g.markShot([6, 1.6, -6], [14, 1.6 + Math.sin(a) * r * 3, -6 + Math.cos(a) * r * 3], i % 9 ? 'pellet' : 'slug'); }
    g.step(2); out.full = await compare();
    g.setPose(10.9, -6, Math.PI / 2, 0); g.clearDamageMarks();
    for (let i = 0; i < 384; i++) { const a = i * 2.399963, r = 1.1 * Math.sqrt(i / 384); g.markShot([10.9, 1.6, -6], [13, 1.6 + Math.sin(a) * r * 1.6, -6 + Math.cos(a) * r * 1.6], i % 4 ? 'pellet' : 'slug'); }
    g.step(2); out.closeStack = await compare(); g.setLoopRunning(true); return out;`);
  log('cost', JSON.stringify(metrics.cost)); await pair('cost-close');
});
if (ONLY.has('boot')) {   // the first frame's time, the first boot (cold) apart; one program draws both kinds of hole, so the switch does not matter
  metrics.boot = [];
  for (let i = 0; i < 4; i++) { await game.boot('level=arena&spawn=zombie&seed=123&frozen&god&markrelief=1'); metrics.boot.push(Math.round(await game.ev('window.__warmDone?.phases?.drawOnce'))); log('drawOnce', metrics.boot.at(-1)); }
}
writeFileSync(`${OUT}/metrics-${[...ONLY].join('-')}.json`, JSON.stringify(metrics, null, 1) + '\n');
await game.send('Page.navigate', { url: 'about:blank' });
game.close();
process.exit();
