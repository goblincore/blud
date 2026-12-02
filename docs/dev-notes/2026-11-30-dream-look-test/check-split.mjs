// docs/dev-notes/2026-11-30-dream-look-test/check-split.mjs
//
// A LOOK AT live.html's SPLIT WITHOUT A PERSON AT IT (2026-11-30): the test arena with one enemy in front of the
// camera, beside a running teacher_server.py. For each split (the dream on everything, on the bodies only, on the
// room only) at a held and a free dial level it saves what the page shows, and it checks the two things that can
// go wrong unseen: that the cut-out game frame never goes blank between the game's own frames (a flash), and what
// asking the game for its body discs costs.
//
//   LAB_TMP=.lab-tmp LAB_VITE_PORT=5397 LAB_CDP_PORT=9397 scripts/native-spike/servers.sh \
//     node docs/dev-notes/2026-11-30-dream-look-test/check-split.mjs 5397 9397 .lab-tmp/dream2/split [spawn=zombie]
import { mkdirSync, writeFileSync } from 'node:fs';
import { connectGame, sleep } from '../../../scripts/lib/sdf-closeup-stage.mjs';

const VITE = Number(process.argv[2] ?? 5397), CDP = Number(process.argv[3] ?? 9397);
const OUT = process.argv[4] ?? '.lab-tmp/dream2/split';
const SPAWN = process.argv[5] ?? 'zombie';
mkdirSync(OUT, { recursive: true });
const { send, evaluate } = await connectGame({ vite: VITE, cdp: CDP, width: 1000, height: 760 });
const game = encodeURIComponent(`level=arena&spawn=${SPAWN}&vhs=off`);
await send('Page.navigate', { url: `http://localhost:${VITE}/docs/dev-notes/2026-11-30-dream-look-test/live.html?game=${game}` });
for (let i = 0; ; i++) {
  await sleep(500);
  const phase = await evaluate('document.getElementById("game")?.contentWindow?.__warmGate?.phase ?? "pending"').catch(() => 'pending');
  if (phase === 'ready') break;
  if (i > 480) throw new Error('the game in the page never reached the warm gate');
}
await sleep(3000);
const cost = await evaluate(`(() => { const g = document.getElementById('game').contentWindow.__sdfGame; const t = performance.now(); let n = 0;
  for (let i = 0; i < 200; i++) n = g.bodyDiscs(0.05).discs.length / 3; return { discs: n, ms: (performance.now() - t) / 200 }; })()`);
console.log(`bodyDiscs: ${cost.discs} discs, ${cost.ms.toFixed(3)} ms a call`);
for (const d of [3, 7]) {
  for (const s of [0, 1, 2]) {
    await evaluate(`level = ${d}; split = ${s}; 1`);
    await sleep(6000);
    // Bodies only: the game shows everywhere but the mask, so the cut's top-left pixel is always opaque. Count the
    // display frames on which it is not.
    const blank = s !== 1 ? null : await evaluate(`(async () => { const w = document.getElementById('game').contentWindow; let n = 0, bad = 0;
      await new Promise((done) => { const f = () => { n++; if (cutCtx.getImageData(2, 2, 1, 1).data[3] < 250) bad++; if (n < 120) w.requestAnimationFrame(f); else done(); }; w.requestAnimationFrame(f); });
      return bad; })()`, 20_000);
    const hud = await evaluate('document.getElementById("hud").textContent');
    console.log(`dial ${d}, ${hud.split('\n').pop()}: ${hud.split('\n')[1]}${blank === null ? '' : ` | blank cut frames ${blank} of 120`}`);
    writeFileSync(`${OUT}/dial-${d}-split-${s}.png`, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
  }
}
process.exit(0);
