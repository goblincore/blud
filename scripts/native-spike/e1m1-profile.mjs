// Profile the E1M1 playthrough in a dedicated lab-servers browser.
import { connectGame, sleep } from '../lib/sdf-closeup-stage.mjs';
import { verifyWoundSampling, woundSampling } from './checker-modes.mjs';
import { readFileSync, writeFileSync, appendFileSync, mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const probes = (process.env.POSES || '').split(',').filter(Boolean).map(Number);
// PREWARM_FRAMES measures the uninterrupted opening. POSES only takes screenshots
// in this mode, since the extra probe renders would warm future frames.
const prefix = Number(process.env.PREWARM_FRAMES ?? 0);
assert(Number.isInteger(prefix) && prefix >= 0);
const kitProbe = process.env.KIT_PROBE === '1';
if (kitProbe) assert(prefix > 0, 'KIT_PROBE needs PREWARM_FRAMES');
// Optional controlled experiment on the Dec 18 demo. This changes the camera
// and combat state, so keep these runs separate from ordinary replay results.
const splitProbe = process.env.SPLIT_PROBE === '1';
if (splitProbe) assert(prefix >= 331, 'SPLIT_PROBE needs PREWARM_FRAMES >= 331');
const instrument = prefix > 0 || probes.length > 0;
const out = process.argv[2];
assert(out, 'Pass a new output directory');
mkdirSync(out);
const file = JSON.parse(
  readFileSync(process.argv[3] || 'docs/dev-notes/demos/2026-11-30T19-50-28-942Z-room5.dem.json', 'utf8'),
);
const q = new URLSearchParams(file.query); if (!q.has('enemySkins')) q.set('enemySkins', 'original'); // recorded before SD skins were the default
assert(file.meta.fromBoot && q.get('level') === 'doom-e1m1');
for (const [k, v] of new URLSearchParams(
  woundSampling('hybrid') + '&demo=replay&woundedlean=1&splitmarch=scan',
))
  q.set(k, v);
const vite = Number(process.env.LAB_VITE_PORT),
  cdp = Number(process.env.LAB_CDP_PORT);
const { evaluate: ev, send, tab } = await connectGame({ vite, cdp, width: 800, height: 600 });
await send('Page.navigate', { url: 'http://localhost:' + vite + '/sdf-game.html?' + q });
const startup = await ev(`(async () => {
  const start = performance.now();
  let ready;
  while (performance.now() - start < 300000) {
    const phase = window.__warmGate?.phase;
    if (phase === 'ready') {
      ready ??= performance.now();
      const crowd = __sdfGame.warmBackground().crowd;
      if (crowd === 'ready') return { ready, crowd: performance.now(), warm: window.__warmDone };
      if (crowd === 'failed') throw Error('Crowd warmup failed');
    } else if (phase) throw Error('Loader ' + phase);
    await new Promise(r => setTimeout(r, 12));
  }
  throw Error('Warmup timed out');
})()`, 305000);
writeFileSync(out + '/startup.json', JSON.stringify(startup));
console.log('Ready', startup.ready, 'crowd', startup.crowd);
await sleep(1000);
await ev('window.g=__sdfGame;g.installDebugProbe();window.d=__sdfGameDebug;1');
await verifyWoundSampling(ev, 'hybrid');
console.log(await ev('g.demoReplayOpen(' + JSON.stringify(file) + ')'));
if (instrument) {
  await captureContext(send);
  await ev('(' + installMeasurements.toString() + ')()');
  if (kitProbe) await ev('(' + installKitProbe.toString() + ')()');
  if (splitProbe) await ev('window.stageSplit=' + stageSplit.toString() + ';1');
  if (!prefix) console.log('Sector meshes, shadows', await ev('(' + installProbes.toString() + ')()'));
}
writeFileSync(
  out + '/api.json',
  JSON.stringify(await ev('({api:Object.keys(g),debug:Object.keys(d),snap:g.simSnap()})')),
);
await ev('g.passTimings().then(()=>1)');
assert(probes.every((i) => Number.isInteger(i) && i >= 0 && i < file.frames.length));
const total = prefix || (probes.length ? Math.max(...probes) + 1 : file.frames.length);
assert(total <= file.frames.length && probes.every(i => i < total));
for (let start = 0; start < total;) {
  const stop = Math.min(
    total,
    start === 0 ? 1 : start + 48,
    ...probes.filter((i) => i >= start).map((i) => i + 1),
  );
  const batch = await ev(
    `(async()=>{
    const rows=[];
    for(let frame=${start};frame<${stop};frame++){
      ${splitProbe ? 'const chosen=stageSplit(frame);' : ''}
      const t=${instrument ? 'window.et0=' : ''}performance.now();
      ${splitProbe ? "if(chosen&&!profileCtx.weapon.headSplit.force(chosen,'middle',0,0,0.95))throw Error('Split failed at '+frame);" : ''}
      const {tickMs,drawMs,result}=await d.timeStep(()=>g.demoReplayStep());
      const wall=performance.now()-t;
      if(result.frame!==frame)throw Error('wrong tick '+result.frame);
      const {samples}=await g.passTimings();
      const {stains,vertices,paint}=g.surfaceBloodStats();
      const vis=d.poseUploadTotals().drawn;
      const snap=g.simSnap();
      ${splitProbe ? `const splitDrawn=profileCtx.world.actors.filter(a=>a.view?.splitDrawn).map(a=>a.id);
      if(chosen&&!splitDrawn.includes(chosen))throw Error('Split not visible at '+frame);` : ''}
      rows.push({${kitProbe ? 'equipment:readKitProbe(),' : ''}${splitProbe ? 'splitDrawn,' : ''}${instrument ? '...details(),' : ''}frame,tickMs,drawMs,wall,hash:result.stateHash,match:result.matches,
        samples:samples.map(s=>[s.label,s.start,s.end]),stains,vertices,stamps:paint?.stamps,stampMs:paint?.stampMsLastFrame,
        vis,wounds:snap.actors.reduce((s,a)=>s+(vis.includes(a.id)?a.wounds:0),0),player:snap.player});
    }
    return rows;
  })()`,
    180000,
  );
  appendFileSync(out + '/rows.jsonl', batch.map((r) => JSON.stringify(r) + '\n').join(''));
  if (
    start === 0 ||
    Math.floor((stop - 1) / 192) !== Math.floor((start - 1) / 192) ||
    stop === total ||
    probes.includes(stop - 1)
  ) {
    console.log(stop, batch.at(-1).wall, batch.at(-1).samples.length, new Date());
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(out + '/' + (stop - 1) + '.png', Buffer.from(shot.result.data, 'base64'));
  }
  if (!prefix && probes.includes(stop - 1)) {
    const frame = stop - 1;
    const blur = batch.at(-1).samples.some((s) => s[0] === 'gib:selected');
    console.log('Probe', frame, 'gibs', blur);
    const draws = await ev('probe(' + frame + ',' + blur + ')');
    appendFileSync(out + '/poses.jsonl', draws.map((r) => JSON.stringify(r) + '\n').join(''));
    await ev('details();1');
  }
  start = stop;
}
const trace = await ev('g.demoReplayClose({resume:false})');
writeFileSync(out + '/trace.json', JSON.stringify(trace));
console.log(trace.stateTrace.length, trace.eventMisses, trace.firstDivergence);
await fetch('http://localhost:' + cdp + '/json/close/' + tab.id);
process.exit(0);

// Keep each soldier inside the split draw distance. Set up the camera before
// timing, then include the split and GPU completion in that tick's wall time.
function stageSplit(frame) {
  if (frame < 190) return;
  const id = frame < 250 ? 22 : frame < 310 ? 20 : 24;
  const head = g.actorLimbCenter(id, 'head');
  if (head) {
    const [x, y, z] = head;
    const p = g.pose().pos;
    const yaw = Math.atan2(x - p[0], p[2] - z);
    g.setPose(x - 1.3 * Math.sin(yaw), z + 1.3 * Math.cos(yaw), yaw, 0, y - 1.62);
  }
  if (frame === 210 || frame === 270 || frame === 330) return id;
}

async function captureContext(send) {
  // Reuse the development Vite closure to access the local scene for controls
  // without exposing an additional debug API in the game.
  const props = async (objectId) =>
    (await send('Runtime.getProperties', { objectId, ownProperties: true })).result;
  const fn = (await send('Runtime.evaluate', { expression: '__sdfGame.setLevelMeshVisible' })).result.result;
  const scopes = (await props(fn.objectId)).internalProperties.find((p) => p.name === '[[Scopes]]').value;
  for (const scope of (await props(scopes.objectId)).result) {
    if (!scope.value?.objectId || !scope.value.description.startsWith('Closure')) continue;
    const ctx = (await props(scope.value.objectId)).result.find((p) => p.name === 'ctx');
    if (ctx) {
      await send('Runtime.callFunctionOn', {
        objectId: ctx.value.objectId,
        functionDeclaration: 'function(){window.profileCtx=this}',
      });
      return;
    }
  }
  throw Error('Game context unavailable');
}

// Run in the page, in a disposable profiling tab. The game has no changes.
async function installMeasurements() {
  const ctx = window.profileCtx;
  const { handle } = ctx.boot;
  const tel = ctx.telemetry.telemetry;
  const timing = await import('/src/lab/sdf-zombie/webgpu/gpu-pass-timing.ts');
  const step = handle.stepTimed;
  const builds = [];
  // Match the gameplay telemetry's synchronous shader-build timer.
  handle.renderer.debug.onNodeBuilderCreated = (builder, target) => {
    const build = builder.build;
    builder.build = function (...args) {
      const t = performance.now();
      try {
        return build.apply(this, args);
      } finally {
        builds.push([
          'build',
          target?.object?.name || target?.name || '',
          target?.material?.type,
          performance.now() - t,
        ]);
      }
    };
  };
  for (const key of [
    'createRenderPipeline',
    'createComputePipeline',
    'createRenderPipelineAsync',
    'createComputePipelineAsync',
  ]) {
    const orig = GPUDevice.prototype[key];
    GPUDevice.prototype[key] = function (desc) {
      builds.push([key, desc.label || desc.fragment?.module?.label || '']);
      return orig.apply(this, arguments);
    };
  }
  handle.stepTimed = function (dt) {
    const t = performance.now();
    tel.active = true;
    tel.drainPhases();
    timing.setPassLabelObserver((label) => tel.lap('pass', 'cpu:' + label));
    try {
      return step.call(this, dt);
    } finally {
      tel.lap('pass', null);
      tel.lap('region', null);
      tel.active = false;
      timing.setPassLabelObserver(null);
      window.ecpu = { before: t - window.et0, phases: tel.drainPhases() };
    }
  };
  window.setLabelObserver = timing.setPassLabelObserver;
  window.details = () => ({
    ...window.ecpu,
    builds: builds.splice(0),
    level: g.levelPrewarmPending(), kit: g.kitPrewarmPending(), done: g.levelPrewarmDoneMs(),
    misses: ctx.demo.replayEventMisses,
    health: ctx.world.loop?.vitals.health, zone: ctx.boot.hudEl.textContent.split(' · ')[2],
    gibs: g.gibBlur?.selectedPieces,
  });
  return true;
}

// Compare repeated draws at one simulation tick. Shadow, material and
// pass variants are confined to this browser and restored before stepping.
function installProbes() {
  const ctx = window.profileCtx;
  const handle = ctx.boot.handle;
  const sectors = [];
  ctx.world.levelGroup.traverse((obj) => {
    if (!obj.isMesh || !/^sector-(floor|wall|ceil)-/.test(obj.name)) return;
    const lit = obj.material;
    const unlit = lit.clone();
    unlit.lights = false;
    unlit.lightsNode = null;
    if (lit.emissiveNode !== unlit.emissiveNode) throw Error('Sector emission was lost');
    const flat = unlit.clone();
    for (const k of [
      'colorNode',
      'map',
      'roughnessMap',
      'roughnessNode',
      'normalNode',
      'normalMap',
      'emissiveNode',
      'emissiveMap',
    ])
      flat[k] = null;
    sectors.push({ obj, lit, unlit, flat });
  });
  if (!sectors.length) throw Error('No sector meshes');
  const shutter = ctx.gibs.shutter;
  const select = shutter.select;
  let lastSubjects = [];
  shutter.select = function (subjects) {
    lastSubjects = subjects;
    return select(subjects);
  };
  const shadows = [];
  handle.scene.traverse((o) => {
    if (o.isLight && o.castShadow && o.shadow) shadows.push(o.shadow);
  });
  window.probe = async (frame, blur) => {
    // 'cached' uses the normal material with fixed shadow maps. The
    // sector variants keep those same maps. 'sharp' restores the flying
    // pieces to the base pass with the normal shadow updates.
    const modes = ['lit', 'unlit', 'flat', 'hidden', 'cached'];
    if (blur) modes.push('sharp');
    // Leave the previous hit textures in place at this fixed camera and pose.
    // Keep all composites, binning, history and upscale work running.
    const { renderer } = handle;
    const compute = renderer.compute;
    let label = '',
      reuse = false;
    window.setLabelObserver((name) => {
      label = name;
    });
    renderer.compute = function (...args) {
      if (reuse && label.startsWith('compute:sdf-')) return;
      return compute.apply(this, args);
    };
    modes.push('reuse');
    const rows = [];
    const visible = sectors.filter(({ obj }) => obj.visible);
    const prev = shadows.map((s) => [s.autoUpdate, s.needsUpdate]);
    function apply(mode) {
      reuse = mode === 'reuse';
      for (const x of visible) {
        x.obj.visible = mode !== 'hidden';
        x.obj.material = x[mode] || x.lit;
      }
      if (blur) select(mode === 'sharp' ? [] : lastSubjects);
      shadows.forEach((s, i) => {
        s.autoUpdate = mode !== 'lit' && mode !== 'sharp' ? false : prev[i][0];
        s.needsUpdate = mode !== 'lit' && mode !== 'sharp' ? false : prev[i][1];
      });
    }
    const hash = JSON.stringify(g.simSnap());

    try {
      // Warm individual variants and rotate order so a particular mode
      // doesn't always run first. Keep captures out of the timed frames.
      for (let round = -2; round < 12; round++) {
        const order = modes.slice(round % modes.length).concat(modes.slice(0, round % modes.length));
        if (round % 2 === 1) order.reverse();
        for (const mode of order) {
          apply(mode);

          const t = performance.now();
          handle.drawOnce();
          const drawMs = performance.now() - t;
          await handle.resolveGpu();
          const wall = performance.now() - t;
          const { samples } = await g.passTimings();
          if (reuse && samples.some((s) => s.label.startsWith('compute:sdf-')))
            throw Error('March bypass failed');
          if (round >= 0)
            rows.push({
              mode,
              frame,
              round,
              drawMs,
              wall,
              samples: samples.map((s) => [s.label, s.start, s.end]),
            });
        }
      }
    } finally {
      renderer.compute = compute;
      window.setLabelObserver(null);
      apply('lit');
    }
    if (JSON.stringify(g.simSnap()) !== hash) throw Error('Simulation changed during pose check');
    return rows;
  };
  return [sectors.length, shadows.length];
}

// Time the kit only (the enclosing character pose includes it). Fingerprint
// new debris after the timed step, in triangle order even for indexed output.
function installKitProbe() {
  const calls = [];
  const seen = new WeakSet();
  const kits = [];
  for (const actor of window.profileCtx.world.actors) {
    const kit = actor.character?.kit;
    if (!kit) continue;
    kits.push([actor.id, kit]);
    const pose = kit.pose;
    kit.pose = function (...args) {
      const start = performance.now();
      const result = pose.apply(this, args);
      const ms = performance.now() - start;
      if (ms >= 0.5) calls.push([actor.id, ms]);
      return result;
    };
  }
  window.readKitProbe = () => {
    const drops = [];
    for (const [id, kit] of kits) {
      for (const mesh of kit.debris.children) {
        if (seen.has(mesh)) continue;
        seen.add(mesh);
        const { index, attributes } = mesh.geometry;
        const count = index?.count ?? attributes.position.count;
        let hash = 2166136261;
        for (const attr of [attributes.position, attributes.normal, attributes.uv]) {
          if (!attr) continue;
          const bits = new Uint32Array(attr.array.buffer, attr.array.byteOffset, attr.array.length);
          for (let i = 0; i < count; i++) {
            const base = (index ? index.array[i] : i) * attr.itemSize;
            for (let j = 0; j < attr.itemSize; j++) hash = Math.imul(hash ^ bits[base + j], 16777619);
          }
        }
        drops.push([id, mesh.name, count, hash, ...mesh.position.toArray()]);
      }
    }
    return { calls: calls.splice(0), drops };
  };
  return true;
}
