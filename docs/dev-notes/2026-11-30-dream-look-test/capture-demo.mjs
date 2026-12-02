// docs/dev-notes/2026-11-30-dream-look-test/capture-demo.mjs
//
// THE SECOND SET OF LESSONS, PLAYED HALF (2026-11-30): frames from a RECORDED RUN of the game, so the network is
// taught on what a player actually sees (the weapon up, enemies moving and shot, blood) and not only on a camera
// dropped at random places (capture-level.mjs). It replays a from-boot recording (?demo=record, saved with F7 under
// docs/dev-notes/demos/) one frame at a time and keeps every EVERY-th frame of the game's own picture.
//
// The page is the recording's own boot query with demo=replay and vhs=off (the live preview, live.html, runs with
// vhs=off too). It reports how many replayed frames left the recording's sim state: more than 0 means the pictures
// are of a run that drifted from the one that was played.
// Writes <out>/dNNNNN.png (the replay's frame number) and demo-frames.json. It can be stopped and started again, but
// a second start replays from frame 0 and only skips the writing.
//
// Needs a checkout that has the replay (main since 2026-11-30); run the server wrapper FROM that checkout:
//   LAB_TMP=.lab-tmp LAB_VITE_PORT=5397 LAB_CDP_PORT=9397 <checkout>/scripts/native-spike/servers.sh \
//     node docs/dev-notes/2026-11-30-dream-look-test/capture-demo.mjs 5397 9397 <file.dem.json> <out> [every=2]
//   Do not edit that checkout's game source while it runs: the dev server reloads the page under it.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { connectGame, sleep } from '../../../scripts/lib/sdf-closeup-stage.mjs';

const VITE = Number(process.argv[2] ?? 5397);
const CDP = Number(process.argv[3] ?? 9397);
const FILE = process.argv[4];
const OUT = process.argv[5] ?? '.lab-tmp/dream2/train/frames';
const EVERY = Math.max(1, Number(process.argv[6] ?? 2));
if (!FILE) { console.error('usage: capture-demo.mjs <vite> <cdp> <file.dem.json> <out> [every]'); process.exit(2); }
const file = JSON.parse(readFileSync(FILE, 'utf8'));
if (file.meta?.fromBoot !== true) { console.error('this recording was not made with ?demo=record: it will not replay'); process.exit(2); }
mkdirSync(OUT, { recursive: true });

const { send, evaluate } = await connectGame({ vite: VITE, cdp: CDP, width: 1280, height: 800 });
const q = new URLSearchParams(file.query);
q.set('demo', 'replay');
q.set('vhs', 'off');
await send('Page.navigate', { url: `http://localhost:${VITE}/sdf-game.html?${q}` });
for (let i = 0; ; i++) {
  await sleep(500);
  if (await evaluate('window.__warmGate ? window.__warmGate.phase : "pending"').catch(() => 'pending') === 'ready') break;
  if (i > 480) throw new Error('page never reached the warm gate');
}
await sleep(1500);

const opened = await evaluate(`__sdfGame.demoReplayOpen(${JSON.stringify(file)})`, 120_000);
console.log(`opened: ${opened.total} frames, every ${EVERY}`);
const list = [];
let drift = 0;
for (let frame = 0; frame < opened.total;) {
  const r = await evaluate(`__sdfGame.demoReplayStep(${EVERY})`, 600_000);
  frame = r.frame + 1;
  drift += r.mismatches;
  const name = `d${String(r.frame).padStart(5, '0')}`;
  list.push({ name, frame: r.frame, matches: r.matches });
  if (!existsSync(join(OUT, `${name}.png`))) {
    writeFileSync(join(OUT, `${name}.png`), Buffer.from(await evaluate('__sdfGame.presentedShot()'), 'base64'));
  }
  if (list.length % 200 === 0) console.log(`${frame} of ${opened.total}, ${drift} frames off the recording`);
  if (r.done) break;
}
const sum = await evaluate('(() => { const r = __sdfGame.demoReplayClose(); return { frames: r.frames, firstDivergence: r.firstDivergence, eventMisses: r.eventMisses }; })()');
writeFileSync(join(OUT, 'demo-frames.json'), JSON.stringify({ file: FILE, every: EVERY, ...sum, frames: list }));
console.log('wrote', OUT, list.length, 'frames', JSON.stringify({ framesOffTheRecording: drift, ...sum }));
process.exit(0);
