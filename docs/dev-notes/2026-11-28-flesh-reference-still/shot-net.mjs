// docs/dev-notes/2026-11-28-flesh-reference-still/shot-net.mjs
//
// THE FLESH NET IN THE GAME, A/B. One boot with ?fleshnet, the staged wounded zombie of prelude-close.js, and for each
// eye the frame the game presents twice: with the old shading (march debug mode 46) and with the network (mode 0).
// Everything else is the ship path (upscaler, post chain), so the pair differs by the flesh shading alone.
// Writes <out>/s<seed>-c<camera>-{old,net}.png.
//
//   LAB_TMP=.lab-tmp LAB_VITE_PORT=5397 LAB_CDP_PORT=9397 scripts/native-spike/servers.sh \
//     node docs/dev-notes/2026-11-28-flesh-reference-still/shot-net.mjs 5397 9397 .lab-tmp/neural/fleshnet/shots
//   SHOT_QUERY (default 'frozen=1&vhs=off&fleshnet=1'), SHOT_SEEDS (seed:shots:spread[:yLo:ySpan], default
//   '79:30:0.32,977:26:0.36'; yLo:ySpan is the height band of the shots, 1.45:0.3 for the head), SHOT_CAMS
//   (orbit:distance:pitch, e.g. '0:0.6:0.05' for the face), SHOT_KIND (the character, default 'zombie'),
//   SHOT_LOOK (a flesh look, e.g. 'pale': a third shot, the old shading wearing it), SHOT_HAND=1 (boots with
//   ?fleshshader too and adds the plain flesh shader, mode 50: -hand.png, and -handlook.png wearing SHOT_LOOK).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyShipDefaults, bootCloseupPage, connectGame, failHard, sleep } from '../../../scripts/lib/sdf-closeup-stage.mjs';
import { waitForLoader } from '../../../scripts/lib/wait-loader.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const VITE = Number(process.argv[2] ?? 5397);
const CDP = Number(process.argv[3] ?? 9397);
const OUT = process.argv[4] ?? '.lab-tmp/neural/fleshnet/shots';
// SHOT_CORPSE=1 boots with ?fleshshader=corpse too: -hand.png is then the plain shader without the corpse skin
// (mode 55) and -corpse.png the plain shader with it (mode 50).
const CORPSE = !!process.env.SHOT_CORPSE;
const HAND = !!process.env.SHOT_HAND || CORPSE;
const QUERY = (process.env.SHOT_QUERY ?? 'frozen=1&vhs=off&fleshnet=1') + (CORPSE ? '&fleshshader=corpse' : HAND ? '&fleshshader=1' : '');
const SEEDS = (process.env.SHOT_SEEDS ?? '79:30:0.32,977:26:0.36').split(',').map((s) => s.split(':').map(Number));
// [orbit round the body in degrees, distance in metres, pitch in radians]
// A flesh look (flesh-look.ts) to shoot between the two: the old shading wearing it, as s<seed>-c<camera>-look.png.
const LOOK = process.env.SHOT_LOOK ?? null;
const CAMS = process.env.SHOT_CAMS ? process.env.SHOT_CAMS.split(',').map((s) => s.split(':').map(Number)) : [[0, 1.0, -0.2], [0, 0.7, -0.38], [-30, 1.0, -0.2], [0, 1.9, -0.08]];
mkdirSync(OUT, { recursive: true });

const { send, evaluate } = await connectGame({ vite: VITE, cdp: CDP, width: 1280, height: 800 });
for (const [seed, shots, spread, yLo, ySpan] of SEEDS) {
  await bootCloseupPage({ send, evaluate, url: `http://localhost:${VITE}/sdf-game.html?${QUERY}` });
  await waitForLoader(evaluate, { fail: failHard });
  let crowd = 'pending';
  for (let i = 0; i < 1200 && crowd !== 'ready' && crowd !== 'failed'; i++) {
    crowd = await evaluate('__sdfGame.warmBackground().crowd');
    if (crowd !== 'ready') await sleep(1000);
  }
  if (crowd !== 'ready') failHard(`the crowd program is ${crowd}`);
  await applyShipDefaults(evaluate);
  await evaluate(`(() => { __sdfGame.setFieldStyle('off'); __sdfGame.setLightClockFrozen(true); __sdfGame.setLightTime(0); __sdfGame.setDemoHold(true); __sdfGame.setProbeBlend(1); __sdfGame.setProbeFall(1); window.__stillKind = ${JSON.stringify(process.env.SHOT_KIND ?? 'zombie')}; window.__stillShots = ${shots}; window.__stillSeed = ${seed}; window.__stillSpread = ${spread}; window.__stillY = ${yLo === undefined ? 'undefined' : `[${yLo}, ${ySpan}]`}; return 1; })()`);
  await evaluate(readFileSync(join(HERE, 'prelude-close.js'), 'utf8'));
  const still = await evaluate('window.__still');
  for (let c = 0; c < CAMS.length; c++) {
    const [deg, dist, pitch] = CAMS[c];
    const th = deg * Math.PI / 180;
    await evaluate(`(async () => { __sdfGame.placePlayer({ x: ${still.body[0] + dist * Math.sin(th)}, z: ${still.body[2] + dist * Math.cos(th)}, yaw: ${-th}, pitch: ${pitch} }); __sdfGame.step(6); await __sdfGame.resolveGpu(); return 1; })()`, 300_000);
    for (const [name, mode, look] of [['old', 46, null], ...(HAND ? [['hand', CORPSE ? 55 : 50, null]] : []), ...(CORPSE ? [['corpse', 50, null]] : []), ['net', 0, null],
      ...(LOOK ? [['look', 46, LOOK]] : []), ...(HAND && LOOK ? [['handlook', 50, LOOK]] : [])]) {
      await evaluate(`(async () => { __sdfGame.setFleshLook(${JSON.stringify(look)}); __sdfGame.setMarchDebugMode(${mode}); __sdfGame.step(8); await __sdfGame.resolveGpu(); return 1; })()`, 300_000);
      writeFileSync(join(OUT, `s${seed}-c${c}-${name}.png`), Buffer.from(await evaluate('__sdfGame.presentedShot()'), 'base64'));
    }
  }
  console.log(`seed ${seed}: ${still.landed}/${shots} wounds, ${CAMS.length} eyes`);
}
console.log('wrote', OUT);
process.exit(0);
