// What the old-camera filter costs the GPU, pass by pass, in the arena. Looks take turns, so a busy machine hits them alike.
//   . scripts/lab-servers.sh; lab_servers_up; node scripts/camera-look-cost.mjs
import { openGame } from './lib/cdp-game.mjs';

const LOOKS = (process.env.LOOKS ?? 'plain;vhs+plain;comb;lag;comet;ghost;skew;smear;bloom;exposure;tube;ccd;field;mix;broken').split(';');
const ROUNDS = Number(process.env.ROUNDS ?? 25);
const game = await openGame(process.env.LAB_VITE_PORT, process.env.LAB_CDP_PORT, { width: 960, height: 600 });
await game.boot('level=arena&spawn=zombie&seed=7&frozen=1&god=1');
await game.ev('__sdfGame.setPose(0, -4, 0, 0); __sdfGame.step(30, 1 / 60)');
const seen = Object.fromEntries(LOOKS.map(l => [l, { post: [], frame: [] }]));
let t = 1;
for (let round = -2; round < ROUNDS; round++) for (const look of LOOKS) {
  const vhs = look.startsWith('vhs+'), name = look.replace('vhs+', '');
  await game.ev(`__sdfGame.setVhs(${vhs ? "'blud'" : 'null'}); __sdfGame.setCamera(${name === 'plain' ? 'null' : `'${name}'`})`);
  // Turning, so the plate does its long walk, and a few frames in, so every pass has something to read.
  for (let i = 0; i < 3; i++) await game.ev(`__sdfGame.pinPostClock(${t += 1 / 60}); __sdfGame.setPose(0, -4, ${(t * 3.5) % 6.28}, 0); __sdfGame.step(1, 1 / 60)`);
  await game.ev('__sdfGame.setPose(0, -4, 0, 0); __sdfGame.passTimings()');
  await game.ev(`__sdfGame.pinPostClock(${t += 1 / 60}); __sdfGame.timeDraws(1)`);
  const samples = ((await game.ev('__sdfGame.passTimings()'))?.samples ?? []).filter(s => s.start !== undefined && s.end !== undefined);
  if (!samples.length || round < 0) continue;
  // Charged by completion order, as scripts/lib/cdp-game.mjs measure() explains.
  samples.sort((a, b) => a.end - b.end);
  let at = Math.min(...samples.map(s => s.start)), post = 0;
  const from = at;
  for (const s of samples) {
    const spent = Math.max(0, s.end - Math.max(at, s.start));
    if (/^post:(camera|vhs|blend|smear|blit)/.test(s.label)) post += spent;
    at = Math.max(at, s.end);
  }
  seen[look].post.push(post); seen[look].frame.push(at - from);
}
const q = (v, f) => [...v].sort((a, b) => a - b)[Math.floor((v.length - 1) * f)];
console.log('look'.padEnd(12), 'post ms (median, quartiles)   frame ms (median)');
for (const [look, v] of Object.entries(seen)) {
  console.log(look.padEnd(12), q(v.post, 0.5)?.toFixed(2), `(${q(v.post, 0.25)?.toFixed(2)}-${q(v.post, 0.75)?.toFixed(2)})`.padEnd(14), '      ', q(v.frame, 0.5)?.toFixed(2));
}
if (game.errors().length) console.error(game.errors().slice(0, 3));
game.close();
process.exit(0);
