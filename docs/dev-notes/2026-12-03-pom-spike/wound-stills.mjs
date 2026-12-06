// docs/dev-notes/2026-12-03-pom-spike/wound-stills.mjs
//
// POM SPIKE, WOUNDS (2026-12-03): the arena enemy frozen from boot (?frozen=1), three craters stamped on its chest from
// the front with __sdfGame.stampWoundAt (two slugs, one pellet; the same rays every boot, so the same craters), then a
// still and the march pass's cost at each STAND. One boot per variant (the flag is compile-time).
//
//   export LAB_VITE_PORT=5431 LAB_CDP_PORT=9431 LAB_TMP=.lab-tmp; . scripts/lab-servers.sh; trap lab_servers_down EXIT; lab_servers_up
//   node docs/dev-notes/2026-12-03-pom-spike/wound-stills.mjs 5431 9431 <out dir> [character] [variants]
//
// STANDS (env, JSON [[distance m, turn degrees, aim height m, tag], ...]) replaces the stands.
// CENSUS=1 adds the march's cost census per stand (machine-independent counts).
// variants default `;pom=wound` (and `;crown;crown&pom=wound` for the crown spike). 'profile' is the outline stand. ROUNDS (env) repeats them interleaved; stills are written in round 0.
import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { connectGame, sleep } from '../../../scripts/lib/sdf-closeup-stage.mjs';

const [vite, cdp, OUT, WHO = 'zombie', VARS = ';pom=wound'] = process.argv.slice(2);
const VITE = Number(vite), CDP = Number(cdp);
const VARIANTS = VARS.split(';');
const ROUNDS = Number(process.env.ROUNDS ?? 1), REPS = Number(process.env.REPS ?? 3);
const deg = Math.PI / 180;
const HEAD = process.env.TARGET === 'head';
/** [distance m, turn from the facing line, aim height m, tag]. */
const STANDS = process.env.STANDS ? JSON.parse(process.env.STANDS).map(([d, turnDeg, y, tag]) => [d, turnDeg * deg, y, tag]) : HEAD
  ? [[0.9, 0, 1.6, 'front'], [0.45, 0, 1.62, 'close'], [0.7, 45 * deg, 1.62, 'angled'], [0.8, 90 * deg, 1.62, 'profile'], [3.0, 0, 1.4, 'far']]
  : [[1.2, 0, 1.2, 'front'], [0.55, 0, 1.22, 'close'], [0.8, 50 * deg, 1.2, 'angled'], [1.0, 90 * deg, 1.2, 'profile'], [3.0, 0, 1.1, 'far']];
/** The craters: [lateral offset m (along the enemy's right), height m, kind], shot from 1.2 m in front. TARGET=head
 *  (env) shoots the head instead (three pellets: face, brow, cheek) and stands round the head. SHOTS (env, JSON) replaces
 *  the list, e.g. '[[0,1.22,"splash"]]' for the crown spike's splash round. */
const SHOTS = process.env.SHOTS ? JSON.parse(process.env.SHOTS)
  : HEAD ? [[0.0, 1.6, 'pellet'], [0.05, 1.68, 'pellet'], [-0.045, 1.56, 'pellet']]
  : [[0.0, 1.22, 'slug'], [0.09, 1.34, 'pellet'], [-0.08, 1.05, 'slug']];
mkdirSync(OUT, { recursive: true });
const label = (q) => q ? q.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') : 'off';
const log = (o) => { console.log(JSON.stringify(o)); appendFileSync(`${OUT}/results.jsonl`, JSON.stringify(o) + '\n'); };

const stand = (evaluate, d, turn, aimY) => evaluate(`(() => {
  __sdfGame.freeze(true);
  const z = __sdfGame.zombies()[0], p = __sdfGame.pose();
  window.__face = window.__face ?? (() => { const dx = p.pos[0] - z.pos[0], dz = p.pos[2] - z.pos[2], l = Math.hypot(dx, dz) || 1; return { x: dx / l, z: dz / l }; })();
  const c = Math.cos(${turn}), s = Math.sin(${turn}), fx = window.__face.x * c - window.__face.z * s, fz = window.__face.x * s + window.__face.z * c;
  const ex = z.pos[0] + fx * ${d}, ez = z.pos[2] + fz * ${d};
  const dx = z.pos[0] - ex, dz = z.pos[2] - ez;
  __sdfGame.setPose(ex, ez, Math.atan2(dx, -dz), Math.atan2(${aimY} - 1.62, Math.hypot(dx, dz)), 0);
  return { enemy: z.pos.map(v => +v.toFixed(3)), eye: [+ex.toFixed(3), +ez.toFixed(3)] };
})()`);

