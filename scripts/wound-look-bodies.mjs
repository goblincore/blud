// scripts/wound-look-bodies.mjs - the same wounds on a corpse and on a body drawn as a mesh, each beside the march.
//   LAB_VITE_PORT=.. LAB_CDP_PORT=.. node scripts/wound-look-bodies.mjs <out dir> <zombie|imp|soldier> <look> <dead|living>
import { mkdirSync, writeFileSync } from 'node:fs';
import { openGame } from './lib/cdp-game.mjs';
const [OUT, who = 'zombie', look = 'mixed', state = 'dead'] = process.argv.slice(2);
mkdirSync(OUT, { recursive: true });
const game = await openGame(process.env.LAB_VITE_PORT, process.env.LAB_CDP_PORT, { width: 800, height: 700 });
await game.boot(`level=arena&spawn=${who}&vhs=off&seed=7&smear=0&woundlook=${look}&crownage=1.5&${state === 'dead' ? 'meshcorpse=1' : 'livemesh=1&frozen=1'}`);
for (let i = 0; i < 80 && !(await game.ev('!!window.__dream?.crowdLooks?.length && __sdfGame.actorList().length')); i++) await game.sleep(250);
// The mesh shaders are only built once the crowd's have been, and the first build after a shader edit is slow.
let warm; for (let i = 0; i < 1000; i++) { warm = await game.ev('__sdfGame.warmBackground().crowd'); if (warm === 'ready' || warm === 'failed') break; await game.sleep(250); }
console.log('crowd shaders', warm);
const out = await game.ev(`(async () => { const g = __sdfGame, nap = ms => new Promise(r => setTimeout(r, ms)); g.freeze(true); g.setViewModelVisible(false); g.setReticleVisible?.(false); g.setBleed?.(false);
  document.querySelectorAll("body > *:not(canvas):not(script)").forEach(e => { if (!e.querySelector("canvas")) e.style.display = "none"; });
  const a = g.actorList()[0], p = g.pose(), dx = p.pos[0] - a.pos[0], dz = p.pos[2] - a.pos[2], l = Math.hypot(dx, dz), f = [dx / l, dz / l];
  // A corpse is shot where it lies, from above, so its wounds are on top however it fell.
  const dead = ${state === 'dead'};
  if (dead) { g.collapseActor(a.id); g.freeze(false); for (let i = 0; i < 200; i++) { g.step(1, 1 / 60); if (i % 20 === 0) await nap(5); } g.freeze(true); }
  const c = g.woundTarget(a.id, 'torso');
  for (const [u, v, kind] of [[-0.05, 0.1, 'splash'], [0.08, -0.06, 'pellet'], [-0.06, -0.12, 'pellet']]) {
    const t = dead ? [c[0] + u, c[1], c[2] + v] : [c[0] - f[1] * u, c[1] + v, c[2] + f[0] * u], o = dead ? [t[0], c[1] + 1, t[2]] : [t[0] + f[0] * 1.2, t[1], t[2] + f[1] * 1.2];
    g.shootWound(o, dead ? [0, -1, 0] : [-f[0], 0, -f[1]], kind, 1 + Math.round(u * 100 + v * 1000)); }
  const look = (d) => { const w = g.actorWounds(a.id), at = w[0].pos, k = f, e = [at[0] + k[0] * d, at[2] + k[1] * d]; g.setPose(e[0], e[1], Math.atan2(at[0] - e[0], -(at[2] - e[1])), Math.atan2(at[1] - 1.62, d)); };
  ${state === 'dead' ? `look(0.45);`
    : `g.setLiveCrowd(0); g.setLiveMix(false); look(0.6);`}
  const T = performance.now(); let s = null; while (performance.now() - T < 45000) { g.step(1, 1 / 60); await nap(8); s = g.corpseMeshes(); if (${state === 'dead' ? 's.meshes.length' : 's.living?.showing.length'}) break; }
  for (let i = 0; i < 20; i++) { g.step(1, 1 / 60); await nap(8); }
  window.__meshes = on => { ${state === 'dead' ? 'g.setCorpseMeshes(on)' : 'g.showLiveMeshes(on)'}; }; return { ms: Math.round(performance.now() - T), refused: s?.refused, off: s?.off, meshes: s?.meshes, living: s?.living, tri: s?.triangles }; })()`);
console.log(who, look, state, JSON.stringify(out));
writeFileSync(`${OUT}/${who}-${state}-mesh--${look}.png`, await game.shot());
await game.ev('__meshes(false); __sdfGame.step(6, 1/60)'); await game.sleep(600);
writeFileSync(`${OUT}/${who}-${state}-march--${look}.png`, await game.shot());
const bad = game.events().filter(e => e.type === 'exception' || (/error/.test(e.type) && /webgpu|wgsl|pipeline|shader|validation/i.test(e.text)));
if (bad.length) console.log('GPU/EXCEPTION', JSON.stringify(bad.slice(0, 3)).slice(0, 900));
game.close(); process.exit();
