// scripts/sdf-demo-capture.mjs — step a recorded run frame by frame and screenshot it.
//
// Loads a FRESH `?demo=replay` page for the recording (the boot query it was
// recorded with, demo=record swapped for demo=replay), opens the replay, and
// every EVERY frames saves the canvas as a PNG next to a manifest line:
//   { frame, stateHash, matches, png, sha }
// `matches` is the replayed sim state hash against the one the recording
// carries for that frame — a capture that drifted from the run says so.
//
//   node scripts/sdf-demo-capture.mjs <vite> <cdp> <file.dem.json> [every=10] [outDir]
//
// Env: CAPTURE_FROM / CAPTURE_TO limit the frame range (inclusive / exclusive);
// CAPTURE_W / CAPTURE_H set the viewport (default 800x600).
//
// Use the repo's server wrapper so vite + Chrome are owned for the run:
//   LAB_TMP=.lab-tmp LAB_VITE_PORT=5399 LAB_CDP_PORT=9399 \
//     scripts/native-spike/servers.sh node scripts/sdf-demo-capture.mjs 5399 9399 run.dem.json 10
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { basename } from 'node:path';
import { connectGame, sleep } from './lib/sdf-closeup-stage.mjs';

const [VITE, CDP] = [Number(process.argv[2]), Number(process.argv[3])];
const FILE = process.argv[4];
const EVERY = Math.max(1, Number(process.argv[5] ?? 10));
const OUT = process.argv[6] ?? `.lab-tmp/demo-capture/${basename(FILE ?? 'run').replace(/\.dem\.json$/, '')}`;
const FROM = Number(process.env.CAPTURE_FROM ?? 0);
const TO = Number(process.env.CAPTURE_TO ?? Infinity);
if (!FILE || !VITE || !CDP) {
  console.error('usage: node scripts/sdf-demo-capture.mjs <vite> <cdp> <file.dem.json> [every] [outDir]');
  process.exit(2);
}
const file = JSON.parse(readFileSync(FILE, 'utf8'));
if (file.meta?.fromBoot !== true) {
  console.error('this recording was not made with ?demo=record, so it cannot replay deterministically; record from boot');
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });

const { send, evaluate } = await connectGame({
  vite: VITE, cdp: CDP, width: Number(process.env.CAPTURE_W ?? 800), height: Number(process.env.CAPTURE_H ?? 600),
});
const q = new URLSearchParams(file.query); if (!q.has('enemySkins')) q.set('enemySkins', 'original'); // recorded before SD skins were the default
q.set('demo', 'replay');
await send('Page.navigate', { url: `http://localhost:${VITE}/sdf-game.html?${q}` });
for (let i = 0; ; i++) {
  await sleep(500);
  if (await evaluate('window.__warmGate ? window.__warmGate.phase : "pending"').catch(() => 'pending') === 'ready') break;
  if (i > 480) throw new Error('page never reached the warm gate');
}
// The loader overlay fades out ~1.2 s after READY; it is DOM over the canvas.
await sleep(1500);

// Hand the file over in one evaluate (a page-side fetch would need it served).
const opened = await evaluate(`__sdfGame.demoReplayOpen(${JSON.stringify(file)})`, 120_000);
console.log(`opened: ${opened.total} frames, traced ${opened.traced}`);
const manifest = `${OUT}/manifest.jsonl`;
writeFileSync(manifest, '');
let drift = 0;
let shots = 0;
for (let frame = 0; frame < opened.total && frame < TO; ) {
  // Step to the next frame to keep (0-based; kept frames are EVERY-1, 2*EVERY-1, ...).
  const target = Math.ceil((Math.max(frame, FROM) + 1) / EVERY) * EVERY - 1;
  const r = await evaluate(`__sdfGame.demoReplayStep(${target - frame + 1})`, 600_000);
  frame = r.frame + 1;
  drift += r.mismatches;
  if (r.frame >= FROM && r.frame < TO && (r.frame + 1) % EVERY === 0) {
    const { data } = (await send('Page.captureScreenshot', { format: 'png' })).result;
    const png = `${OUT}/frame-${String(r.frame).padStart(6, '0')}.png`;
    const buf = Buffer.from(data, 'base64');
    writeFileSync(png, buf);
    const sha = createHash('sha256').update(buf).digest('hex').slice(0, 16);
    appendFileSync(manifest, `${JSON.stringify({ frame: r.frame, stateHash: r.stateHash, matches: r.matches, png, sha })}\n`);
    shots++;
  }
  if (r.done) break;
}
const summary = await evaluate('(() => { const r = __sdfGame.demoReplayClose(); return { frames: r.frames, firstDivergence: r.firstDivergence, eventMisses: r.eventMisses, stateHash: r.stateHash }; })()');
console.log(JSON.stringify({ out: OUT, shots, mismatchedFrames: drift, ...summary }));
process.exit(summary.firstDivergence === -1 || summary.firstDivergence === null ? 0 : 1);
