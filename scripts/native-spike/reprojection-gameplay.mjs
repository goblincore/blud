// Real rAF pacing and separate canvas captures. Run via scripts/native-spike/servers.sh.
import { traceSwaps } from './reprojection-trace.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { stage, damageScene } from './sampling-stage.mjs';

const out = process.argv[2];
mkdirSync(out, { recursive: true });
const checker = 'accum=1&accumchecker=1&accumsplit=0&accummotion=0&accumedge=1&accumadaptive=1';
const modes = {
  baseline: checker,
  adaptive: checker+'&reproject=60',
  reduced: checker+'&reproject=60&res=640',
  detail: 'reproject=30',
};
const seconds = Number(process.env.SECONDS_PER_RUN ?? 6);

// Evaluated on the page. Use the real mouse input path and live loop, never manual stepping.
async function sweep(live, seconds, record) {
  const g = window.__sdfGame;
  const canvas = [...document.querySelectorAll('canvas')].sort((a,b)=>b.width*b.height-a.width*a.height)[0];
  const chunks = [], times = [];
  let recorder, stream, reader;
  if (record) {
    stream = canvas.captureStream();
    const track = stream.getVideoTracks()[0];
    reader = new MediaStreamTrackProcessor({ track }).readable.getReader();
    (async () => {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        times.push(value.timestamp/1000);
        value.close();
      }
    })();
    if (record === 'video') recorder = new MediaRecorder(stream, { mimeType:'video/webm;codecs=vp8', videoBitsPerSecond:9000000 });
    if (recorder) recorder.ondataavailable = e => chunks.push(e.data);
  }
  g.setFreeAim(false);
  g.setDemoHold(!live);
  g.setLightClockFrozen(!live);
  g.freeze(!live);
  const actors = g.zombies(), startPose = g.pose();
  const log = window.__presentLog;
  log.length = 0;
  performance.mark('sweep-start');
  const start = performance.now();
  let dx = 0, dy = 0, key;
  function strafe(code) {
    if (code === key) return;
    if (key) window.dispatchEvent(new KeyboardEvent('keyup', { code:key }));
    if (code) window.dispatchEvent(new KeyboardEvent('keydown', { code }));
    key = code;
  }
  recorder?.start(250);
  g.setLoopRunning(true);
  await new Promise(resolve => {
    function input() {
      const t = (performance.now()-start)/1000;
      if (t >= seconds) return resolve();
      const x = 130*Math.sin(2.6*t), y = 34*Math.sin(1.7*t);
      g.mouseDelta(x-dx, y-dy);
      dx=x; dy=y;
      if (live) strafe(['KeyD','KeyA','KeyA','KeyD'][Math.floor(t/0.38)%4]);
      requestAnimationFrame(input);
    }
    input();
  });
  strafe(null);
  g.setLoopRunning(false);
  const duration = performance.now()-start;
  performance.mark('sweep-end');
  if (record) {
    if (recorder) await new Promise(resolve => { recorder.onstop = resolve; recorder.stop(); });
    await reader.cancel();
    stream.getTracks().forEach(t => t.stop());
    if (recorder) window.clip = await new Promise(resolve => {
      const file = new FileReader();
      file.onload = () => resolve(file.result.split(',')[1]);
      file.readAsDataURL(new Blob(chunks));
    });
  }
  await new Promise(r=>setTimeout(r,300));
  const moved = g.zombies().filter(z=>{
    const a = actors.find(a=>a.id===z.id);
    return a && Math.hypot(a.pos[0]-z.pos[0],a.pos[2]-z.pos[2])>0.05;
  }).length;
  return { duration, startPose, endPose:g.pose(), moved, size:[canvas.width,canvas.height], log, times };
}

function summarize({duration,log,times,swaps,moved,size,startPose,endPose}) {
  const fps = n => +(n*1000/duration).toFixed(2);
  function pacing(seq) {
    const d=seq.slice(1).map((t,i)=>t-seq[i]).sort((a,b)=>a-b);
    return [0.1,0.5,0.95].map(p=>d[Math.floor(p*d.length)]?.toFixed(1));
  }
  return { size, moved, yaw:endPose.yaw-startPose.yaw, travel:endPose.pos[0]-startPose.pos[0],
    fps:fps(log.length), real:fps(log.filter(x=>x.kind==='real').length),
    warp:fps(log.filter(x=>x.kind==='warp').length), repeat:fps(log.filter(x=>x.kind==='repeat').length),
    submitted:pacing(log.map(x=>x.at)), completed:pacing(log.map(x=>x.done).filter(Number.isFinite)),
    ...(swaps ? {viz:fps(swaps.length),swaps:pacing(swaps)} : {}),
    ...(times.length ? {canvas:fps(times.length),frames:pacing(times)} : {}) };
}
for (const scene of (process.env.SCENES ?? 'live,crowd').split(',')) {
  for (const mode of (process.env.MODES ?? 'adaptive,detail,baseline').split(',')) {
    const name = scene+'-'+mode;
    if (!Object.hasOwn(modes,mode) || !['live','crowd'].includes(scene)) throw Error(name);
    const live = scene === 'live';
    const ev = await stage(live ? 'solo' : 'crowd', 'presentstats=1&'+modes[mode]);
    try {
      if (live) await ev(`(() => {
        const g=__sdfGame, [x,,z]=g.pose().pos;
        const region={minX:x-1.7,maxX:x+1.7,minZ:z+2.1,maxZ:z+3.7};
        g.spawnCrowd('zombie',5,{spacing:0.65,region});
        g.step(4);
      })()`);
      const wounds = await damageScene(ev, 'crowd', live ? 8 : 70, live ? 3 : 6);
      console.log(name, wounds.listed);
      await ev(`(${sweep})(false,1.5,false)`);
      const record = process.env.RECORD === '1' ? 'video' : process.env.STREAM === '1' ? 'stream' : false;
      const stop = process.env.TRACE === '1' ? await traceSwaps() : null;
      let result, swaps;
      try {
        result = await ev(`(${sweep})(${live},${seconds},${JSON.stringify(record)})`);
      } finally {
        swaps = await stop?.();
      }
      if (swaps) result.swaps = swaps;
      console.log(name, JSON.stringify(summarize(result)));
      writeFileSync(out+'/'+name+'.json',JSON.stringify({wounds,...result}));
      if (record === 'video') writeFileSync(out+'/'+name+'.webm',Buffer.from(await ev('window.clip'),'base64'));
      if (!result.log.length || !result.log.some(x => x.kind === 'real')) throw Error('No live renders');
      if (mode !== 'baseline' && !result.log.some(x => x.kind === 'warp')) throw Error('No camera updates');
      if (live && !result.moved) throw Error('No actor motion');
    } finally {
      await ev.close();
    }
  }
}
