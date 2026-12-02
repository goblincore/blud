// docs/dev-notes/2026-11-28-flesh-reference-still/capture-look.mjs
//
// THE SHADER-SETTINGS LOOK AND THE PLAIN FLESH SHADER AGAINST THE NETWORK, IN NUMBERS. One boot with ?fleshnet and
// ?fleshshader, the staged wounded zombie, and for each eye the march's own linear frame five ways: the old shading
// (mode 46), the old shading wearing a flesh look (flesh-look.ts, __sdfGame.setFleshLook), the plain flesh shader
// (mode 50, flesh-shader.wgsl.ts) without and with that look, and the network (mode 0). With them, the masks that say
// which pixel is skin, lip, fat or muscle (modes 40 to 43). fit_look.py reads these.
// Writes <out>/s<seed>-c<camera>/{f0,f1,f2,f3,old,look,hand,handlook,net}.f32 + meta.json (the zombie's own material
// is in it).
//
//   LAB_TMP=.lab-tmp LAB_VITE_PORT=5397 LAB_CDP_PORT=9397 scripts/native-spike/servers.sh \
//     node docs/dev-notes/2026-11-28-flesh-reference-still/capture-look.mjs 5397 9397 .lab-tmp/neural/look
//   LOOK (default 'pale'), LOOK_SEEDS (default '79:30:0.32').
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyShipDefaults, bootCloseupPage, connectGame, failHard, sleep } from '../../../scripts/lib/sdf-closeup-stage.mjs';
import { waitForLoader } from '../../../scripts/lib/wait-loader.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const VITE = Number(process.argv[2] ?? 5397);
const CDP = Number(process.argv[3] ?? 9397);
const OUT = process.argv[4] ?? '.lab-tmp/neural/look';
const LOOK = process.env.LOOK ?? 'pale';
const SEEDS = (process.env.LOOK_SEEDS ?? '79:30:0.32').split(',').map((s) => s.split(':').map(Number));
// [orbit round the body in degrees, distance in metres, pitch in radians]
const CAMS = [[0, 1.0, -0.2], [0, 1.9, -0.08]];
// [file, march debug mode, flesh look]
// LOOK_CORPSE=1 boots with ?fleshshader=corpse and takes the plain shader without the corpse skin (mode 55) as
// hand.f32 and with it (mode 50) as corpse.f32, and no flesh look.
const CORPSE = !!process.env.LOOK_CORPSE;
const FRAMES = [['f0', 40, null], ['f1', 41, null], ['f2', 42, null], ['f3', 43, null], ['old', 46, null], ['net', 0, null],
  ...(CORPSE ? [['hand', 55, null], ['corpse', 50, null]] : [['hand', 50, null], ['look', 46, LOOK], ['handlook', 50, LOOK]])];

const { send, evaluate } = await connectGame({ vite: VITE, cdp: CDP, width: 1280, height: 800 });
for (const [seed, shots, spread] of SEEDS) {
  await bootCloseupPage({ send, evaluate, url: `http://localhost:${VITE}/sdf-game.html?frozen=1&vhs=off&upscale=0&fleshnet=1&fleshshader=${CORPSE ? 'corpse' : '1'}` });
  await waitForLoader(evaluate, { fail: failHard });
  let crowd = 'pending';
  for (let i = 0; i < 1200 && crowd !== 'ready' && crowd !== 'failed'; i++) {
    crowd = await evaluate('__sdfGame.warmBackground().crowd');
    if (crowd !== 'ready') await sleep(1000);
  }
  if (crowd !== 'ready') failHard(`the crowd program is ${crowd}`);
  await applyShipDefaults(evaluate);
  await evaluate(`(() => { __sdfGame.setFieldStyle('off'); __sdfGame.setLightClockFrozen(true); __sdfGame.setLightTime(0); __sdfGame.setDemoHold(true); __sdfGame.setProbeBlend(1); __sdfGame.setProbeFall(1); window.__stillShots = ${shots}; window.__stillSeed = ${seed}; window.__stillSpread = ${spread}; return 1; })()`);
  await evaluate(readFileSync(join(HERE, 'prelude-close.js'), 'utf8'));
  const still = await evaluate('window.__still');
  for (let c = 0; c < CAMS.length; c++) {
    const [deg, dist, pitch] = CAMS[c];
    const th = deg * Math.PI / 180;
    const dir = join(OUT, `s${seed}-c${c}`);
    mkdirSync(dir, { recursive: true });
    await evaluate(`(async () => { __sdfGame.placePlayer({ x: ${still.body[0] + dist * Math.sin(th)}, z: ${still.body[2] + dist * Math.cos(th)}, yaw: ${-th}, pitch: ${pitch} }); __sdfGame.setMarchDebugMode(0); __sdfGame.step(6); await __sdfGame.resolveGpu(); return 1; })()`, 300_000);
    let size = null, base = null, applied = null, values = null;
    for (const [name, mode, look] of FRAMES) {
      const r = await evaluate(`(async () => { const l = __sdfGame.setFleshLook(${JSON.stringify(look)}); __sdfGame.setMarchDebugMode(${mode}); __sdfGame.step(2); await __sdfGame.resolveGpu(); const t = await __sdfGameDebug.readMarchTarget(); return { ...t, l }; })()`, 300_000);
      writeFileSync(join(dir, `${name}.f32`), Buffer.from(r.rgba32f, 'base64'));
      size = { w: r.w, h: r.h };
      base = r.l.base;
      if (look) { applied = r.l.look; values = r.l.values; }
    }
    if (!CORPSE && applied !== LOOK) failHard(`the game does not know the look '${LOOK}'`);
    writeFileSync(join(dir, 'meta.json'), JSON.stringify({ seed, shots, spread, orbit: deg, dist, pitch, size, look: LOOK, values, base, still }));
  }
  console.log(`seed ${seed}: ${still.landed}/${shots} wounds, ${CAMS.length} eyes`);
}
console.log('wrote', OUT);
process.exit(0);
