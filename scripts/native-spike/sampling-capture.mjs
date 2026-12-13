// Frozen paired captures of the unchanged crowd output plus pre-walk sampling evidence.
// Run under the GPU lock with servers.sh. Pass a scratch directory. CONTROL=1 captures hashes only.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { applyShipDefaults, bootCloseupPage, connectGame, failHard, sleep } from '../lib/sdf-closeup-stage.mjs';
import { waitForLoader } from '../lib/wait-loader.mjs';

const out = process.argv[2];
if (!out) failHard('usage: node scripts/native-spike/sampling-capture.mjs <scratch-directory>');
mkdirSync(out, { recursive: true });
const vite = Number(process.env.LAB_VITE_PORT), cdp = Number(process.env.LAB_CDP_PORT);
const control = process.env.CONTROL === '1';
const mob = readFileSync('docs/dev-notes/2026-11-11-wound-volume/prelude-mob-heavy.js', 'utf8');
const [setup, damage] = mob.split('__sdfGame.step(4);');
if (!damage) failHard('mob prelude changed');
const solo = `(() => {
  const b = __sdfGame.rooms.find(r => r.id === 1).bounds;
  const cx = (b.minX + b.maxX) / 2, pz = b.minZ + 0.6;
  __sdfGame.teleport(1);
  __sdfGame.placePlayer({ x: cx, z: pz, yaw: Math.PI, pitch: -0.35 });
  __sdfGame.freeze(true);
  const ids = new Set(__sdfGame.zombies().map(z => z.id));
  const region = { minX: cx-0.3, maxX: cx+0.3, minZ: pz+1.0, maxZ: pz+1.6 };
  __sdfGame.spawnCrowd('zombie', 1, { region });
  const z = __sdfGame.zombies().find(z => !ids.has(z.id));
  __sdfGame.setHullExitBound(true);
  window.__nearId = z.id;
})();`;

for (const scene of ['crowd', 'solo']) {
  const { send, evaluate } = await connectGame({ vite, cdp });
  const url = `http://localhost:${vite}/sdf-game.html?frozen=1&seed=12345${control ? '' : '&samplingprobe=1'}`;
  console.log('Staging', scene, url);
  await bootCloseupPage({ send, evaluate, url });
  await waitForLoader(evaluate, { fail: failHard });
  for (let i = 0; i < 240; i++) {
    const status = await evaluate('__sdfGame.warmBackground().crowd');
    if (status === 'ready') break;
    if (status === 'failed' || i === 239) failHard('crowd warmup ' + status);
    await sleep(1000);
  }
  await evaluate('__sdfGame.setLoopRunning(false)');
  await applyShipDefaults(evaluate);
  const meta = {};
  await evaluate(`__sdfGame.setFieldStyle('off'); __sdfGame.setDemoHold(true);
    __sdfGame.setLightClockFrozen(true); __sdfGame.setLightTime(0);
    __sdfGame.setProbeBlend(1); __sdfGame.setProbeFall(1);
    ${scene === 'crowd' ? setup : solo}
    __sdfGame.step(4); 1`);
  for (const state of ['clean', 'heavy']) {
    const name = scene + '-' + state;
    if (state === 'heavy') {
      await evaluate(scene === 'crowd' ? damage : damage.replace('.slice(0, 6)', '.filter(z => z.id === window.__nearId)'), 300000);
      meta.wounds = await evaluate('window.__mobWounds');
      if (!meta.wounds?.listed.length || Math.min(...meta.wounds.listed) < 40) failHard('too few wounds');
    }
    await evaluate(`(async () => {
      (await import('/src/lab/sdf-zombie/webgpu/sim-clock.ts')).resetSimClock();
      __sdfGame.step(12); await __sdfGame.resolveGpu();
      await __sdfGameDebug.readMarchTarget();
      return 1;
    })()`, 300000);
    const target = await evaluate('__sdfGameDebug.readMarchTarget()');
    const bytes = Buffer.from(target.rgba32f, 'base64');
    if (target.w !== 400 || target.h !== 300 || bytes.length !== 1920000 || !bytes.some(x => x)) failHard('invalid target');
    meta.sha256 = createHash('sha256').update(bytes).digest('hex');
    if (!control) {
      Object.assign(meta, await evaluate(`(async () => {
        const m = await import('/src/lab/sdf-zombie/webgpu/march-compute.ts');
        const { width, height, rect, ...arrays } = await m.readSamplingProbe('zombie@1');
        window.arrays = arrays;
        return { width, height, rect };
      })()`));
      for (const field of ['evidence', 'pixels']) {
        const data = await evaluate(`new Uint8Array(window.arrays.${field}.buffer).toBase64()`);
        const buf = Buffer.from(data, 'base64');
        if (buf.length !== bytes.length || !buf.some(x => x)) failHard('invalid ' + field);
        writeFileSync(join(out, name + '-' + field + '.bin'), buf);
      }
    }
    // Read the existing debug modes separately, only AFTER freezing the reference and the mask.
    // Even frame steps keep the same jitter phase. The report checks the per-pixel alignment.
    if (!control) {
      for (const mode of [13, 23]) {
        const data = await evaluate(`(async () => {
          __sdfGame.setMarchDebugMode(${mode});
          __sdfGame.step(${mode === 13 ? 2 : 6});
          await __sdfGame.resolveGpu();
          const m = await import('/src/lab/sdf-zombie/webgpu/march-compute.ts');
          const { pixels } = await m.readSamplingProbe('zombie@1');
          return new Uint8Array(pixels.buffer).toBase64();
        })()`);
        writeFileSync(join(out, name + '-mode' + mode + '.bin'), Buffer.from(data, 'base64'));
      }
      await evaluate('__sdfGame.setMarchDebugMode(0)');
    }
    console.log(name, meta);
    writeFileSync(join(out, name + (control ? '-control' : '') + '.json'), JSON.stringify(meta));
  }
}
process.exit(0);