const { send, evaluate } = await connectGame({ vite: VITE, cdp: CDP, width: 960, height: 720 });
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
  if (process.env.CENSUS === '1') await evaluate('__sdfGame.installDebugProbe()');
  await stand(evaluate, 1.2, 0, 1.2);
  const hits = [];
  for (const [lat, y, kind] of SHOTS) {
    hits.push(await evaluate(`(() => {
      const z = __sdfGame.zombies()[0], f = window.__face;
      const ex = z.pos[0] + f.x * 1.2, ez = z.pos[2] + f.z * 1.2;
      // The enemy's right, seen from the front: the facing line turned 90 degrees.
      const tx = z.pos[0] - f.z * ${lat}, tz = z.pos[2] + f.x * ${lat};
      const dx = tx - ex, dy = ${y} - 1.62, dz = tz - ez, l = Math.hypot(dx, dy, dz);
      const h = __sdfGame.stampWoundAt(ex, 1.62, ez, dx / l, dy / l, dz / l, '${kind}');
      return h ? h.map(v => +v.toFixed(3)) : null;
    })()`));
  }
  await sleep(2000);
  for (const [d, turn, aimY, tag] of STANDS) {
    const where = await stand(evaluate, d, turn, aimY);
    await sleep(1500);
    if (round === 0) writeFileSync(`${OUT}/${tag}-${label(q)}.png`, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
    const march = [];
    for (let i = 0; i < REPS; i++) {
      await evaluate('__sdfGame.passTimings()');
      await evaluate('__sdfGame.timeDraws(60)');
      march.push(await evaluate(`__sdfGame.passTimings().then((p) => { const m = p.samples.filter((s) => s.label === 'sdf:march').map((s) => s.ms).sort((a, b) => a - b); return m.length ? +m[m.length >> 1].toFixed(3) : null; })`));
    }
    // CENSUS=1: the march's cost census at this stand, machine-independent (debug modes 13 = the walk, 14 = the
    // whole pixel; scripts/cut-cost.mjs): prims folded, wound rows folded and steps, summed over the march target.
    let census = null;
    if (process.env.CENSUS === '1') {
      census = {};
      for (const [mode, key] of [[13, 'walk'], [14, 'all']]) {
        await evaluate(`__sdfGame.setMarchDebugMode(${mode})`);
        await evaluate('__sdfGameDebug.readMarchTarget()');
        const r = await evaluate('__sdfGameDebug.readMarchTarget()');
        const t = new Float32Array(Uint8Array.from(Buffer.from(r.rgba32f, 'base64')).buffer);
        let prims = 0, rows = 0, steps = 0, px = 0, hits = 0;
        for (let i = 0; i < r.w * r.h; i++) {
          let b = t[i * 4 + 2];
          if (!(b >= 0.5)) continue;
          px++;
          if (b >= 3000) { hits++; b -= 3000; } else if (b >= 1000) { hits++; b -= 1000; }
          prims += t[i * 4]; rows += t[i * 4 + 1]; steps += b;
        }
        census[key] = { px, hits, prims: Math.round(prims), rows: Math.round(rows), steps: Math.round(steps) };
      }
      await evaluate('__sdfGame.setMarchDebugMode(0)');
    }
    // The wounds' live ages (the crown's rise and settle runs on them; a frozen enemy must still age its wounds).
    const ages = await evaluate(`(() => { const z = __sdfGame.zombies()[0]; const a = z && __sdfGame.zombie?.(z.id); return a ? a.woundList().map(w => +w.ageSec.toFixed(2)) : null; })()`).catch(() => null);
    log({ round, variant: label(q), stand: tag, hits, ...where, ages, marchMs: march, census });
  }
}
process.exit(0);
