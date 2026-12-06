// scripts/sdf-demo-views.mjs — the distinct views of a recorded run, from the player's eyes and from others.
//
// A recording played back frame by frame is mostly the same picture over and over, and it only looks where the
// player looked. This replays one recording several times ("passes"). Pass 0 is the player's own view; on every
// later pass a second cameraman stands where the player stood and looks somewhere else (behind, right, left, ...,
// wandering: capture-views.ts viewTurnAt), a turn of the VIEW only, so the run itself is the recorded one every
// time. On each pass a frame is saved only when the view has changed enough since the last one saved (moved,
// turned or waited: capture-views.ts createViewPicker). Everything is a pure function of the recording, the seed
// and the pass, so the same command gives the same views again.
//
// THE RUN IT SHOWS IS NOT QUITE THE RECORDED ONE, ON PURPOSE (measured 2026-12-01 on a 3,826-frame E1M1 run). The
// game steps a body the player cannot see at a slower rate, and draws only bodies in the player's view cone; both
// "can see" tests follow the camera, so with the game as shipped a turned camera changes how enemies move (the
// turned replays left the recording at frames 614 and 3131) and leaves out bodies behind the player. So by default
// this replays with those culls OFF (`cull=0&visualcull=0`: every body steps and is drawn, whatever the camera
// does) and with god mode ON (`god=1`: with every enemy awake the recorded inputs get the player killed a third of
// the way in, and the rest is a death camera). The result is the recorded WALK through the level, with its shots
// fired where and when they were, in a world whose fights go differently; and it is the SAME run on every pass
// (each pass ends in the same simulation state, which the script checks and exits non-zero without), so frame N of
// one pass is the same moment as frame N of another. To replay the recording exactly instead, pass
// VIEW_QUERY=vhs=off and VIEW_PASSES=0: pass 0 alone then matches it frame for frame.
//
// Writes <out>/p<pass>-f<frame>.jpg (or .png) and <out>/views.jsonl, one line a view:
//   { pass, frame, file, stateHash, matches, pose: { pos, dir }, turn: { yaw, pitch }, bodies: [{ id, kind, seen, headSeen, discs, head }] }
// `matches` is the replayed simulation's state hash against the recording's for that frame (false throughout
// under the default flags, see above).
//
//   node scripts/sdf-demo-views.mjs <vite> <cdp> <file.dem.json> [outDir]
//
// Env: VIEW_PASSES (default "0,1,2,3"), VIEW_SEED (1), VIEW_METRES (0.75), VIEW_DEGREES (20), VIEW_FRAMES (45):
// the picker's thresholds; VIEW_JPEG (0.95; "png" for PNG); VIEW_QUERY: extra boot flags laid over the recording's
// own (default "vhs=off&cull=0&visualcull=0&god=1", see above); VIEW_FROM / VIEW_TO: a frame range to save views from (the run is always replayed from
// its start). The picture is the game's own resolution rung, 800 x 600 unless VIEW_QUERY sets `res=`.
//
//   LAB_TMP=.lab-tmp LAB_VITE_PORT=5399 LAB_CDP_PORT=9399 \
//     scripts/native-spike/servers.sh node scripts/sdf-demo-views.mjs 5399 9399 run.dem.json
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { connectGame, sleep } from './lib/sdf-closeup-stage.mjs';

