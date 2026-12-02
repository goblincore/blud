// docs/dev-notes/2026-11-30-dream-look-test/capture-frames.mjs
//
// THE DREAM LOOK TEST, GAME HALF (2026-11-30). About twenty frames as the game presents them (VHS off), from the
// places a dream sequence would run: Night Train's carriages, the ring's rooms empty and with a mob, a wounded zombie
// close up, the arena. look_test.py runs them through an offline image model; nothing here is game code.
// Writes <out>/NN-<name>.png.
//
//   LAB_TMP=.lab-tmp LAB_VITE_PORT=5397 LAB_CDP_PORT=9397 scripts/native-spike/servers.sh \
//     node docs/dev-notes/2026-11-30-dream-look-test/capture-frames.mjs 5397 9397 .lab-tmp/dream/frames
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyShipDefaults, bootCloseupPage, connectGame, failHard, sleep } from '../../../scripts/lib/sdf-closeup-stage.mjs';
import { waitForLoader } from '../../../scripts/lib/wait-loader.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const VITE = Number(process.argv[2] ?? 5397);
const CDP = Number(process.argv[3] ?? 9397);
const OUT = process.argv[4] ?? '.lab-tmp/dream/frames';
mkdirSync(OUT, { recursive: true });
let n = 0;

const { send, evaluate } = await connectGame({ vite: VITE, cdp: CDP, width: 1280, height: 800 });
const boot = async (query) => {
  await bootCloseupPage({ send, evaluate, url: `http://localhost:${VITE}/sdf-game.html?${query}` });
  await waitForLoader(evaluate, { fail: failHard });
  let crowd = 'pending';
  for (let i = 0; i < 1200 && crowd !== 'ready' && crowd !== 'failed'; i++) {
    crowd = await evaluate('__sdfGame.warmBackground().crowd');
    if (crowd !== 'ready') await sleep(1000);
  }
  if (crowd !== 'ready') failHard(`the crowd program is ${crowd}`);
  await applyShipDefaults(evaluate);
};
const shot = async (name) => {
  await evaluate('(async () => { __sdfGame.step(8); await __sdfGame.resolveGpu(); return 1; })()', 300_000);
  const file = join(OUT, `${String(n++).padStart(2, '0')}-${name}.png`);
  writeFileSync(file, Buffer.from(await evaluate('__sdfGame.presentedShot()'), 'base64'));
  console.log(file);
};
// Each room from its middle, looking both ways along its length.
const tour = async (tag, ids) => {
  const rooms = JSON.parse(await evaluate('JSON.stringify(__sdfGame.rooms.map((r) => ({ id: r.id, b: r.bounds })))'));
  for (const r of rooms.filter((q) => ids === null || ids.includes(q.id)).slice(0, 5)) {
    const cx = (r.b.minX + r.b.maxX) / 2, cz = (r.b.minZ + r.b.maxZ) / 2;
    const alongX = (r.b.maxX - r.b.minX) > (r.b.maxZ - r.b.minZ);
    await evaluate(`(() => { __sdfGame.teleport(${r.id}); return 1; })()`);
    for (const [k, yaw] of (alongX ? [Math.PI / 2, -Math.PI / 2] : [0, Math.PI]).entries()) {
      await evaluate(`(() => { __sdfGame.placePlayer({ x: ${cx}, z: ${cz}, yaw: ${yaw}, pitch: -0.05 }); return 1; })()`);
      await shot(`${tag}-room${r.id}-${k}`);
    }
  }
};

await boot('level=night-train&frozen=1&vhs=off');
await tour('train', null);

await boot('frozen=1&vhs=off');
await tour('ring', [1, 5, 6]);
// A mob in the ring's first room, from two distances.
await evaluate(`(() => {
  const b = __sdfGame.rooms.find((x) => x.id === 1).bounds;
  const cx = (b.minX + b.maxX) / 2, pz = b.minZ + 0.6;
  __sdfGame.teleport(1);
  __sdfGame.spawnCrowd('zombie', 5, { spacing: 0.7, region: { minX: cx - 1.2, maxX: cx + 1.2, minZ: pz + 0.6, maxZ: pz + 1.6 } });
  __sdfGame.spawnCrowd('butcher', 1, { spacing: 0.7, region: { minX: cx - 0.2, maxX: cx + 0.2, minZ: pz + 1.8, maxZ: pz + 2.2 } });
  window.__mobAt = [cx, pz];
  return 1;
})()`);
for (const [k, d] of [3.2, 4.6].entries()) {
  await evaluate(`(() => { __sdfGame.placePlayer({ x: window.__mobAt[0], z: window.__mobAt[1] + ${d}, yaw: 0, pitch: -0.08 }); return 1; })()`);
  await shot(`ring-mob-${k}`);
}

// One wounded zombie close up, the staging the flesh work used.
await boot('frozen=1&vhs=off');
await evaluate(`(() => { __sdfGame.setLightClockFrozen(true); __sdfGame.setLightTime(0); __sdfGame.setDemoHold(true); window.__stillShots = 12; window.__stillSeed = 79; window.__stillSpread = 0.32; return 1; })()`);
await evaluate(readFileSync(join(HERE, '../2026-11-28-flesh-reference-still/prelude-close.js'), 'utf8'));
const still = await evaluate('window.__still');
for (const [k, [deg, dist, pitch]] of [[0, 1.0, -0.2], [-30, 0.75, -0.32], [0, 2.2, -0.06]].entries()) {
  const th = deg * Math.PI / 180;
  await evaluate(`(() => { __sdfGame.placePlayer({ x: ${still.body[0] + dist * Math.sin(th)}, z: ${still.body[2] + dist * Math.cos(th)}, yaw: ${-th}, pitch: ${pitch} }); return 1; })()`);
  await shot(`zombie-wounded-${k}`);
}

await boot('level=arena&spawn=zombie&frozen=1&vhs=off');
await shot('arena-0');
console.log('wrote', OUT, n, 'frames');
process.exit(0);
