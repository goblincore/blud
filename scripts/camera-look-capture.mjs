// The old-camera filter on show (src/lab/sdf-zombie/camera-look.ts): each artefact and each look against the plain
// picture, still and in motion, from hand-stepped frames so every version sees the same scene.
//
//   . scripts/lab-servers.sh; lab_servers_up; node scripts/camera-look-capture.mjs
//
// Env: OUT (folder), SCENES (pan,strafe,run,fireball,muzzle,still,ring), LOOKS (names as ?camera= takes them, `vhs+` in front
// for the tape as well, 'plain' for neither), VIEW (WxH), CLIP.
import { mkdirSync, writeFileSync } from 'node:fs';
import { openGame } from './lib/cdp-game.mjs';

const OUT = process.env.OUT ?? 'docs/dev-notes/2027-01-01-old-camera/shots';
const LOOKS = (process.env.LOOKS ?? 'plain;vhs+plain;lag;comet;ghost;comb;skew;smear;bloom;exposure;tube;ccd;field;mix;broken;vhs+mix').split(';');
const SCENES = (process.env.SCENES ?? 'still,pan,strafe,run,muzzle,fireball,ring').split(',');
const [width, height] = (process.env.VIEW ?? '960x600').split('x').map(Number);
mkdirSync(OUT, { recursive: true });
const game = await openGame(process.env.LAB_VITE_PORT, process.env.LAB_CDP_PORT, { width, height });
const { ev } = game;

// One frame: move, give the filter its clock, step the sim. All in the page, so a scene is one round trip a stretch.
const PAGE = `window.__cam = {
  t: 1, dt: 1 / 60,
  reset(look) {
    const vhs = look.startsWith('vhs+'), name = look.replace('vhs+', '');
    __sdfGame.setVhs(vhs ? 'blud' : null);
    __sdfGame.setCamera(name === 'plain' ? null : name);
  },
  run(n, move) {
    for (let i = 0; i < n; i++) {
      move?.(i);
      this.t += this.dt;
      __sdfGame.pinPostClock(this.t);
      __sdfGame.step(1, this.dt);
    }
  },
}; 1`;

const A = { x: 0, z: -4, yaw: 0 };
const pose = (x, z, yaw, pitch = 0) => `__sdfGame.setPose(${x}, ${z}, ${yaw}, ${pitch})`;
let booted = '';
async function boot(query) {
  if (booted === query) return;
  await game.boot(query);
  booted = query;
  await ev(PAGE);
  // The picture only: no HUD, no loading card.
  await ev(`document.head.append(Object.assign(document.createElement('style'), { textContent: '* { visibility: hidden !important } canvas { visibility: visible !important }' })); 1`);
  await ev('__sdfGame.step(1, 1/60)');
  console.log('booted', query);
}
async function shot(scene, look, tag) {
  writeFileSync(`${OUT}/${scene}-${look.replace(/[^\w+]/g, '_')}${tag ? `-${tag}` : ''}.png`, await game.shot());
}

