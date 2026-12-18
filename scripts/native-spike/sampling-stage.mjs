// Shared staging for the wound census and matched control/experiment pages.
import { readFileSync } from 'node:fs';
import { applyShipDefaults, bootCloseupPage, connectGame, failHard, sleep } from '../lib/sdf-closeup-stage.mjs';
import { waitForLoader } from '../lib/wait-loader.mjs';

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

export async function stage(scene, query='', seed=12345, vite=Number(process.env.LAB_VITE_PORT)) {
  const cdp = Number(process.env.LAB_CDP_PORT);
  const { send, evaluate } = await connectGame({ vite, cdp });
  const url = `http://localhost:${vite}/sdf-game.html?frozen=1&seed=${seed}${query ? '&' + query : ''}`;
  console.log('Staging', scene, url);
  await bootCloseupPage({ send, evaluate, url });
  await waitForLoader(evaluate, { fail: failHard });
  if (await evaluate('window.__warmGate?.phase') !== 'ready') failHard('pipeline warmup failed');
  for (let i = 0; i < 600; i++) {
    const status = await evaluate('__sdfGame.warmBackground().crowd');
    if (status === 'ready') break;
    if (status === 'failed' || i === 599) failHard('crowd warmup ' + status);
    await sleep(1000);
  }
  await evaluate('__sdfGame.setLoopRunning(false)');
  await applyShipDefaults(evaluate, { checker: new URLSearchParams(query).get('accumchecker') === '1' });
  await evaluate(`__sdfGame.setFieldStyle('off'); __sdfGame.setDemoHold(true);
    __sdfGame.setLightClockFrozen(true); __sdfGame.setLightTime(0);
    __sdfGame.setProbeBlend(1); __sdfGame.setProbeFall(1);
    ${scene === 'crowd' ? setup : solo}
    __sdfGame.step(4); 1`);
  if (await evaluate('window.__warmDone?.error')) failHard('warmup error');
  evaluate.send = send;
  evaluate.activate = () => send('Page.bringToFront');
  evaluate.shot = async () => (await send('Page.captureScreenshot', { format:'png' })).result.data;
  evaluate.close = () => send('Page.close');
  return evaluate;
}

export async function damageScene(evaluate, scene, count=70, bodies=6, seed=12345) {
  const script = damage
    .replace('let seed = 12345;', 'let seed = ' + seed + ';')
    .replace('.slice(0, 6)', scene === 'solo' ? '.filter(z => z.id === window.__nearId)' : '.slice(0, ' + bodies + ')')
    .replace('k < 70', count<40 ? 'k < ' + (count+10) + ' && n < ' + count : 'k < ' + count)
    .replace('const landed = [];', 'window.__woundIds = bodies.map(z=>z.id); const landed = [];')
    .replace('< 40', '< ' + Math.min(count,40));
  await evaluate(script, 300000);
  const wounds = await evaluate('window.__mobWounds');
  if (wounds?.listed.length !== (scene === 'solo' ? 1 : bodies) ||
      Math.min(...wounds.listed) < Math.min(count,40)) failHard('too few wounds');
  return wounds;
}

// Separate submission measurements, never included in the GPU timing blocks.
export async function profileWounds(evaluate, moving, frames) {
  return evaluate(`(async () => {
    const g=__sdfGame, n=${frames};
    const totals={};
    g.freeze(${!moving});
    for(let i=0;i<n;i++){
      if (${moving}) for(const id of window.__woundIds) g.poseSwing(id,i/60,'R','hook');
      const frame=__sdfGameDebug.profileWoundFrame();
      for(const k in frame) totals[k]=(totals[k]??0)+frame[k];
      await g.resolveGpu();
    }
    g.freeze(true);
    return { frames:n, ...totals };
  })()`);
}
