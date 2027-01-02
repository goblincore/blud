// scripts/wound-look-cost.mjs - what each wound look costs: the same wounds, the looks taken in turn on one page.
//   LAB_VITE_PORT=.. LAB_CDP_PORT=.. node scripts/wound-look-cost.mjs [zombie|imp|soldier] [splash|pellets] [rounds]
// Two measures: the march's GPU time (only as good as the machine is quiet) and its step and wound-row counts, which
// are the same on any machine. 'no flag' is a page without ?woundlook, for what compiling the looks in costs by itself.
import { openGame } from './lib/cdp-game.mjs';
const [who = 'zombie', kind = 'splash', rounds = '4'] = process.argv.slice(2);
const LOOKS = ['today', 'torn', 'burst', 'gash', 'mixed'], STANDS = [0.55, 1.2, 3];
const SHOTS = kind === 'splash' ? [[-0.04, 0.12, 'splash']] : [[-0.1, 0.14, 'pellet'], [0.07, 0.17, 'pellet'], [-0.02, 0.02, 'pellet'], [0.1, -0.03, 'pellet'], [-0.11, -0.09, 'pellet']];
const game = await openGame(process.env.LAB_VITE_PORT, process.env.LAB_CDP_PORT, { width: 1280, height: 720 });
const med = v => [...v].sort((a, b) => a - b)[v.length >> 1], rows = {};
for (const flag of ['&woundlook=today', '']) {
  await game.boot(`level=arena&spawn=${who}&vhs=off&frozen=1&seed=7&crownage=1.5&smear=0&gputime=1${flag}`);
  for (let i = 0; i < 80 && !(await game.ev('!!window.__dream?.crowdLooks?.length && __sdfGame.actorList().length')); i++) await game.sleep(250);
  await game.sleep(1000);
  await game.ev(`(() => { const g = __sdfGame, a = g.actorList()[0], p = g.pose(), dx = p.pos[0] - a.pos[0], dz = p.pos[2] - a.pos[2], l = Math.hypot(dx, dz), f = window.__f = [dx / l, dz / l], c = window.__c = g.woundTarget(a.id, 'torso');
    g.freeze(true); g.setViewModelVisible(false); g.setBleed?.(false); g.installDebugProbe();
    ${JSON.stringify(SHOTS)}.forEach(([u, v, k], i) => { const t = [c[0] - f[1] * u, c[1] + v, c[2] + f[0] * u]; g.shootWound([t[0] + f[0] * 1.2, t[1], t[2] + f[1] * 1.2], [-f[0], 0, -f[1]], k, i + 1); }); return 1; })()`);
  for (const d of STANDS) {
    await game.ev(`__sdfGame.setPose(__c[0] + __f[0] * ${d}, __c[2] + __f[1] * ${d}, Math.atan2(-__f[0], __f[1]), Math.atan2(__c[1] - 1.62, ${d})); __sdfGame.step(4, 1 / 60); 1`);
    for (let r = 0; r < Number(rounds); r++) for (const l of flag ? LOOKS : ['no flag']) {
      if (flag) await game.ev(`__sdfGame.setWoundLook('${l}'); __sdfGame.step(2, 1 / 60); 1`);
      const row = (rows[`${d} ${l}`] ??= { ms: [] });
      const m = await game.measure(3); row.ms.push(m.marchMs); (row.gpu ??= []).push(m.gpuSpanMs);
      if (r) continue;
      await game.ev('__sdfGame.setMarchDebugMode(13)'); await game.ev('__sdfGameDebug.readMarchTarget().then(() => 1)');
      Object.assign(row, await game.ev(`(async () => { const r = await __sdfGameDebug.readMarchTarget(), t = new Float32Array(Uint8Array.from(atob(r.rgba32f), c => c.charCodeAt(0)).buffer); let steps = 0, folds = 0, px = 0;
        for (let i = 0; i < r.w * r.h; i++) { let b = t[i * 4 + 2]; if (!(b >= 0.5)) continue; px++; if (b >= 3000) b -= 3000; else if (b >= 2000) b -= 2000; else if (b >= 1000) b -= 1000; steps += b; folds += t[i * 4 + 1]; } return { steps, folds, px }; })()`));
      await game.ev('__sdfGame.setMarchDebugMode(0); __sdfGame.step(1, 1 / 60); 1');
    }
  }
}
console.log(`${who}, ${kind}: metres, look, march ms (median of ${rounds}, min), against today; steps and wound rows against today`);
for (const d of STANDS) { const t = rows[`${d} today`]; for (const l of [...LOOKS, 'no flag']) { const r = rows[`${d} ${l}`], pc = (a, b) => `${a >= b ? '+' : ''}${((a / b - 1) * 100).toFixed(0)}%`;
  console.log(`${d}\t${l.padEnd(8)}${med(r.ms).toFixed(2)} (${Math.min(...r.ms).toFixed(2)})\t${(med(r.ms) - med(t.ms)).toFixed(2)}\tall passes ${med(r.gpu).toFixed(1)}\tsteps ${pc(r.steps, t.steps)}\trows ${pc(r.folds, t.folds)}\tpixels ${r.px}`); } }
game.close(); process.exit();
