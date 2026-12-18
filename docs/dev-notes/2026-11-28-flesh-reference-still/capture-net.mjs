// docs/dev-notes/2026-11-28-flesh-reference-still/capture-net.mjs
//
// THE FLESH NET'S TRAINING SET, GAME HALF. As capture-set.mjs, but the game runs with ?fleshnet and each frame holds
// the network's own inputs as the shader works them out (flesh-net-flag.ts, modes 40 to 45), so the teacher and the
// trainer start from exactly the numbers the network is given in the game. A frame is
// <out>/w<set>/c<camera>/{f0,f1,f2,f3,nb,nc,old,beauty}.f32 + meta.json: f0 = (wm, wmRim, wmCav),
// f1 = (cm, depth, blood thickness), f2 = (stain, grain, lobules), f3 = (mottle, fine, flesh gate), nb / nc = the
// base and coat normals (world), old = the frame with the old shading, beauty = the frame as the game shows it.
// Alpha is depth in every one.
//
//   LAB_TMP=.lab-tmp LAB_VITE_PORT=5397 LAB_CDP_PORT=9397 scripts/native-spike/servers.sh \
//     node docs/dev-notes/2026-11-28-flesh-reference-still/capture-net.mjs 5397 9397 .lab-tmp/neural/netset
//   SET_ONLY=0 (one wound set), SET_CAMS=3 (the first cameras only): a short run to check the framing.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyShipDefaults, bootCloseupPage, connectGame, failHard, sleep } from '../../../scripts/lib/sdf-closeup-stage.mjs';
import { waitForLoader } from '../../../scripts/lib/wait-loader.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const VITE = Number(process.argv[2] ?? 5397);
const CDP = Number(process.argv[3] ?? 9397);
const OUT = process.argv[4] ?? '.lab-tmp/neural/netset';
// DISTILL=1 uses the game's T16 input grid, the current teacher and a small fixed split.
const distill = process.env.DISTILL === '1';
const QUERY = distill ? 'frozen=1&seed=12345&fleshnet=1' : 'frozen=1&vhs=off&upscale=0&fleshnet=1';
// [seed, shots, spread across the chest in metres]
const WOUNDS = [[977, 26, 0.36], [11, 10, 0.34], [23, 18, 0.4], [37, 34, 0.38], [41, 6, 0.3], [53, 22, 0.26], [67, 14, 0.42], [79, 30, 0.32]];
// [orbit round the body in degrees, distance in metres, pitch in radians]
const CAMS = [[0, 1.0, -0.2], [-30, 1.0, -0.2], [30, 1.05, -0.22], [-15, 0.8, -0.3], [15, 0.8, -0.28], [0, 0.7, -0.38],
  [-45, 1.2, -0.15], [45, 1.15, -0.18], [0, 1.45, -0.1], [-8, 0.9, -0.05], [22, 1.3, -0.25], [-22, 0.72, -0.42]];
// NET_PARITY=1 adds the network's own answers and the light it was run for (modes 47 to 49), for check_net.py.
const MODES = [['f0', 40], ['f1', 41], ['f2', 42], ['f3', 43], ['nb', 44], ['nc', 45], ['old', 46], ['beauty', 0],
  ...(distill || process.env.NET_PARITY ? [['key', 47], ['ambnet', 48], ['ldir', 49]] : [])];
const only = process.env.SET_ONLY === undefined ? null : Number(process.env.SET_ONLY);
const nCams = distill ? 8 : Number(process.env.SET_CAMS ?? CAMS.length);

const { send, evaluate } = await connectGame({ vite: VITE, cdp: CDP, width: 1280, height: 800 });
for (let w = 0; w < WOUNDS.length; w++) {
  if (distill && ![0, 1, 3, 7].includes(w)) continue;
  if (only !== null && w !== only) continue;
  const [seed, shots, spread] = WOUNDS[w];
  await bootCloseupPage({ send, evaluate, url: `http://localhost:${VITE}/sdf-game.html?${QUERY}` });
  await waitForLoader(evaluate, { fail: failHard });
  if (distill) await evaluate('__sdfGame.setLoopRunning(false)');
  let crowd = 'pending';
  for (let i = 0; i < 1200 && crowd !== 'ready' && crowd !== 'failed'; i++) {
    crowd = await evaluate('__sdfGame.warmBackground().crowd');
    if (crowd !== 'ready') await sleep(1000);
  }
  if (crowd !== 'ready') failHard(`the crowd program is ${crowd}`);
  await applyShipDefaults(evaluate);
  await evaluate(`(() => { __sdfGame.setFieldStyle('off'); __sdfGame.setLightClockFrozen(true); __sdfGame.setLightTime(0); __sdfGame.setDemoHold(true); __sdfGame.setProbeBlend(1); __sdfGame.setProbeFall(1); __sdfGame.setVhs && __sdfGame.setVhs(null); window.__stillShots = ${shots}; window.__stillSeed = ${seed}; window.__stillSpread = ${spread}; return 1; })()`);
  await evaluate(readFileSync(join(HERE, 'prelude-close.js'), 'utf8'));
  const still = await evaluate('window.__still');
  for (let c = 0; c < nCams; c++) {
    const [deg, dist, pitch] = CAMS[c];
    const th = deg * Math.PI / 180;
    const dir = join(OUT, `w${w}`, `c${c}`);
    mkdirSync(dir, { recursive: true });
    await evaluate(`(async () => { __sdfGame.placePlayer({ x: ${still.body[0] + dist * Math.sin(th)}, z: ${still.body[2] + dist * Math.cos(th)}, yaw: ${-th}, pitch: ${pitch} }); __sdfGame.setMarchDebugMode(0); __sdfGame.step(6); await __sdfGame.resolveGpu(); return 1; })()`, 300_000);
    const sizes = {};
    for (const [name, mode] of MODES) {
      const r = await evaluate(`(async () => { __sdfGame.setMarchDebugMode(${mode}); __sdfGame.step(2); await __sdfGame.resolveGpu(); return __sdfGameDebug.readMarchTarget(); })()`, 300_000);
      writeFileSync(join(dir, `${name}.f32`), Buffer.from(r.rgba32f, 'base64'));
      sizes[name] = { w: r.w, h: r.h };
    }
    const cam = JSON.parse(await evaluate('(() => { const s = __sdfGameDebug.normalCaptureState(); return JSON.stringify({ camera: s.camera, projection: s.projection }); })()'));
    writeFileSync(join(dir, 'meta.json'), JSON.stringify({ set: w, cam: c, seed, shots, spread, orbit: deg, dist, pitch, sizes, ...cam, still }));
  }
  console.log(`set ${w}: seed ${seed}, ${still.landed}/${shots} wounds, ${nCams} cameras`);
}
console.log('wrote', OUT);
process.exit(0);
