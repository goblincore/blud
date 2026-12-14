// Frozen paired captures of the unchanged crowd output plus pre-walk sampling evidence.
// Run under the GPU lock with servers.sh. Pass a scratch directory. CONTROL=1 captures hashes only.
import { WORK_MODES } from './wound-work.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { failHard } from '../lib/sdf-closeup-stage.mjs';
import { stage, damageScene, profileWounds } from './sampling-stage.mjs';

const out = process.argv[2];
if (!out) failHard('usage: node scripts/native-spike/sampling-capture.mjs <scratch-directory>');
mkdirSync(out, { recursive: true });
const control = process.env.CONTROL === '1';
const work = !control && process.env.WOUND_WORK === '1';
const passes = [13,23,...WORK_MODES,69];
const ticks = mode => mode === 23 ? 6 : 2;
const matrix = process.env.WOUND_MATRIX === '1';
const scenes = [['crowd',['clean','heavy',...(matrix ? ['motion'] : [])]], ['solo',['clean','heavy']]];
if (matrix) scenes.push(['crowd',['light'],1,1], ['crowd',['concentrated'],12,1], ['crowd',['spread'],2,6],
  ['crowd',['tight','tight-motion'],70,6,'woundgrid=0.5']);
for (const [scene,states,count,bodies,query] of scenes) {
  const probe = control ? '' : work ? 'samplingprobe=1&woundwork=1' : 'samplingprobe=1';
  const evaluate = await stage(scene, [probe,query].filter(Boolean).join('&'));
  const meta = {};
  for (const state of states) {
    const name = scene + '-' + state;
    const moving = state.endsWith('motion');
    if (moving) {
      await evaluate(`(() => {
        const g=__sdfGame;
        g.freeze(false);
        for (let i=0;i<10;i++) {
          for (const id of window.__woundIds) g.poseSwing(id,i/20,'R','hook');
          g.step(1,1/60);
        }
        g.freeze(true);
        return 1;
      })()`);
      meta.wounds = await evaluate('({...__mobWounds, listed:__woundIds.map(id=>__sdfGame.actorWounds(id).length)})');
    } else if (state !== 'clean') meta.wounds = await damageScene(evaluate,scene,count,bodies);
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
    if (matrix && control) writeFileSync(join(out,name+'-control.bin'),bytes);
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
      for (const mode of work ? passes : [13,23]) {
        const data = await evaluate(`(async () => {
          __sdfGame.setMarchDebugMode(${mode});
          __sdfGame.step(${ticks(mode)});
          await __sdfGame.resolveGpu();
          const m = await import('/src/lab/sdf-zombie/webgpu/march-compute.ts');
          const { pixels } = await m.readSamplingProbe('zombie@1');
          return new Uint8Array(pixels.buffer).toBase64();
        })()`);
        writeFileSync(join(out, name + '-mode' + mode + '.bin'), Buffer.from(data, 'base64'));
      }
      await evaluate('__sdfGame.setMarchDebugMode(0)');
    }
    if (control && matrix && scene==='crowd' && (moving || state==='heavy' || state==='tight')) {
      // Advance exactly as many frozen ticks as the diagnostics before the next pose.
      const frames=moving ? 60 : passes.reduce((n,m)=>n+ticks(m),0);
      const profile=await profileWounds(evaluate, moving, frames);
      writeFileSync(join(out, name+'-cpu.json'),JSON.stringify(profile));
    }
    console.log(name, meta);
    writeFileSync(join(out, name + (control ? '-control' : '') + '.json'), JSON.stringify(meta));
  }
  await evaluate.close();
}
process.exit(0);
