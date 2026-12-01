// docs/dev-notes/2026-11-30-dream-look-test/capture-train.mjs
//
// THE SMALL DREAM NETWORK'S LESSONS, GAME HALF (2026-11-30). A few hundred frames as the game presents them (VHS
// off), from seeded random places and headings in every room of the ring (with a mob put in each) and of Night Train.
// teach.py runs the offline teacher over them; train_student.py trains the small network on the pairs.
// Writes <out>/tNNN.png and frames.json (room, place, heading of each).
//
//   LAB_TMP=.lab-tmp LAB_VITE_PORT=5397 LAB_CDP_PORT=9397 scripts/native-spike/servers.sh \
//     node docs/dev-notes/2026-11-30-dream-look-test/capture-train.mjs 5397 9397 .lab-tmp/dream/train/frames
//   TRAIN_PER_ROOM (default 24).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyShipDefaults, bootCloseupPage, connectGame, failHard, sleep } from '../../../scripts/lib/sdf-closeup-stage.mjs';
import { waitForLoader } from '../../../scripts/lib/wait-loader.mjs';

const VITE = Number(process.argv[2] ?? 5397);
const CDP = Number(process.argv[3] ?? 9397);
const OUT = process.argv[4] ?? '.lab-tmp/dream/train/frames';
const PER = Number(process.env.TRAIN_PER_ROOM ?? 24);
mkdirSync(OUT, { recursive: true });
let seed = 4242;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const list = [];

const { send, evaluate } = await connectGame({ vite: VITE, cdp: CDP, width: 1280, height: 800 });
for (const [tag, query, mob] of [['ring', 'frozen=1&vhs=off', true], ['train', 'level=night-train&frozen=1&vhs=off', false]]) {
  await bootCloseupPage({ send, evaluate, url: `http://localhost:${VITE}/sdf-game.html?${query}` });
  await waitForLoader(evaluate, { fail: failHard });
  let crowd = 'pending';
  for (let i = 0; i < 1200 && crowd !== 'ready' && crowd !== 'failed'; i++) {
    crowd = await evaluate('__sdfGame.warmBackground().crowd');
    if (crowd !== 'ready') await sleep(1000);
  }
  if (crowd !== 'ready') failHard(`the crowd program is ${crowd}`);
  await applyShipDefaults(evaluate);
  const rooms = JSON.parse(await evaluate('JSON.stringify(__sdfGame.rooms.map((r) => ({ id: r.id, b: r.bounds })))'));
  for (const r of rooms) {
    const w = r.b.maxX - r.b.minX, d = r.b.maxZ - r.b.minZ;
    if (w < 2.4 || d < 2.4) continue;
    await evaluate(`(() => { __sdfGame.teleport(${r.id}); return 1; })()`);
    if (mob) {
      // A few bodies in the middle of the room, so most headings have one somewhere in view.
      const cx = (r.b.minX + r.b.maxX) / 2, cz = (r.b.minZ + r.b.maxZ) / 2;
      await evaluate(`(() => { __sdfGame.spawnCrowd('${r.id % 3 === 0 ? 'butcher' : 'zombie'}', 3, { spacing: 0.8, region: { minX: ${cx - 0.9}, maxX: ${cx + 0.9}, minZ: ${cz - 0.9}, maxZ: ${cz + 0.9} } }); return 1; })()`);
    }
    for (let k = 0; k < PER; k++) {
      const x = r.b.minX + 0.8 + rnd() * (w - 1.6), z = r.b.minZ + 0.8 + rnd() * (d - 1.6);
      const yaw = rnd() * Math.PI * 2, pitch = -0.05 + (rnd() - 0.5) * 0.3;
      await evaluate(`(async () => { __sdfGame.placePlayer({ x: ${x}, z: ${z}, yaw: ${yaw}, pitch: ${pitch} }); __sdfGame.step(4); await __sdfGame.resolveGpu(); return 1; })()`, 300_000);
      const name = `t${String(list.length).padStart(3, '0')}`;
      writeFileSync(join(OUT, `${name}.png`), Buffer.from(await evaluate('__sdfGame.presentedShot()'), 'base64'));
      list.push({ name, level: tag, room: r.id, x, z, yaw, pitch });
    }
    console.log(`${tag} room ${r.id}: ${list.length} frames so far`);
  }
}
writeFileSync(join(OUT, 'frames.json'), JSON.stringify(list));
console.log('wrote', OUT, list.length, 'frames');
process.exit(0);
