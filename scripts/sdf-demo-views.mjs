// scripts/sdf-demo-views.mjs — the distinct views of a recorded run, from the player's eyes and from others.
//
// A recording played back frame by frame is mostly the same picture over and over, and it only looks where the
// player looked. This replays one recording several times ("passes"). Pass 0 is the player's own view; on every
// later pass a second cameraman looks somewhere else: on a TURNED pass ("1", "2", ...) it stands at the player's eye
// and turns its head (behind, right, left, ..., wandering: capture-views.ts viewTurnAt); on a SHIFTED pass ("s1",
// "s2", ...) it steps away from the player (behind, behind right, behind left, in front, ...: shiftedViewAt), 1.2 to
// 2.6 m out and a little above the eye, kept out of walls, and watches the point the player is looking at. Either
// way it is a camera for the VIEW only, so the run itself is the recorded one on every pass. On each pass a frame is
// saved only when the view has changed enough since the last one saved (moved, turned or waited:
// capture-views.ts createViewPicker). Everything is a pure function of the recording, the seed and the pass, so the
// same command gives the same views again.
//
// THE RECORDED RUN, WITH THE GAME'S CULLS ON (2026-12-01). The game steps a body the player cannot see at a slower
// rate and draws only the bodies in view; both "can see" tests used to follow the camera, so a turned camera changed
// how enemies moved (turned replays left the recording at frames 614 and 3131) and left out bodies behind the player.
// Now what the simulation reads is always taken from the player's own camera, and only what is drawn follows the
// capture camera (game-seams-capture-views.ts), so every pass replays the recording exactly with the shipped flags:
// the script checks each frame's simulation state against the recording's and exits non-zero on any mismatch.
//
// Writes <out>/p<pass>-f<frame>.jpg (or .png; "ps1-..." for shifted passes) and <out>/views.jsonl, one line a view:
//   { pass, frame, file, stateHash, matches, pose: { pos, dir }, view: { yaw, pitch, shift }, bodies: [{ id, kind, seen, headSeen, discs, head }] }
// `matches` is the replayed simulation's state hash against the recording's for that frame.
//
//   node scripts/sdf-demo-views.mjs <vite> <cdp> <file.dem.json> [outDir]
//
// Env: VIEW_PASSES (default "0,1,2,3,s1"), VIEW_SEED (1), VIEW_METRES (0.75), VIEW_DEGREES (20), VIEW_FRAMES (45):
// the picker's thresholds; VIEW_JPEG (0.95; "png" for PNG); VIEW_SHOTS ("0": check the replay only, save nothing);
// VIEW_QUERY: extra boot flags laid over the recording's own (default "vhs=off": the presented picture without the
// tape look; the culls stay as shipped. `cull=0&visualcull=0` still works and still changes the run); VIEW_FROM /
// VIEW_TO: a frame range to save views from (the run is always replayed from its start). The picture is the game's
// own resolution rung, 800 x 600 unless VIEW_QUERY sets `res=`.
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
const PASSES = String(env('VIEW_PASSES', '0,1,2,3,s1')).split(',').map((p) => p.trim()).map((p) => ({
  name: p, pass: Number(p.replace(/^s/, '')), shift: p.startsWith('s'),
}));
if (PASSES.some((p) => !Number.isInteger(p.pass) || p.pass < 0)) {
  console.error(`VIEW_PASSES: a list of pass numbers, "s" in front for a shifted camera (got ${env('VIEW_PASSES', '')})`);
  process.exit(2);
}
const SHOTS = env('VIEW_SHOTS', '1') !== '0';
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
for (const [k, v] of new URLSearchParams(String(env('VIEW_QUERY', 'vhs=off')))) q.set(k, v);

let failed = false, total = 0;
const ends = [];
for (const { name, pass, shift } of PASSES) {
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
    const r = await evaluate(`__sdfGame.captureViewStep(${JSON.stringify({ ...PICK, pass, shift })})`, 600_000);
    drift += r.mismatches;
    if (SHOTS && r.kept && r.frame >= FROM && r.frame < TO) {
      const shot = `p${name}-f${String(r.frame).padStart(6, '0')}.${EXT}`;
      writeFileSync(`${OUT}/${shot}`, Buffer.from(await evaluate(`__sdfGame.viewShot(${JPEG === 'png' ? '' : Number(JPEG)})`), 'base64'));
      // Where each drawn body, and its head alone, is on this frame, by actor id (flat [u, v, r, ...] discs), with its
      // type and whether the camera can see it and its head ([] on a game without the seam).
      const bodies = await evaluate('__sdfGame.bodyDiscsById ? __sdfGame.bodyDiscsById(0.05).bodies : []').catch(() => []);
      appendFileSync(manifest, `${JSON.stringify({ pass: name, frame: r.frame, file: shot, stateHash: r.stateHash, matches: r.matches, pose: r.pose, view: r.view, bodies })}\n`);
      shots++;
    }
    if (r.done || r.frame >= TO - 1) break;
  }
  const summary = await evaluate('(() => { const r = __sdfGame.demoReplayClose(); return { frames: r.frames, firstDivergence: r.firstDivergence, stateHash: r.stateHash }; })()');
  const sound = summary.firstDivergence === -1 || summary.firstDivergence === null;
  if (!sound || drift > 0) failed = true;
  total += shots;
  ends.push({ played: summary.frames, hash: summary.stateHash });
  console.log(JSON.stringify({ pass: name, views: shots, of: opened.total, played: summary.frames, mismatchedFrames: drift, firstDivergence: summary.firstDivergence, endState: summary.stateHash, seconds: Math.round((Date.now() - started) / 1000) }));
}
// Passes that played the same frames end in the same state (a VIEW_TO run stops each pass at its own kept view).
const longest = Math.max(...ends.map((e) => e.played));
const full = ends.filter((e) => e.played === longest);
const sameRun = full.every((e) => e.hash === full[0].hash);
console.log(JSON.stringify({ out: OUT, views: total, matchesRecording: !failed, passesEndInTheSameState: sameRun }));
process.exit(!failed && sameRun ? 0 : 1);
