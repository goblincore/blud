// docs/dev-notes/2026-11-30-dream-look-test/check-face.mjs
//
// GENERATED FACES ON THE BODY, IN THE GAME (2026-11-30): the test arena with one enemy, frozen, the camera put in
// front of its head. Takes a still of the character's own face, then of each generated face sheet (dream_face.py)
// swapped in with __sdfGame.setFaceImage, close and from a few metres. The pictures are read from the dev server,
// so they must sit under the repository (e.g. .lab-tmp/dream2/face).
// With MATCH_SKIN=1 each face is taken twice, as it is and with { matchSkin: true } (the character's skin moved to
// go with the face), and a third stand looks at the head from 55 degrees to the side, where the face sheet has
// faded out and the skin shows.
//
//   LAB_TMP=.lab-tmp LAB_VITE_PORT=5397 LAB_CDP_PORT=9397 scripts/native-spike/servers.sh \
//     node docs/dev-notes/2026-11-30-dream-look-test/check-face.mjs 5397 9397 <out dir> <character> <headY> <face.png> [...]
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, relative, resolve } from 'node:path';
import { connectGame, sleep } from '../../../scripts/lib/sdf-closeup-stage.mjs';

const VITE = Number(process.argv[2] ?? 5397), CDP = Number(process.argv[3] ?? 9397);
const OUT = process.argv[4], WHO = process.argv[5], HEAD_Y = Number(process.argv[6]);
const FACES = process.argv.slice(7);
mkdirSync(OUT, { recursive: true });
const { send, evaluate } = await connectGame({ vite: VITE, cdp: CDP, width: 800, height: 600 });
await send('Page.navigate', { url: `http://localhost:${VITE}/sdf-game.html?level=arena&spawn=${WHO}&vhs=off` });
for (let i = 0; ; i++) {
  await sleep(500);
  const phase = await evaluate('window.__warmGate?.phase ?? "pending"').catch(() => 'pending');
  if (phase === 'ready') break;
  if (i > 600) throw new Error('the game never reached the warm gate');
}
for (let i = 0; i < 240 && !(await evaluate('__sdfGame.zombies().length')); i++) await sleep(500);
await sleep(2500);
await evaluate('__sdfGame.setViewModelVisible?.(false); 1');   // the player's weapon would cover the mouth
// Freeze the enemy and stand on the line it was walking along, toward the player, at distance d from it.
const MATCH = process.env.MATCH_SKIN === '1';
const stand = (d, turn = 0) => evaluate(`(() => {
  __sdfGame.freeze(true);
  const z = __sdfGame.zombies()[0], p = __sdfGame.pose();
  window.__face = window.__face ?? (() => { const dx = p.pos[0] - z.pos[0], dz = p.pos[2] - z.pos[2], l = Math.hypot(dx, dz) || 1; return { x: dx / l, z: dz / l }; })();
  const c = Math.cos(${turn}), s = Math.sin(${turn}), fx = window.__face.x * c - window.__face.z * s, fz = window.__face.x * s + window.__face.z * c;
  const ex = z.pos[0] + fx * ${d}, ez = z.pos[2] + fz * ${d};
  const dx = z.pos[0] - ex, dz = z.pos[2] - ez;
  __sdfGame.setPose(ex, ez, Math.atan2(dx, -dz), Math.atan2(${HEAD_Y} - 1.62, Math.hypot(dx, dz)), 0);
  return { enemy: z.pos, eye: [ex, ez] };
})()`);
const shot = async (name) => {
  await sleep(1200);
  writeFileSync(`${OUT}/${name}.png`, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
};
const STANDS = MATCH ? [[0.8, 0, 'near'], [0.8, 55 * Math.PI / 180, 'side'], [2.6, 0, 'far']] : [[0.8, 0, 'near'], [2.6, 0, 'far']];
for (const [d, turn, tag] of STANDS) {
  console.log(tag, JSON.stringify(await stand(d, turn)));
  await evaluate(`__sdfGame.setFaceImage('${WHO}', null).then(() => 1)`);
  await shot(`${tag}-0-own`);
  for (const [i, f] of FACES.entries()) {
    const url = '/' + relative(process.cwd(), resolve(f));
    for (const match of MATCH ? [false, true] : [false]) {
      const r = await evaluate(`__sdfGame.setFaceImage('${WHO}', '${url}', { matchSkin: ${match} }).then((s) => 'ok ' + s.w + 'x' + s.h + (s.skin ? ' rim ' + s.skin.from.map(v => v.toFixed(2)) + ' -> ' + s.skin.to.map(v => v.toFixed(2)) : ''), (e) => 'FAILED: ' + e.message)`);
      if (tag === 'near') console.log(basename(f), r);
      await shot(`${tag}-${i + 1}-${basename(f, '.png')}${match ? '-skin' : ''}`);
    }
  }
}
process.exit(0);
