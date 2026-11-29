// docs/dev-notes/2026-11-28-flesh-reference-still/cost-modes.mjs
//
// WHAT THE NETWORK COSTS OVER THE PLAIN SHADER, FROM ONE BOOT. The game is booted with ?fleshnet and ?fleshshader, so
// one march program holds all three shadings and a debug mode picks between them: 46 the old shading, 50 the plain
// flesh shader, 0 the network. The staged wounded zombie fills the frame, and the three modes are timed in turn, round
// after round, so drift in the machine's speed lands on all three alike. Per GPU pass, the median of each mode's
// frames is printed, and the passes whose time moves with the mode are the march.
//
// What this does NOT tell: the cost of the features all of them share when a switch is on (the blood layer's loop over
// the wound list, four noise patterns), since mode 46 pays for those too. For that, boot with no switch and compare
// across boots (noisier).
//
//   LAB_TMP=.lab-tmp LAB_VITE_PORT=5397 LAB_CDP_PORT=9397 scripts/native-spike/servers.sh \
//     node docs/dev-notes/2026-11-28-flesh-reference-still/cost-modes.mjs 5397 9397
//   COST_ROUNDS (default 40), COST_FRAMES (frames per mode per round, default 6), COST_DIST (metres, default 0.7),
//   COST_QUERY (default 'frozen=1&vhs=off&fleshnet=1&fleshshader=1').
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyShipDefaults, bootCloseupPage, connectGame, failHard, sleep } from '../../../scripts/lib/sdf-closeup-stage.mjs';
import { waitForLoader } from '../../../scripts/lib/wait-loader.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const VITE = Number(process.argv[2] ?? 5397);
const CDP = Number(process.argv[3] ?? 9397);
const ROUNDS = Number(process.env.COST_ROUNDS ?? 40);
const FRAMES = Number(process.env.COST_FRAMES ?? 6);
const DIST = Number(process.env.COST_DIST ?? 0.7);
const QUERY = process.env.COST_QUERY ?? 'frozen=1&vhs=off&fleshnet=1&fleshshader=1';
const MODES = [['old', 46], ['plain', 50], ['network', 0]];

const { send, evaluate } = await connectGame({ vite: VITE, cdp: CDP, width: 1280, height: 800 });
await bootCloseupPage({ send, evaluate, url: `http://localhost:${VITE}/sdf-game.html?${QUERY}` });
await waitForLoader(evaluate, { fail: failHard });
let crowd = 'pending';
for (let i = 0; i < 1200 && crowd !== 'ready' && crowd !== 'failed'; i++) {
  crowd = await evaluate('__sdfGame.warmBackground().crowd');
  if (crowd !== 'ready') await sleep(1000);
}
if (crowd !== 'ready') failHard(`the crowd program is ${crowd}`);
await applyShipDefaults(evaluate);
await evaluate(`(() => { __sdfGame.setFieldStyle('off'); __sdfGame.setLightClockFrozen(true); __sdfGame.setLightTime(0); __sdfGame.setDemoHold(true); __sdfGame.setProbeBlend(1); __sdfGame.setProbeFall(1); window.__stillShots = 30; window.__stillSeed = 79; window.__stillSpread = 0.32; return 1; })()`);
await evaluate(readFileSync(join(HERE, 'prelude-close.js'), 'utf8'));
const still = await evaluate('window.__still');
await evaluate(`(async () => { __sdfGame.placePlayer({ x: ${still.body[0]}, z: ${still.body[2] + DIST}, yaw: 0, pitch: -0.3 }); __sdfGame.step(12); await __sdfGame.resolveGpu(); await __sdfGame.passTimings(); return 1; })()`, 300_000);

const by = {};
for (let r = 0; r < ROUNDS; r++) {
  for (let k = 0; k < MODES.length; k++) {
    const [name, mode] = MODES[(k + r) % MODES.length];
    const res = await evaluate(`(async () => {
      __sdfGame.setMarchDebugMode(${mode}); __sdfGame.step(3); await __sdfGame.resolveGpu(); await __sdfGame.passTimings();
      for (let i = 0; i < ${FRAMES}; i++) { __sdfGame.step(1); await __sdfGame.resolveGpu(); }
      const t = await __sdfGame.passTimings();
      return { installed: t.installed, samples: t.samples.map((s) => [s.label, s.ms]) };
    })()`, 300_000);
    if (!res.installed) failHard('per-pass GPU timestamps are not available in this browser');
    for (const [label, ms] of res.samples) ((by[label] ??= {})[name] ??= []).push(ms);
  }
}
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const q = (a, f) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * f))]; };
console.log(`${ROUNDS} rounds x ${FRAMES} frames a mode, the eye ${DIST} m from the body, ${still.landed} wounds`);
console.log('pass'.padEnd(34), MODES.map(([n]) => n.padStart(22)).join(''), '   plain-old  net-plain');
for (const [label, m] of Object.entries(by).sort()) {
  if (!MODES.every(([n]) => m[n]?.length)) continue;
  const v = MODES.map(([n]) => med(m[n]));
  if (Math.max(...v) < 0.05) continue;
  console.log(label.slice(0, 33).padEnd(34), MODES.map(([n], i) => `${v[i].toFixed(3)} (${q(m[n], 0.25).toFixed(2)}-${q(m[n], 0.75).toFixed(2)})`.padStart(22)).join(''),
    `   ${(v[1] - v[0]).toFixed(3).padStart(8)}  ${(v[2] - v[1]).toFixed(3).padStart(8)}`);
}
process.exit(0);
