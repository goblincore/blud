// docs/dev-notes/2026-12-01-generated-skins/check-skin.mjs
//
// GENERATED SKINS ON THE BODY, IN THE GAME (2026-12-01): check-face.mjs's arena stills (one enemy, frozen, the camera
// put on the line it was walking along), for the generated face sheets of any kind of sheet (skin_face.py's
// multiply and luma sheets are worn with a `mean`) and for generated BODY normal atlases (skin_body.py, worn with
// __sdfGame.setBodyNormalImage). Each stand takes the character as it is first, then each picture swapped in.
//
//   LAB_TMP=.lab-tmp LAB_VITE_PORT=5398 LAB_CDP_PORT=9398 scripts/native-spike/servers.sh \
//     node docs/dev-notes/2026-12-01-generated-skins/check-skin.mjs 5398 9398 <out dir> <character> <headY> \
//     [--faces a.png,b.png] [--mean 0.5] [--match] [--side] [--bodies x.png,y.png] [--wear face.png] [--query bodycolour] [--source variant.blob]
//
// Faces: stands near (0.8 m), side (55 degrees round, with --match only) and far (2.6 m), aimed at the head; with
// --match each face is taken as it is and with { matchSkin: true }. Bodies: front (1.8 m), side (90 degrees),
// back and far (4 m), aimed at the chest. The pictures are read from the dev server, so they must sit under the
// repository (.lab-tmp/...).
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, relative, resolve } from 'node:path';
import { connectGame, sleep } from '../../../scripts/lib/sdf-closeup-stage.mjs';

