// docs/dev-notes/2026-11-30-dream-look-test/check-live.mjs
//
// A LOOK AT live.html WITHOUT A PERSON AT IT (2026-11-30): opens the dream preview in the lab's headless Chrome beside
// a running dream_server.py or teacher_server.py, and for a few dial levels reads the page's own counter (pictures a
// second, milliseconds each, WITH the game running beside the model) and saves what the page shows.
//
//   LAB_TMP=.lab-tmp LAB_VITE_PORT=5397 LAB_CDP_PORT=9397 scripts/native-spike/servers.sh \
//     node docs/dev-notes/2026-11-30-dream-look-test/check-live.mjs 5397 9397 .lab-tmp/dream2/live [3,5,7]
import { mkdirSync, writeFileSync } from 'node:fs';
import { connectGame, sleep } from '../../../scripts/lib/sdf-closeup-stage.mjs';

const VITE = Number(process.argv[2] ?? 5397), CDP = Number(process.argv[3] ?? 9397);
const OUT = process.argv[4] ?? '.lab-tmp/dream2/live';
const DIALS = JSON.parse(process.argv[5] ?? '[3,5,7]');
mkdirSync(OUT, { recursive: true });
const { send, evaluate } = await connectGame({ vite: VITE, cdp: CDP, width: 1000, height: 760 });
await send('Page.navigate', { url: `http://localhost:${VITE}/docs/dev-notes/2026-11-30-dream-look-test/live.html` });
for (let i = 0; ; i++) {
  await sleep(500);
  const phase = await evaluate('document.getElementById("game")?.contentWindow?.__warmGate?.phase ?? "pending"').catch(() => 'pending');
  if (phase === 'ready') break;
  if (i > 480) throw new Error('the game in the page never reached the warm gate');
}
await sleep(3000);
for (const d of DIALS) {
  await evaluate(`level = ${d}; 1`);
  await sleep(7000);
  const hud = await evaluate('document.getElementById("hud").textContent');
  const fps = await evaluate(`(async () => { const w = document.getElementById('game').contentWindow; let n = 0, go = true; const f = () => { n++; if (go) w.requestAnimationFrame(f); }; w.requestAnimationFrame(f); await new Promise((r) => setTimeout(r, 3000)); go = false; return n / 3; })()`, 20_000);
  console.log(`dial ${d}: ${hud.split('\n').slice(0, 2).join(' | ')} | game ${fps.toFixed(0)} display frames a second`);
  writeFileSync(`${OUT}/dial-${d}.png`, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
}
process.exit(0);
