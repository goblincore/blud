// scripts/sdf-demo-behind-sheet.mjs — does a camera looking BEHIND the player draw the bodies there? (2026-12-01)
//
// Replays a recording once and, at each frame in SHEET_FRAMES, draws that one frame with the capture camera turned
// round (a head turn of half a turn at the player's eye, `__sdfGame.setViewTurn`), saves the picture and counts the
// bodies behind the player (in the half-space behind its look, within SHEET_NEAR m) and how many of them the draw
// marched. Every other frame is the player's own view. Run it against two builds (the game before and after the
// sim-view / drawn-view split, game-seams-capture-views.ts) and put the pictures side by side with
// docs/dev-notes/2026-12-01-free-camera/sheet.py.
//
// Writes <out>/f<frame>.png and <out>/behind.jsonl: { frame, behind, behindDrawn, ids, mismatchesSoFar }.
// `behindDrawn` reads `drawn` from actorDump where the build has it (the capture camera's march set) and `visible`
// (the march set, which was also the drawn set) where it does not.
//
//   LAB_TMP=.lab-tmp LAB_VITE_PORT=5396 LAB_CDP_PORT=9396 \
//     scripts/native-spike/servers.sh node scripts/sdf-demo-behind-sheet.mjs 5396 9396 run.dem.json out/
//
// Env: SHEET_FRAMES (default every 150th frame from 150), SHEET_NEAR (12), SHEET_QUERY (default "vhs=off").
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { connectGame, sleep } from './lib/sdf-closeup-stage.mjs';

const [VITE, CDP] = [Number(process.argv[2]), Number(process.argv[3])];
const FILE = process.argv[4], OUT = process.argv[5];
if (!FILE || !OUT || !VITE || !CDP) {
  console.error('usage: node scripts/sdf-demo-behind-sheet.mjs <vite> <cdp> <file.dem.json> <outDir>');
  process.exit(2);
}
const file = JSON.parse(readFileSync(FILE, 'utf8'));
const FRAMES = (process.env.SHEET_FRAMES ?? Array.from({ length: Math.floor((file.frames.length - 1) / 150) }, (_, i) => (i + 1) * 150).join(','))
  .split(',').map(Number).filter((f) => f > 0 && f < file.frames.length).sort((a, b) => a - b);
const NEAR = Number(process.env.SHEET_NEAR ?? 12);
mkdirSync(OUT, { recursive: true });
writeFileSync(`${OUT}/behind.jsonl`, '');

const { send, evaluate } = await connectGame({ vite: VITE, cdp: CDP, width: 800, height: 600 });
const q = new URLSearchParams(file.query); if (!q.has('enemySkins')) q.set('enemySkins', 'original'); // recorded before SD skins were the default
q.set('demo', 'replay');
for (const [k, v] of new URLSearchParams(process.env.SHEET_QUERY ?? 'vhs=off')) q.set(k, v);
await send('Page.navigate', { url: 'about:blank' });
await send('Page.navigate', { url: `http://localhost:${VITE}/sdf-game.html?${q}` });
for (let i = 0; ; i++) {
  await sleep(500);
  if (await evaluate('window.__warmGate ? window.__warmGate.phase : "pending"').catch(() => 'pending') === 'ready') break;
  if (i > 480) throw new Error('page never reached the warm gate');
}
await sleep(1500);
await evaluate(`__sdfGame.demoReplayOpen(${JSON.stringify(file)})`, 120_000);
let at = 0, mismatches = 0;
for (const f of FRAMES) {
  if (f - 1 > at) {
    const r = await evaluate(`__sdfGame.demoReplayStep(${f - 1 - at})`, 600_000);
    mismatches += r.mismatches; at = r.frame + 1;
  }
  await evaluate('__sdfGame.setViewTurn({ yaw: Math.PI, pitch: 0 })');
  const r = await evaluate('__sdfGame.demoReplayStep(1)', 600_000);
  mismatches += r.mismatches; at = r.frame + 1;
  writeFileSync(`${OUT}/f${String(r.frame).padStart(6, '0')}.png`, Buffer.from(await evaluate('__sdfGame.presentedShot()'), 'base64'));
  const behind = await evaluate(`(() => {
    const p = __sdfGame.pose(), fx = Math.sin(p.yaw), fz = -Math.cos(p.yaw);
    return __sdfGame.actorDump().filter((a) => {
      const dx = a.pos[0] - p.pos[0], dz = a.pos[2] - p.pos[2];
      return dx * fx + dz * fz < 0 && Math.hypot(dx, dz) < ${NEAR};
    }).map((a) => ({ id: a.id, drawn: 'drawn' in a ? a.drawn : a.visible, dist: Math.round(Math.hypot(a.pos[0] - p.pos[0], a.pos[2] - p.pos[2]) * 10) / 10 }));
  })()`);
  await evaluate('__sdfGame.setViewTurn(null)');
  const line = { frame: r.frame, behind: behind.length, behindDrawn: behind.filter((b) => b.drawn).length, ids: behind, mismatchesSoFar: mismatches };
  appendFileSync(`${OUT}/behind.jsonl`, `${JSON.stringify(line)}\n`);
  console.log(JSON.stringify({ frame: line.frame, behind: line.behind, behindDrawn: line.behindDrawn, mismatchesSoFar: mismatches }));
}
const s = await evaluate('(() => { const r = __sdfGame.demoReplayClose(); return { frames: r.frames, firstDivergence: r.firstDivergence }; })()');
console.log(JSON.stringify({ out: OUT, ...s, mismatches }));
process.exit(0);
