// scripts/damage-marks-capture.mjs - damage marks look check and cost (src/lab/sdf-zombie/damage-marks.ts).
//
// Fires real rounds and blasts and photographs what they leave: the arena (pellets, slug, raking shots, soot on the
// floor and in a corner), Night Train (wall, floor, ceiling), the tracked sector fixture (shot, barrel), and E1M1's
// doors (`doors`: local assets only, off unless asked). `cost` fills both rings and A/Bs the draw in one page.
// PNGs (gitignored under docs/dev-notes) and metrics.json go to GAME_OUT. One page at a time: a second live page
// halves the GPU. Run through scripts/damage-marks-capture.sh.
//
// Env: GAME_OUT, ONLY (arena,sector,cost by default; also train, which starts with no flashlight or gun, and doors).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { openGame } from './lib/cdp-game.mjs';

const OUT = process.env.GAME_OUT ?? 'docs/dev-notes/2027-01-01-damage-marks';
const ONLY = new Set((process.env.ONLY ?? 'arena,sector,cost').split(','));
mkdirSync(OUT, { recursive: true });
const file = `${OUT}/metrics.json`, metrics = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
const game = await openGame(process.env.LAB_VITE_PORT ?? '5391', process.env.LAB_CDP_PORT ?? '9391', { width: 1200, height: 800 });
const GPU = /webgpu|wgsl|pipeline|shader|validation|device (was )?lost|uncaptured/i;

/** Runs `body` in the page with `g` the game and `look(x, z, yaw, pitch, frames)`. */
const play = (body) => game.ev(`(async () => { const g = __sdfGame;
  const look = (x, z, yaw, pitch = 0, n = 12) => { g.setPose(x, z, yaw, pitch); g.step(n); };
  // The blast's light and smoke outlast its soot: wait them out with long steps.
  const settle = () => g.step(150, 1 / 30);
  ${body} })()`, 170000);
const shot = async (name) => { await game.ev('__sdfGame.step(1, 0)'); await game.sleep(150); writeFileSync(`${OUT}/${name}.png`, await game.shot()); };
async function section(name, query, run) {
  if (!ONLY.has(name)) return;
  const t0 = Date.now();
  await game.boot(`${query}&seed=123&frozen&god`);
  await play(`g.freeze(true); g.setAdaptive?.(false); g.setVhs?.(null); g.setSmear?.(0); g.setInfiniteAmmo?.(true); g.setViewModelVisible(false);
    g.selectSlot('shotgun'); g.step(90);`);
  const extra = await run();
  metrics[name] = { ...extra, marks: await game.ev('__sdfGame.damageMarks()'), seconds: Math.round((Date.now() - t0) / 1000) };
  const bad = game.events().filter(e => e.type === 'exception' || (/error|warning/.test(e.type) && GPU.test(e.text)));
  if (bad.length) { metrics[name].bad = bad.slice(0, 5); process.exitCode = 1; }
  console.log(name, JSON.stringify(metrics[name]));
  writeFileSync(file, JSON.stringify(metrics, null, 1) + '\n');
}
const E = 'Math.PI / 2';

await section('arena', 'level=arena&spawn=zombie', async () => {
  await play(`look(9.6, -7, ${E}); g.fireSlug(); g.step(60); look(9.6, -6.1, ${E}); g.fire(1); g.step(25); look(9.9, -6.55, ${E}, -0.02, 30);`);
  await shot('arena-shots');
  await play(`look(10.9, -3, 2.75); g.fire(1); g.step(25); look(10.2, -1.6, 1.9, 0, 30);`);
  await shot('arena-raking');
  await play(`g.detonate(11.2, 0.3, -10); settle(); look(8, -10, ${E}, -0.3, 20);`);
  await shot('arena-blast');
});
await section('train', 'level=night-train', async () => {
  // The player starts with neither: walk over the flashlight and the shotgun (positions from the level file).
  const level = JSON.parse(readFileSync('public/assets/levels/night-train.level.json', 'utf8'));
  for (const id of ['torch', 'sawn-off']) { const [x, , z] = level.pickups.find(p => p.id === id).pos; await play(`look(${x}, ${z}, 0, 0, 30);`); }
  await play(`g.selectSlot('shotgun'); g.step(90); look(-0.2, -26.6, ${E}, -0.3); g.fireSlug(); g.step(60); look(-0.2, -26, ${E}, -0.3); g.fire(1); g.step(25); look(-0.4, -26.3, ${E}, -0.3, 30);`);
  await shot('train-shots');
  await play(`g.detonate(-1.1, 0.3, -6); settle(); look(0.9, -6.1, -${E}, -0.35, 20);`);
  await shot('train-blast');
});
await section('sector', 'level=fixtures/sectors', async () => {
  const at = await play('return { pose: g.pose(), barrels: g.barrels() };');
  await play(`g.fireSlug(); g.step(60); g.fire(1); g.step(30);`);
  await shot('sector-shots');
  const b = at.barrels?.[0];
  if (b) {
    const [x, , z] = b.pos;
    await play(`g.damageBarrel(${JSON.stringify(b.id)}); settle(); look(${x}, ${z} + 2.2, 0, -0.5, 20);`);
    await shot('sector-barrel');
  }
  return at;
});
await section('cost', 'level=arena&spawn=zombie', async () => {
  // Every mark the rings hold, packed on the wall, floor and ceiling in front of the camera: the worst view there is.
  return play(`look(8, -6, ${E}, 0, 30);
    const sort = v => [...v].sort((a, b) => a - b), med = v => +sort(v)[v.length >> 1].toFixed(2);
    const compare = async () => {
      const on = [], off = [], diff = [];
      for (let i = 0; i < 24; i++) { // alternate the order, so drift from other work on the machine cancels
        const t = {}; for (const s of i % 2 ? [true, false] : [false, true]) { g.setDamageMarks(s); await g.timeDraws(1); t[s] = await g.timeDraws(5); }
        on.push(t[true]); off.push(t[false]); diff.push(t[true] - t[false]);
      }
      g.setDamageMarks(true);
      const { holes, soot } = g.damageMarks();
      return { holes, soot, onMs: med(on), offMs: med(off), pairedMs: med(diff), quartiles: [sort(diff)[6], sort(diff)[18]].map(v => +v.toFixed(2)), minMs: +(Math.min(...on) - Math.min(...off)).toFixed(2) };
    };
    await g.timeDraws(5);
    const empty = await compare();
    for (let i = 0; i < 600; i++) { const a = i * 2.399963, r = 2.6 * Math.sqrt((i % 300) / 300); g.markShot([6, 1.6, -6], [14, 1.6 + Math.sin(a) * r * 3, -6 + Math.cos(a) * r * 3], i % 9 ? 'pellet' : 'slug'); }
    const holes = await compare();
    g.markBlast([11.2, 0.3, -6]); g.step(6);
    const oneBlast = await compare();
    for (let i = 0; i < 30; i++) { g.markBlast([11.2 - (i % 3) * 0.9, 0.3, -9 + (i % 10) * 0.7]); g.step(4); }
    return { empty, holes, oneBlast, full: await compare() };`);
});
if (ONLY.has('cost')) await shot('cost-full');
await section('doors', 'level=doom-e1m1', async () => ({ doors: (await game.ev('__sdfGame.doors()')) }));
await game.send('Page.navigate', { url: 'about:blank' });
game.close();
process.exit();
