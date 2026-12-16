// Capture matched frames before T16. Keep checker-compare's seed (12345) for the blind test.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { stage, damageScene } from './sampling-stage.mjs';

const out = process.argv[2];
mkdirSync(out, {recursive:true});
const pairs = [];
for (const [seed, wounds, moving, split] of [
  [2741, 55, true, 'train'], [6917, 0, false, 'train'], [1531, 67, false, 'train'],
  [3512, 22, true, 'train'], [8309, 46, true, 'val'],
]) {
  const rows = [];
  for (const mode of ['ship', 'adaptive']) {
    const ev = await stage('crowd','rendercompare=1',seed);
    const clicks = mode === 'adaptive' ? 2 : 1;
    await ev(`for(let n=0;n<${clicks};n++)document.querySelector('#render-compare button').click();
      __sdfGame.step(2);1`);
    if (wounds) await damageScene(ev,'crowd',wounds,6,seed);
    await ev("import('/src/lab/sdf-zombie/webgpu/sim-clock.ts').then(m=>m.resetSimClock())");
    await ev(`if(__sdfGame.temporalAccum.on)__sdfGame.resetTemporalAccum();
      __sdfGame.step(8);__sdfGame.freeze(${!moving});1`);
    for(let t=0;t<(split==='train'?36:16);t++) {
      const key = seed+'-'+t;
      const data = await ev(`(async()=>{
        const g=__sdfGame, p=g.pose().pos, t=${t};
        const a=t*0.14+${seed%7};
        g.setPose(p[0],p[2], Math.PI+${moving?0.07:0.29}*Math.cos(a), -0.14+0.13*Math.sin(a*0.6));
        if(${moving})for(const id of __woundIds)g.poseSwing(id,t/60,'R','hook');
        g.step(1,1/60);
        const input=await __sdfGameDebug.readCheckerInput();
        const {clock,counts,...state}=g.simState().parts;
        return {input,state,acc:g.temporalAccum,info:g.upscaleInfo()};
      })()`);
      const buf = Buffer.from(data.input.rgba32f,'base64');
      const hash = createHash('sha256').update(JSON.stringify(data.state)).digest('hex');
      if (buf.length!==1920000 || data.input.w!==400 || data.info.weightHash!=='7ab8f2fe' ||
          data.acc.on!==(mode==='adaptive')) throw Error('bad config '+key);
      if(mode==='ship') rows.push({key,split,hash,seed,wounds,moving});
      else {
        if (rows[t].hash!==hash || data.acc.frames<1) throw Error('drift '+key);
        rows[t].phase=(data.acc.frames-1)%4;
      }
      writeFileSync(out+'/'+mode+'-'+key+'.bin',buf);
    }
    console.log(mode, seed, rows.length, rows[0].phase);
    await ev.close();
  }
  pairs.push(...rows);
  writeFileSync(out+'/pairs.json', JSON.stringify(pairs,null,2)+'\n');
}
process.exit(0);
