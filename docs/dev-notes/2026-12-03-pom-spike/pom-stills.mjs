// docs/dev-notes/2026-12-03-pom-spike/pom-stills.mjs
//
// POM SPIKE STILLS AND COST (2026-12-03). The test arena, one enemy frozen from boot (?frozen=1, so every boot has the
// same pose), booted once per VARIANT (the flag is compile-time: a page per mode), the camera put at each STAND round
// the enemy's facing line, a still and the cost at each.
//
//   export LAB_VITE_PORT=5431 LAB_CDP_PORT=9431 LAB_TMP=.lab-tmp; . scripts/lab-servers.sh; trap lab_servers_down EXIT; lab_servers_up
//   node docs/dev-notes/2026-12-03-pom-spike/pom-stills.mjs 5431 9431 <out dir> [character] [variants]
//
// variants: `;`-separated query strings, default `;pom;pom=flat` (off, carve, flat). Per variant and stand it writes
// <out>/<stand>-<label>.png and one JSON line: REPS x timeDraws(60) (median ms of fenced still frames, CPU + GPU,
// load-sensitive) and the march pass's median GPU ms over those frames (the pass timestamps, gpu-pass-timing.ts).
// ROUNDS (env, default 1) repeats the variants interleaved, so the costs share the machine's load.
import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { connectGame, sleep } from '../../../scripts/lib/sdf-closeup-stage.mjs';

const [vite, cdp, OUT, WHO = 'zombie', VARS = ';pom;pom=flat'] = process.argv.slice(2);
const VITE = Number(vite), CDP = Number(cdp);
const VARIANTS = VARS.split(';');
const ROUNDS = Number(process.env.ROUNDS ?? 1), REPS = Number(process.env.REPS ?? 3);
const W = Number(process.env.W ?? 960), H = Number(process.env.H ?? 720);
const deg = Math.PI / 180;
/** [distance m, turn from the facing line, aim height m, tag]. grazing: 70 degrees round, so the chest is seen
 *  at a graze and its flank is the outline; edge: 0.7 m from the side, the outline large. */
const STANDS = (process.env.STANDS ? JSON.parse(process.env.STANDS) : [
  [1.6, 0, 1.15, 'front'], [1.6, 90 * deg, 1.15, 'side'], [1.2, 70 * deg, 1.2, 'grazing'], [0.7, 90 * deg, 1.2, 'edge'], [4.0, 0, 1.0, 'far'],
]);
mkdirSync(OUT, { recursive: true });
/** A file-safe label: a pomatlas path becomes `painted`. */
const label = (q) => q ? q.replace(/pomatlas=[^&]*/, 'painted').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') : 'off';
const log = (o) => { console.log(JSON.stringify(o)); appendFileSync(`${OUT}/results.jsonl`, JSON.stringify(o) + '\n'); };

const { send, evaluate } = await connectGame({ vite: VITE, cdp: CDP, width: W, height: H });
for (let round = 0; round < ROUNDS; round++) for (const q of VARIANTS) {
  await send('Page.navigate', { url: `http://localhost:${VITE}/sdf-game.html?level=arena&spawn=${WHO}&vhs=off&frozen=1${q ? '&' + q : ''}` });
  for (let i = 0; ; i++) {
    await sleep(500);
    const phase = await evaluate('window.__warmGate?.phase ?? "pending"').catch(() => 'pending');
    if (phase === 'ready') break;
    if (i > 600) throw new Error('the game never reached the warm gate');
  }
  for (let i = 0; i < 240 && !(await evaluate('__sdfGame.zombies().length')); i++) await sleep(500);
  await sleep(2500);
  await evaluate('__sdfGame.setViewModelVisible?.(false); 1');
  for (const [d, turn, aimY, tag] of STANDS) {
    const where = await evaluate(`(() => {
      __sdfGame.freeze(true);
      const z = __sdfGame.zombies()[0], p = __sdfGame.pose();
      window.__face = window.__face ?? (() => { const dx = p.pos[0] - z.pos[0], dz = p.pos[2] - z.pos[2], l = Math.hypot(dx, dz) || 1; return { x: dx / l, z: dz / l }; })();
      const c = Math.cos(${turn}), s = Math.sin(${turn}), fx = window.__face.x * c - window.__face.z * s, fz = window.__face.x * s + window.__face.z * c;
      const ex = z.pos[0] + fx * ${d}, ez = z.pos[2] + fz * ${d};
      const dx = z.pos[0] - ex, dz = z.pos[2] - ez;
      __sdfGame.setPose(ex, ez, Math.atan2(dx, -dz), Math.atan2(${aimY} - 1.62, Math.hypot(dx, dz)), 0);
      return { enemy: z.pos.map(v => +v.toFixed(3)), eye: [+ex.toFixed(3), +ez.toFixed(3)] };
    })()`);
    await sleep(1500);
    if (round === 0) writeFileSync(`${OUT}/${tag}-${label(q)}.png`, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
    const draws = [], march = [];
    for (let i = 0; i < REPS; i++) {
      await evaluate('__sdfGame.passTimings()');
      draws.push(+(await evaluate('__sdfGame.timeDraws(60)')).toFixed(2));
      march.push(await evaluate(`__sdfGame.passTimings().then((p) => { const m = p.samples.filter((s) => s.label === 'sdf:march').map((s) => s.ms).sort((a, b) => a - b); return m.length ? +m[m.length >> 1].toFixed(3) : null; })`));
    }
    log({ round, variant: label(q), stand: tag, ...where, drawMs: draws, marchMs: march });
  }
}
process.exit(0);