const BASE = 'seed=7&frozen=1&god=1&autoaim=0';
const scenes = {
  // Nothing moves: what each look costs the picture at rest.
  async still(look) {
    await boot(`level=arena&spawn=zombie&${BASE}`);
    await ev(`__cam.reset('${look}'); ${pose(A.x, A.z, A.yaw)}; __cam.run(40)`);
    await shot('still', look);
  },
  // A quick turn, 200 degrees a second, over the lamps and the enemy.
  async pan(look) {
    await boot(`level=arena&spawn=zombie&${BASE}`);
    await ev(`__cam.reset('${look}'); ${pose(A.x, A.z, A.yaw - 1)}; __cam.run(20)`);
    await ev(`__cam.run(17, i => __sdfGame.setPose(${A.x}, ${A.z}, ${A.yaw} - 1 + (i + 1) * 3.5 / 60, 0))`);
    await shot('pan', look);
  },
  // The player strafes at a walk past a standing enemy: the same picture for every look.
  async strafe(look) {
    await boot(`level=arena&spawn=zombie&${BASE}`);
    await ev(`__cam.reset('${look}'); ${pose(-2.5, -5, A.yaw)}; __cam.run(20)`);
    await ev(`__cam.run(23, i => __sdfGame.setPose(-2.5 + (i + 1) * 6.5 / 60, -5, ${A.yaw}, 0))`);
    await shot('strafe', look);
  },
  // The same with the enemy running. It picks its own way each time.
  async run(look) {
    await boot(`level=arena&spawn=zombie&${BASE}`);
    await ev(`__sdfGame.freeze(false); __sdfGame.arena(0); __cam.reset('${look}'); ${pose(-2.5, -6, A.yaw)}; __cam.run(30)`);
    await ev(`__cam.run(30, i => __sdfGame.setPose(-2.5 + (i + 1) * 6.5 / 60, -6, ${A.yaw}, 0))`);
    await shot('run', look);
    await ev('__sdfGame.freeze(true); __sdfGame.arena(0)');
  },
  // One shot: the flash, just after, and half a second on.
  async muzzle(look) {
    await boot(`level=arena&spawn=zombie&${BASE}`);
    await ev(`__sdfGame.arena(0); __sdfGame.freeze(true); __cam.reset('${look}'); ${pose(A.x, A.z, A.yaw)}; __cam.run(60); __sdfGame.fire(1); __cam.run(2)`);
    await shot('muzzle', look, 'a');
    await ev('__cam.run(6)'); await shot('muzzle', look, 'b');
    await ev('__cam.run(24)'); await shot('muzzle', look, 'c');
  },
  // A fireball crossing the view, over the standing enemy.
  async fireball(look) {
    await boot(`level=arena&spawn=zombie&${BASE}`);
    await ev(`__cam.reset('${look}'); ${pose(A.x, A.z, A.yaw)}; __cam.run(40); __sdfGame.throwFireball([4, 1.9, -8.5], [-5, 1.5, -8.5]); __cam.run(20)`);
    await shot('fireball', look);
  },
  // The ring testbed, turning.
  async ring(look) {
    await boot(BASE);
    await ev(`__sdfGame.teleport(1); __cam.reset('${look}'); window.__p = __sdfGame.pose(); __cam.run(20)`);
    await shot('ring-still', look);
    await ev(`__cam.run(14, i => __sdfGame.setPose(__p.pos[0], __p.pos[2], __p.yaw + (i + 1) * 3.5 / 60, 0))`);
    await shot('ring-pan', look);
  },
};

// CLIP=1: four seconds a look as numbered frames instead (a pan each way, a strafe, two shots), for ffmpeg.
if (process.env.CLIP) {
  await boot(`level=arena&spawn=zombie&${BASE}`);
  for (const look of LOOKS) {
    const dir = `${OUT}/${look.replace(/[^\w+]/g, '_')}`;
    mkdirSync(dir, { recursive: true });
    await ev(`__sdfGame.arena(0); __cam.reset('${look}'); ${pose(-2, -5, 0)}; __cam.run(30)`);
    for (let i = 0; i < 260; i++) {
      // Turn out and back with a pause between, strafe, then fire standing still.
      const turn = (t) => t < 0 || t > 90 ? 0 : 1.1 * (1 - Math.cos(t / 90 * 2 * Math.PI)) / 2;
      const x = -2 + 3.5 * (1 - Math.cos(Math.min(1, Math.max(0, (i - 95) / 90)) * 2 * Math.PI)) / 2;
      await ev(`${i === 200 || i === 230 ? '__sdfGame.fire(1);' : ''} __cam.run(1, () => ${pose(x, -5, turn(i) * (i < 200 ? 1 : 0))})`);
      // Every other frame: 30 a second is enough to judge by, and half the wait.
      if (i % 2) writeFileSync(`${dir}/${String(i >> 1).padStart(4, '0')}.png`, await game.shot());
    }
    console.log('clip', look);
  }
  game.close();
  process.exit(0);
}

for (const name of SCENES) for (const look of LOOKS) {
  await scenes[name](look);
  const bad = game.errors();
  if (bad.length) { console.error(bad.slice(0, 5)); process.exit(1); }
}
console.log('done', OUT);
game.close();
process.exit(0);
