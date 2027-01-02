// scripts/wound-look-capture.mjs - close photographs of wounds on a frozen arena enemy, the same rays on every boot.
//
//   export LAB_VITE_PORT=5471 LAB_CDP_PORT=9471; . scripts/lab-servers.sh; trap lab_servers_down EXIT; lab_servers_up
//   node scripts/wound-look-capture.mjs <out dir> [sets] [who] [looks]
//
// sets   comma list of SETS below (default torso,head,limb). who: zombie,imp,soldier. looks: page queries split by ';'
//        ('' = the page's defaults), one boot each; names come from the query.
// Every wound age is pinned (?crownage, ?sawage), or a frozen body's crowns have no height. MEASURE=1 adds march timings.
import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { openGame } from './lib/cdp-game.mjs';

const [OUT, setArg = 'torso,head,limb', whoArg = 'zombie', lookArg = ''] = process.argv.slice(2);
mkdirSync(OUT, { recursive: true });
const GPU = /webgpu|wgsl|pipeline|shader|validation|device (was )?lost|uncaptured/i;

/** part: what the ray aims at. [lateral m, up m, kind] from the part's centre; `turn`: where the shooter stands, degrees
 *  from the front; views: [distance m, turn degrees, tag]. */
const SETS = {
  torso: { part: 'torso', shots: [[-0.04, 0.12, 'splash']], views: [[0.55, 0, 'front'], [0.6, 55, 'side']] },
  pellets: { part: 'torso', shots: [[-0.1, 0.14, 'pellet'], [0.07, 0.17, 'pellet'], [-0.02, 0.02, 'pellet'], [0.1, -0.03, 'pellet'], [-0.11, -0.09, 'pellet']], views: [[0.65, 0, 'front'], [0.65, 50, 'side']] },
  slug: { part: 'torso', shots: [[0, 0.02, 'slug']], views: [[0.8, 0, 'front'], [0.8, 50, 'side']] },
  head: { part: 'head', shots: [[0.0, 0.0, 'splash']], views: [[0.5, 0, 'front'], [0.5, 35, 'side']] },
  headpellets: { part: 'head', shots: [[0.0, 0.0, 'pellet'], [0.05, 0.07, 'pellet'], [-0.045, -0.05, 'pellet']], views: [[0.5, 0, 'front'], [0.5, 35, 'side']] },
  limb: { part: 'legL', shots: [[0, 0.12, 'pellet'], [0.02, -0.1, 'pellet']], views: [[0.7, 0, 'front'], [0.7, 60, 'side']] },
  arm: { part: 'armL', shots: [[0, 0.05, 'splash']], views: [[0.6, 0, 'front'], [0.6, 60, 'side']] },
  flail: { part: 'torso', shots: [[-0.06, 0.1, 'flail']], views: [[0.6, 15, 'front'], [0.6, 55, 'side']] },
  blast: { part: 'torso', shots: [[-0.06, 0.1, 'blast']], views: [[0.7, 15, 'front'], [0.7, 55, 'side']] },
  // The real saw, held and dragged on the chest (the bar's own path, not a stamp).
  saw: { part: 'torso', saw: true, shots: [], views: [[0.6, 0, 'front'], [0.6, 50, 'side']] },
  // One set of wounds from further and further back: a wound must not change as you step away.
  far: { part: 'torso', shots: [[-0.04, 0.12, 'splash'], [0.1, -0.08, 'pellet']], views: [0.6, 1, 1.5, 2, 2.3, 3, 4].map(d => [d, 0, `${d}m`]) },
  farhead: { part: 'head', shots: [[0.0, 0.0, 'splash']], views: [0.6, 1.5, 3].map(d => [d, 20, `${d}m`]) },
  farsaw: { part: 'torso', saw: true, shots: [], views: [0.6, 1.5, 3].map(d => [d, 0, `${d}m`]) },
  // ONE ray, a fresh body each time: what differs between ten pictures is the wound alone.
  ten: { part: 'torso', repeat: Number(process.env.TIMES ?? 10), shots: [[-0.06, 0.1, 'splash']], views: [[0.5, 15, 'front']] },
  tenpellet: { part: 'torso', repeat: Number(process.env.TIMES ?? 10), shots: [[-0.06, 0.1, 'pellet']], views: [[0.4, 15, 'front']] },
};

