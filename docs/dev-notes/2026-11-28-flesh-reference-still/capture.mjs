// docs/dev-notes/2026-11-28-flesh-reference-still/capture.mjs
//
// THE GAME'S HALF OF THE FLESH REFERENCE STILL. Stages prelude-close.js on a frozen page at a native 800x600 march
// (?upscale=0) with the after-hit stops compiled in (?afterhit), then reads the march target once a stop: each stop
// returns what its stage worked out (march/after-hit-flag.ts), so the page hands out its own buffers with no change
// to the shader:
//
//   beauty   mode 0    lit rgb, alpha as the march writes it
//   base     mode 30   baseColor, alpha = t (ray length to the hit)
//   anchor   mode 37   the rest-space anchor
//   normal   mode 31   the final world-space shading normal
//   masks    mode 32   normal + (wm, wmRim + wmCav, cm): subtract `normal`
//
// plus the camera (matrixWorld, projection) and the presented canvas as a PNG. Raw float32 RGBA, row 0 first.
//
//   LAB_TMP=.lab-tmp LAB_VITE_PORT=5397 LAB_CDP_PORT=9397 scripts/native-spike/servers.sh \
//     node docs/dev-notes/2026-11-28-flesh-reference-still/capture.mjs 5397 9397 .lab-tmp/neural/still
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyShipDefaults, bootCloseupPage, connectGame, failHard, sleep } from '../../../scripts/lib/sdf-closeup-stage.mjs';
import { waitForLoader } from '../../../scripts/lib/wait-loader.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const VITE = Number(process.argv[2] ?? 5397);
const CDP = Number(process.argv[3] ?? 9397);
const OUT = process.argv[4] ?? '.lab-tmp/neural/still';
const QUERY = process.env.STILL_QUERY ?? 'frozen=1&vhs=off&upscale=0&afterhit=1';
const SHOTS = Number(process.env.STILL_SHOTS ?? 26);
mkdirSync(OUT, { recursive: true });

const { send, evaluate } = await connectGame({ vite: VITE, cdp: CDP, width: 1280, height: 800 });
await bootCloseupPage({ send, evaluate, url: `http://localhost:${VITE}/sdf-game.html?${QUERY}` });
await waitForLoader(evaluate, { fail: failHard });
let crowd = 'pending';
for (let i = 0; i < 1200 && crowd !== 'ready' && crowd !== 'failed'; i++) {
  crowd = await evaluate('__sdfGame.warmBackground().crowd');
  if (crowd !== 'ready') await sleep(1000);
}
if (crowd !== 'ready') failHard(`the crowd program is ${crowd}`);
console.log('ship', JSON.stringify(await applyShipDefaults(evaluate)));
await evaluate(`(() => { __sdfGame.setFieldStyle('off'); __sdfGame.setLightClockFrozen(true); __sdfGame.setLightTime(0); __sdfGame.setDemoHold(true); __sdfGame.setProbeBlend(1); __sdfGame.setProbeFall(1); __sdfGame.setVhs && __sdfGame.setVhs(null); window.__stillShots = ${SHOTS}; return 1; })()`);
await evaluate(readFileSync(join(HERE, 'prelude-close.js'), 'utf8'));
await evaluate('(async () => { __sdfGame.step(12); await __sdfGame.resolveGpu(); return 1; })()', 600_000);
console.log('staged', await evaluate('JSON.stringify({ still: window.__still, upscale: __sdfGame.upscaleInfo().on, canvas: [document.querySelector("canvas").width, document.querySelector("canvas").height] })'));

const read = async (name, mode) => {
  const r = await evaluate(`(async () => { __sdfGame.setMarchDebugMode(${mode}); __sdfGame.step(2); await __sdfGame.resolveGpu(); return __sdfGameDebug.readMarchTarget(); })()`, 300_000);
  const buf = Buffer.from(r.rgba32f, 'base64');
  writeFileSync(join(OUT, `${name}.f32`), buf);
  const f = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
  let hit = 0, amin = Infinity, amax = -Infinity;
  for (let i = 3; i < f.length; i += 4) { const a = f[i]; if (a !== 0 && Number.isFinite(a)) { amin = Math.min(amin, a); amax = Math.max(amax, a); } if (f[i - 3] !== 0 || f[i - 2] !== 0 || f[i - 1] !== 0) hit++; }
  console.log(`${name} (mode ${mode}): ${r.w}x${r.h}, ${hit} texels with colour, alpha ${amin.toFixed(4)}..${amax.toFixed(4)}`);
  return { w: r.w, h: r.h };
};
const sizes = {};
for (const [name, mode] of [['base', 30], ['anchor', 37], ['normal', 31], ['masks', 32], ['beauty', 0]]) sizes[name] = await read(name, mode);
await evaluate('(async () => { __sdfGame.setMarchDebugMode(0); __sdfGame.step(4); await __sdfGame.resolveGpu(); return 1; })()');
const cam = JSON.parse(await evaluate('(() => { const s = __sdfGameDebug.normalCaptureState(); return JSON.stringify({ camera: s.camera, projection: s.projection }); })()'));
writeFileSync(join(OUT, 'meta.json'), JSON.stringify({ query: QUERY, shots: SHOTS, sizes, ...cam, still: await evaluate('window.__still') }, null, 1));
writeFileSync(join(OUT, 'game-presented.png'), Buffer.from(await evaluate('__sdfGame.presentedShot()'), 'base64'));
console.log('wrote', OUT);
process.exit(0);