const [VITE, CDP] = [Number(process.argv[2]), Number(process.argv[3])];
const FILE = process.argv[4];
const OUT = process.argv[5] ?? `.lab-tmp/demo-views/${basename(FILE ?? 'run').replace(/\.dem\.json$/, '')}`;
if (!FILE || !VITE || !CDP) {
  console.error('usage: node scripts/sdf-demo-views.mjs <vite> <cdp> <file.dem.json> [outDir]');
  process.exit(2);
}
const env = (name, fallback) => (process.env[name] === undefined || process.env[name] === '' ? fallback : process.env[name]);
const PASSES = String(env('VIEW_PASSES', '0,1,2,3')).split(',').map(Number);
const PICK = { seed: Number(env('VIEW_SEED', 1)), metres: Number(env('VIEW_METRES', 0.75)), degrees: Number(env('VIEW_DEGREES', 20)), frames: Number(env('VIEW_FRAMES', 45)) };
const JPEG = env('VIEW_JPEG', '0.95');
const EXT = JPEG === 'png' ? 'png' : 'jpg';
const FROM = Number(env('VIEW_FROM', 0)), TO = Number(env('VIEW_TO', Infinity));
const file = JSON.parse(readFileSync(FILE, 'utf8'));
if (file.meta?.fromBoot !== true) {
  console.error('this recording was not made with ?demo=record, so it cannot replay deterministically; record from boot');
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });
const manifest = `${OUT}/views.jsonl`;
writeFileSync(manifest, '');

const { send, evaluate } = await connectGame({ vite: VITE, cdp: CDP, width: 800, height: 600 });
const q = new URLSearchParams(file.query);
q.set('demo', 'replay');
for (const [k, v] of new URLSearchParams(String(env('VIEW_QUERY', 'vhs=off&cull=0&visualcull=0&god=1')))) q.set(k, v);

let failed = false, total = 0;
const ends = [];
for (const pass of PASSES) {
  // A from-boot recording replays only on a page that has not ticked: a fresh page for every pass.
  await send('Page.navigate', { url: 'about:blank' });
  await send('Page.navigate', { url: `http://localhost:${VITE}/sdf-game.html?${q}` });
  for (let i = 0; ; i++) {
    await sleep(500);
    if (await evaluate('window.__warmGate ? window.__warmGate.phase : "pending"').catch(() => 'pending') === 'ready') break;
    if (i > 480) throw new Error('page never reached the warm gate');
  }
  await sleep(1500);
  const opened = await evaluate(`__sdfGame.demoReplayOpen(${JSON.stringify(file)})`, 120_000);
  let shots = 0, drift = 0;
  const started = Date.now();
  for (;;) {
    const r = await evaluate(`__sdfGame.captureViewStep(${JSON.stringify({ ...PICK, pass })})`, 600_000);
    drift += r.mismatches;
    if (r.kept && r.frame >= FROM && r.frame < TO) {
      const name = `p${pass}-f${String(r.frame).padStart(6, '0')}.${EXT}`;
      writeFileSync(`${OUT}/${name}`, Buffer.from(await evaluate(`__sdfGame.viewShot(${JPEG === 'png' ? '' : Number(JPEG)})`), 'base64'));
      // Where each drawn body, and its head alone, is on this frame, by actor id (flat [u, v, r, ...] discs), with its
      // type and whether the camera can see it and its head ([] on a game without the seam).
      const bodies = await evaluate('__sdfGame.bodyDiscsById ? __sdfGame.bodyDiscsById(0.05).bodies : []').catch(() => []);
      appendFileSync(manifest, `${JSON.stringify({ pass, frame: r.frame, file: name, stateHash: r.stateHash, matches: r.matches, pose: r.pose, turn: r.turn, bodies })}\n`);
      shots++;
    }
    if (r.done || r.frame >= TO - 1) break;
  }
  const summary = await evaluate('(() => { const r = __sdfGame.demoReplayClose(); return { frames: r.frames, firstDivergence: r.firstDivergence, stateHash: r.stateHash }; })()');
  const sound = summary.firstDivergence === -1 || summary.firstDivergence === null;
  if (!sound) failed = true;
  total += shots;
  ends.push(summary.stateHash);
  console.log(JSON.stringify({ pass, views: shots, of: opened.total, played: summary.frames, mismatchedFrames: drift, firstDivergence: summary.firstDivergence, endState: summary.stateHash, seconds: Math.round((Date.now() - started) / 1000) }));
}
const sameRun = ends.every((e) => e === ends[0]);
console.log(JSON.stringify({ out: OUT, views: total, matchesRecording: !failed, passesEndInTheSameState: sameRun }));
process.exit(sameRun ? 0 : 1);