const game = await openGame(process.env.LAB_VITE_PORT ?? '5471', process.env.LAB_CDP_PORT ?? '9471', { width: 800, height: 700 });
const HELP = `window.__wl = (() => { const g = __sdfGame; let face = null;
  const actor = () => g.actorList()[0];
  // The side the body shows the player at spawn is its front.
  const front = () => { if (face) return face; const a = actor(), p = g.pose(), dx = p.pos[0] - a.pos[0], dz = p.pos[2] - a.pos[2], l = Math.hypot(dx, dz); return face = [dx / l, dz / l]; };
  const turned = (deg) => { const f = front(), t = deg * Math.PI / 180, c = Math.cos(t), s = Math.sin(t); return [f[0] * c - f[1] * s, f[0] * s + f[1] * c]; };
  const centre = (part) => g.woundTarget(actor().id, part);
  return { actor, front, turned, centre, reset: () => { face = null; },
    shoot(part, lat, up, kind) { const c = centre(part), f = front(), t = [c[0] - f[1] * lat, c[1] + up, c[2] + f[0] * lat], o = [t[0] + f[0] * 1.2, t[1], t[2] + f[1] * 1.2];
      return g.shootWound(o, [-f[0], 0, -f[1]], kind, window.__shotId = (window.__shotId ?? 0) + 1); },
    look(at, d, deg) { const f = turned(deg), e = [at[0] + f[0] * d, at[2] + f[1] * d]; g.setPose(e[0], e[1], Math.atan2(at[0] - e[0], -(at[2] - e[1])), Math.atan2(at[1] - 1.62, d)); } }; })(); 1`;
const settle = () => game.ev('__sdfGame.step(4, 1/60)').then(() => game.sleep(150));

for (const look of lookArg.split(';')) for (const who of whoArg.split(',')) {
  const name = look ? look.replace(/[^a-z0-9]+/gi, '-') : 'today';
  await game.boot(`level=arena&spawn=${who}&vhs=off&frozen=1&seed=7&crownage=1.5&sawage=0.6&smear=0&sawslice=0${look ? '&' + look : ''}${process.env.QUERY ? '&' + process.env.QUERY : ''}`);
  for (let i = 0; i < 60 && !(await game.ev('__sdfGame.actorList().length')); i++) await game.sleep(500);
  await game.ev('__sdfGame.freeze(true); __sdfGame.setViewModelVisible?.(false); __sdfGame.setSmear?.(0); __sdfGame.setReticleVisible?.(false); __sdfGame.setBleed?.(false); document.querySelectorAll("body > *:not(canvas):not(script)").forEach(e => { if (!e.querySelector("canvas")) e.style.display = "none"; }); 1');
  await game.ev(HELP);
  // The skins arrive after the body.
  for (let i = 0; i < 80 && !look.includes('enemySkins=original') && !(await game.ev('!!window.__dream?.crowdLooks?.length')); i++) await game.sleep(250);
  await game.sleep(Number(process.env.WARM ?? 1500));
  for (const key of setArg.split(',')) {
    const set = SETS[key];
    for (let rep = 0; rep < (set.repeat ?? 1); rep++) {
      await game.ev('__sdfGame.arena(0)'); await game.sleep(300); await game.ev('__sdfGame.freeze(true); 1'); await settle();
      const hits = [];
      for (const [lat, up, kind] of set.shots) hits.push(await game.ev(`__wl.shoot('${set.part}', ${lat}, ${up}, '${kind}')`));
      if (set.saw) hits.push(await game.ev(`(async () => { const g = __sdfGame, c = __wl.centre('torso'), at = [c[0], c[1] + 0.12, c[2]];
        g.selectSlot('chainsaw'); g.setFreeAim(true); __wl.look(at, 0.75, 0); g.step(90, 1 / 60); g.setAimPoint(0, -0.2); g.step(3, 1 / 60); g.sawPress();
        for (let i = 0; i < 45; i++) { g.setAimPoint(0.004 * i, -0.2 + 0.006 * i); g.step(1, 1 / 60); }
        g.sawRelease(); g.step(30, 1 / 60); g.setAimPoint(0, 0); g.setFreeAim(false); g.setViewModelVisible(false);
        return g.actorWounds(__wl.actor().id).at(-1)?.pos ?? null; })()`));
      const ok = hits.filter(Boolean);
      if (!ok.length) { console.log(`MISS ${who} ${key}`); continue; }
      const at = [0, 1, 2].map(k => ok.reduce((s, h) => s + h[k], 0) / ok.length);
      for (const [d, turn, tag] of set.views) {
        await game.ev(`__wl.look(${JSON.stringify(at)}, ${d}, ${turn}); 1`);
        // LIVE=today,torn,...: the same wounds, seen under each look in turn (?woundlook pages).
        for (const live of (process.env.LIVE ?? '').split(',')) {
          if (live) await game.ev(`__sdfGame.setWoundLook('${live}')`);
          await settle();
          const as = live || name;
          writeFileSync(`${OUT}/${who}-${key}${set.repeat ? rep : ''}-${tag}--${as}.png`, await game.shot());
          if (process.env.MEASURE) { const m = await game.measure(9); appendFileSync(`${OUT}/cost.jsonl`, JSON.stringify({ who, key, tag, look: as, ...m }) + '\n'); }
        }
      }
      console.log(`${who} ${key}${set.repeat ? rep : ''} ${name}: ${ok.length}/${hits.length}`);
    }
  }
  const bad = game.events().filter(e => e.type === 'exception' || (/error|warning/.test(e.type) && GPU.test(e.text)));
  if (bad.length) { console.log('GPU/EXCEPTION', JSON.stringify(bad.slice(0, 4))); process.exitCode = 1; }
}
game.close();
process.exit();