const [vite, cdp, OUT, WHO, headY, ...rest] = process.argv.slice(2);
const VITE = Number(vite), CDP = Number(cdp), HEAD_Y = Number(headY);
const opt = (name) => { const i = rest.indexOf(name); return i < 0 ? null : rest[i + 1]; };
const FACES = (opt('--faces') ?? '').split(',').filter(Boolean), BODIES = (opt('--bodies') ?? '').split(',').filter(Boolean);
const MEAN = opt('--mean'), MATCH = rest.includes('--match'), QUERY = opt('--query') ?? '';
const url = (f) => '/' + relative(process.cwd(), resolve(f));
mkdirSync(OUT, { recursive: true });
const { send, evaluate } = await connectGame({ vite: VITE, cdp: CDP, width: 800, height: 600 });
await send('Page.navigate', { url: `http://localhost:${VITE}/sdf-game.html?level=arena&spawn=${WHO}&vhs=off${QUERY ? '&' + QUERY : ''}` });
for (let i = 0; ; i++) {
  await sleep(500);
  const phase = await evaluate('window.__warmGate?.phase ?? "pending"').catch(() => 'pending');
  if (phase === 'ready') break;
  if (i > 600) throw new Error('the game never reached the warm gate');
}
for (let i = 0; i < 240 && !(await evaluate('__sdfGame.zombies().length')); i++) await sleep(500);
await sleep(2500);
// --source variant.blob: that .blob in place of the character's own (skin-shape.ts's shape suggestion), the enemy
// respawned to build it.
const SOURCE = opt('--source');
if (SOURCE) {
  console.log('source', await evaluate(`fetch('${url(SOURCE)}').then(r => r.text()).then(t => { const n = __sdfGame.setCharacterSource('${WHO}', t); __sdfGame.arena(0); return n + ' chars'; })`));
  for (let i = 0; i < 240 && !(await evaluate('__sdfGame.zombies().length')); i++) await sleep(500);
  await sleep(3000);
}
await evaluate('__sdfGame.setViewModelVisible?.(false); 1');   // the player's weapon would cover the body
const stand = (d, turn, aimY) => evaluate(`(() => {
  __sdfGame.freeze(true);
  const z = __sdfGame.zombies()[0], p = __sdfGame.pose();
  window.__face = window.__face ?? (() => { const dx = p.pos[0] - z.pos[0], dz = p.pos[2] - z.pos[2], l = Math.hypot(dx, dz) || 1; return { x: dx / l, z: dz / l }; })();
  const c = Math.cos(${turn}), s = Math.sin(${turn}), fx = window.__face.x * c - window.__face.z * s, fz = window.__face.x * s + window.__face.z * c;
  const ex = z.pos[0] + fx * ${d}, ez = z.pos[2] + fz * ${d};
  const dx = z.pos[0] - ex, dz = z.pos[2] - ez;
  __sdfGame.setPose(ex, ez, Math.atan2(dx, -dz), Math.atan2(${aimY} - 1.62, Math.hypot(dx, dz)), 0);
  return { enemy: z.pos.map(v => +v.toFixed(2)), eye: [+ex.toFixed(2), +ez.toFixed(2)] };
})()`);
const shot = async (name) => {
  await sleep(1200);
  writeFileSync(`${OUT}/${name}.png`, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
};
const deg = Math.PI / 180;
if (FACES.length) {
  const STANDS = MATCH || rest.includes('--side') ? [[0.8, 0, 'near'], [0.8, 55 * deg, 'side'], [2.6, 0, 'far']] : [[0.8, 0, 'near'], [2.6, 0, 'far']];
  for (const [d, turn, tag] of STANDS) {
    console.log(tag, JSON.stringify(await stand(d, turn, HEAD_Y)));
    await evaluate(`__sdfGame.setFaceImage('${WHO}', null).then(() => 1)`);
    await shot(`face-${tag}-0-own`);
    for (const [i, f] of FACES.entries()) {
      for (const match of MATCH ? [false, true] : [false]) {
        const o = JSON.stringify({ matchSkin: match, ...(MEAN ? { mean: Number(MEAN) } : {}) });
        const r = await evaluate(`__sdfGame.setFaceImage('${WHO}', '${url(f)}', ${o}).then((s) => 'ok ' + s.w + 'x' + s.h + (s.skin ? ' rim ' + s.skin.from.map(v => v.toFixed(2)) + ' -> ' + s.skin.to.map(v => v.toFixed(2)) : ''), (e) => 'FAILED: ' + e.message)`);
        if (tag === 'near') console.log(basename(f), match ? 'matched' : '', r);
        await shot(`face-${tag}-${i + 1}-${basename(f, '.png')}${match ? '-skin' : ''}`);
      }
    }
  }
  await evaluate(`__sdfGame.setFaceImage('${WHO}', null).then(() => 1)`);
}
if (BODIES.length) {
  // --wear face.png: the bodies are taken wearing this face too, its skin matched (a whole generated skin).
  const WEAR = opt('--wear');
  if (WEAR) console.log('wear', await evaluate(`__sdfGame.setFaceImage('${WHO}', '${url(WEAR)}', ${JSON.stringify({ matchSkin: true, ...(MEAN ? { mean: Number(MEAN) } : {}) })}).then(() => 'ok', (e) => 'FAILED: ' + e.message)`));
  for (const [d, turn, tag] of [[1.8, 0, 'front'], [1.8, 90 * deg, 'side'], [1.8, 180 * deg, 'back'], [4.0, 0, 'far']]) {
    console.log(tag, JSON.stringify(await stand(d, turn, 1.15)));
    await evaluate(`__sdfGame.setBodyNormalImage('${WHO}', null).then(() => 1)`);
    if (WEAR) await evaluate(`__sdfGame.setFaceImage('${WHO}', null).then(() => 1)`);
    await shot(`body-${tag}-0-own`);
    if (WEAR) await evaluate(`__sdfGame.setFaceImage('${WHO}', '${url(WEAR)}', ${JSON.stringify({ matchSkin: true, ...(MEAN ? { mean: Number(MEAN) } : {}) })}).then(() => 1)`);
    for (const [i, f] of BODIES.entries()) {
      const r = await evaluate(`__sdfGame.setBodyNormalImage('${WHO}', '${url(f)}').then((s) => 'ok ' + s.w + 'x' + s.h, (e) => 'FAILED: ' + e.message)`);
      if (tag === 'front') console.log(basename(f), r);
      await shot(`body-${tag}-${i + 1}-${basename(f, '.png')}`);
    }
  }
}
process.exit(0);
