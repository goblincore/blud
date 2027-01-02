// scripts/wound-look-moving.mjs - the same wounds photographed as the body moves, the camera keeping its place to it.
//   LAB_VITE_PORT=.. LAB_CDP_PORT=.. node scripts/wound-look-moving.mjs <out> <who> <look> [metres] [extra query]
// Writes <who>-move-<n>--<look>[-tag].png: 0 is the body as it was shot, the rest every 12 frames of its own walk.
import { mkdirSync, writeFileSync } from 'node:fs';
import { openGame } from './lib/cdp-game.mjs';
const [OUT, who = 'zombie', look = 'mixed', dist = '1.2', extra = ''] = process.argv.slice(2);
mkdirSync(OUT, { recursive: true });
const game = await openGame(process.env.LAB_VITE_PORT, process.env.LAB_CDP_PORT, { width: 800, height: 700 });
await game.boot(`level=arena&spawn=${who}&vhs=off&seed=7&smear=0&god=1&woundlook=${look}${extra ? '&' + extra : ''}`);
for (let i = 0; i < (who === 'juggernaut' ? 12 : 80) && !(await game.ev('!!window.__dream?.crowdLooks?.length && __sdfGame.actorList().length')); i++) await game.sleep(250);
await game.sleep(1000);
console.log(who, JSON.stringify(await game.ev(`(() => { const g = __sdfGame; g.freeze(true); g.setViewModelVisible(false); g.setReticleVisible?.(false); g.setBleed?.(false);
  document.querySelectorAll("body > *:not(canvas):not(script)").forEach(e => { if (!e.querySelector("canvas")) e.style.display = "none"; });
  const a = g.actorList()[0], p = g.pose(), dx = p.pos[0] - a.pos[0], dz = p.pos[2] - a.pos[2], l = Math.hypot(dx, dz), f = window.__f = [dx / l, dz / l], out = [];
  let n = 0; for (const [part, u, v, kind] of ${process.env.SHOTS ?? "[['torso', -0.06, 0.14, 'splash'], ['armL', 0, 0, 'pellet'], ['armR', 0, 0, 'pellet']]"}) {
    const c = g.woundTarget(a.id, part); if (!c) { out.push(part + ' none'); continue; }
    const t = [c[0] - f[1] * u, c[1] + v, c[2] + f[0] * u]; out.push([part, kind, !!g.shootWound([t[0] + f[0] * 1.2, t[1], t[2] + f[1] * 1.2], [-f[0], 0, -f[1]], kind, ++n)]); }
  window.__look = () => { const a = g.actorList()[0], at = g.woundTarget(a.id, 'torso'), y = a.yaw ?? 0, d = ${dist}; const q = g.pose();
    const e = [at[0] + __f[0] * d, at[2] + __f[1] * d]; g.setPose(e[0], e[1], Math.atan2(at[0] - e[0], -(at[2] - e[1])), Math.atan2(at[1] - 1.62, d)); };
  g.freeze(false); g.step(50, 1 / 60); g.freeze(true); __look(); g.step(2, 1 / 60); return { out, wounds: g.actorWounds(a.id).length, keys: Object.keys(a) }; })()`)));
await game.sleep(200);
for (let n = 0; n < 7; n++) {
  if (n) { await game.ev('__sdfGame.freeze(false); __sdfGame.step(12, 1 / 60); __look(); __sdfGame.step(1, 1 / 60); __sdfGame.freeze(true); __look(); __sdfGame.step(1, 1/60); 1'); await game.sleep(80); }
  writeFileSync(`${OUT}/${who}-move-${n}--${look}.png`, await game.shot());
}
const bad = game.events().filter(e => e.type === 'exception' || (/error/.test(e.type) && /webgpu|wgsl|pipeline|shader|validation/i.test(e.text)));
if (bad.length) console.log('GPU/EXCEPTION', JSON.stringify(bad.slice(0, 3)).slice(0, 900));
game.close(); process.exit();
