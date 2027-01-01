// scripts/sdf-demo-replay-check.mjs — does a recorded run replay to the same sim state?
//
// Records (or loads) a demo, then replays it from N FRESH page loads and
// compares the CPU sim state hash (sim-state-hash.ts) after every frame against
// the trace the recording carries (meta.stateTrace) and across the replays.
//
//   node scripts/sdf-demo-replay-check.mjs <vite> <cdp> record <level|ring> [seconds]
//   node scripts/sdf-demo-replay-check.mjs <vite> <cdp> replay <file.dem.json> [runs]
//
// `record` drives a LIVE run (rAF loop on, real frame times) with a scripted
// input sequence: CDP key events for movement, __sdfGame.mouseDelta for turns
// and __sdfGame.queueFire for shots — the same listener-side seams a player's
// hands go through. Output lands in $DEMO_CHECK_OUT (default .lab-tmp/demo-check).
//
// Use the repo's server wrapper so vite + Chrome are owned for the run:
//   LAB_TMP=.lab-tmp LAB_VITE_PORT=5399 LAB_CDP_PORT=9399 \
//     scripts/native-spike/servers.sh node scripts/sdf-demo-replay-check.mjs 5399 9399 record doom-e1m1 30
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { connectGame, sleep } from './lib/sdf-closeup-stage.mjs';

const [VITE, CDP] = [Number(process.argv[2]), Number(process.argv[3])];
const MODE = process.argv[4];
const ARG = process.argv[5];
const OUT = process.env.DEMO_CHECK_OUT ?? '.lab-tmp/demo-check';
const SEED = Number(process.env.DEMO_SEED ?? 1234);
mkdirSync(OUT, { recursive: true });

const { send, evaluate } = await connectGame({ vite: VITE, cdp: CDP, width: 800, height: 600 });

// DEMO_DUMP=1: keep the full per-frame snapshot of every traced frame (diagnosis).
const DUMP = process.env.DEMO_DUMP === '1';
if (DUMP) await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__demoSnapTrace = [0, 1e9];' });

async function boot(query) {
  const url = `http://localhost:${VITE}/sdf-game.html${query ? `?${query}` : ''}`;
  await send('Page.navigate', { url: 'about:blank' });
  await sleep(200);
  await send('Page.navigate', { url });
  for (let i = 0; i < 240; i++) {
    await sleep(500);
    const ok = await evaluate('typeof window.__sdfGame === "object" && !!window.__sdfGame.backend').catch(() => false);
    if (ok) break;
    if (i === 239) throw new Error(`page never booted: ${url}`);
  }
  // The pipeline warm-up runs with the loop PAUSED; wait for the gate (the
  // page's 'READY — CLICK TO START'), then a beat for the loop to come up.
  for (let i = 0; i < 480; i++) {
    if (await evaluate('window.__warmGate ? window.__warmGate.phase : "pending"') === 'ready') break;
    await sleep(500);
  }
  await sleep(1500);
  return url;
}

async function key(code, type) {
  const keyName = code.startsWith('Key') ? code.slice(3).toLowerCase() : code;
  await send('Input.dispatchKeyEvent', { type, code, key: keyName, windowsVirtualKeyCode: 0 });
}

/** A scripted "player": walk, strafe, turn, fire, for `seconds` of wall time. */
async function playScript(seconds) {
  const end = Date.now() + seconds * 1000;
  const plan = [
    ['KeyW', 1500], ['turn', 120], ['fire', 0], ['KeyD', 700], ['fire', 0], ['turn', -200],
    ['KeyW', 1200], ['fire', 0], ['KeyA', 600], ['turn', 260], ['fire', 0], ['KeyS', 500], ['wait', 400],
  ];
  let i = 0;
  while (Date.now() < end) {
    const [what, arg] = plan[i++ % plan.length];
    if (what === 'turn') {
      for (let k = 0; k < 10; k++) { await evaluate(`__sdfGame.mouseDelta(${arg / 10}, ${k % 3 - 1})`); await sleep(16); }
    } else if (what === 'fire') {
      await evaluate('__sdfGame.queueFire(2)'); await sleep(300);
    } else if (what === 'wait') {
      await sleep(arg);
    } else {
      await key(what, 'keyDown'); await sleep(arg); await key(what, 'keyUp');
    }
  }
}

/** A crude BOT that plays through the same input seams: turn toward the
 *  nearest standing enemy (mouse deltas), walk at it (held W), fire when lined
 *  up, strafe when stuck. Everything it does is recorded as player input; it
 *  reads state only to decide, exactly as a player reads the screen. */
async function botScript(seconds) {
  const RAD_PER_PX = 0.0022; // measured: 12 px of mouselook = 0.0264 rad
  const end = Date.now() + seconds * 1000;
  const held = new Set();
  const hold = async (code, on) => {
    if (on && !held.has(code)) { held.add(code); await key(code, 'keyDown'); }
    if (!on && held.has(code)) { held.delete(code); await key(code, 'keyUp'); }
  };
  // DEMO_WEAPON=flail: switch to the melee flail (Digit1) and swing with real
  // mouse-button events (__sdfGame.queueMouse) — the path every non-shotgun
  // weapon uses, and the flail's hit-stop is what scales the sim dt.
  const melee = process.env.DEMO_WEAPON === 'flail';
  const dyn = process.env.DEMO_WEAPON === 'dynamite';
  const slotKey = melee ? 'Digit1' : dyn ? 'Digit3' : null;
  if (slotKey) { await key(slotKey, 'keyDown'); await sleep(60); await key(slotKey, 'keyUp'); }
  const near = melee ? 1.4 : dyn ? 7 : 3.0;
  let lastFire = 0, lastPos = null, stuckSince = Date.now(), strafeUntil = 0, strafeKey = 'KeyA';
  while (Date.now() < end) {
    const s = await evaluate('__sdfGame.simSnap()');
    const [px, , pz] = s.player.pos;
    const live = s.actors.filter((a) => !a.flags.endsWith('|1') && !a.state.startsWith('dead'));
    let best = null, bestD = Infinity;
    for (const a of live) { const d = Math.hypot(a.pos[0] - px, a.pos[2] - pz); if (d < bestD) { bestD = d; best = a; } }
    if (best) {
      const want = Math.atan2(best.pos[0] - px, -(best.pos[2] - pz));
      let dy = want - s.player.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      const px_ = Math.max(-80, Math.min(80, dy / RAD_PER_PX));
      if (Math.abs(px_) >= 1) await evaluate(`__sdfGame.mouseDelta(${px_.toFixed(1)}, 0)`);
      await hold('KeyW', bestD > near && Date.now() >= strafeUntil);
      await hold('KeyS', bestD < 1.6);
      if (dyn) {
        // Cook and throw: press lights the fuse, a LOCKED release ('u0') throws.
        if (Math.abs(dy) < 0.15 && bestD < 10 && Date.now() - lastFire > 2500) {
          await evaluate("__sdfGame.queueMouse('d0')"); await sleep(500); await evaluate("__sdfGame.queueMouse('u0')");
          lastFire = Date.now();
        }
      } else if (melee) {
        if (Math.abs(dy) < 0.3 && bestD < 2.6 && Date.now() - lastFire > 700) {
          await evaluate("__sdfGame.queueMouse('d0')"); await sleep(120); await evaluate("__sdfGame.queueMouse('u0')");
          lastFire = Date.now();
        }
      } else if (Math.abs(dy) < 0.12 && bestD < 18 && Date.now() - lastFire > 650) { await evaluate('__sdfGame.queueFire(2)'); lastFire = Date.now(); }
    }
    // Stuck on a wall: strafe for a beat.
    if (lastPos && Math.hypot(px - lastPos[0], pz - lastPos[1]) > 0.05) { stuckSince = Date.now(); lastPos = [px, pz]; }
    if (!lastPos) lastPos = [px, pz];
    if (Date.now() - stuckSince > 700 && Date.now() >= strafeUntil) {
      strafeKey = strafeKey === 'KeyA' ? 'KeyD' : 'KeyA'; strafeUntil = Date.now() + 900; stuckSince = Date.now();
    }
    await hold('KeyA', Date.now() < strafeUntil && strafeKey === 'KeyA');
    await hold('KeyD', Date.now() < strafeUntil && strafeKey === 'KeyD');
    await sleep(50);
  }
  for (const c of [...held]) await hold(c, false);
}

if (MODE === 'record') {
  const level = ARG ?? 'doom-e1m1';
  const seconds = Number(process.argv[6] ?? 30);
  // ?demo=record arms the recorder before the page's first tick: frame 0 is the boot state.
  const query = [level === 'ring' ? '' : `level=${level}`, `seed=${SEED}`, 'demo=record'].filter(Boolean).join('&');
  await boot(query);
  if (!(await evaluate('__sdfGame.demoInfo().recording'))) throw new Error('?demo=record did not arm the recorder');
  if (process.env.DEMO_BOT === '0') await playScript(seconds); else await botScript(seconds);
  const file = await evaluate(`__sdfGame.demoRecord('stop')`, 60_000);
  const live = await evaluate('__sdfGame.simState()');
  const snap = await evaluate('__sdfGame.simSnap()');
  const wounds = snap.actors.reduce((n, a) => n + a.wounds, 0);
  const down = snap.actors.filter((a) => a.flags.endsWith('|1')).length;
  console.log(`live end: player ${snap.player.pos.map((v) => v.toFixed(1))} health ${snap.health} wounds ${wounds} down ${down} counts ${JSON.stringify(snap.counts)}`);
  const path = `${OUT}/${level}-${SEED}-${seconds}s${process.env.DEMO_WEAPON ? `-${process.env.DEMO_WEAPON}` : ''}.dem.json`;
  writeFileSync(path, JSON.stringify(file));
  if (DUMP) writeFileSync(`${path}.dump.json`, JSON.stringify(await evaluate('window.__demoSnaps', 120_000)));
  const fires = file.frames.filter((f) => f.fire).length + file.frames.filter((f) => f.mouse?.some((e) => e[0] === 'd')).length;
  console.log(JSON.stringify({ path, frames: file.frames.length, fires, traced: Array.isArray(file.meta.stateTrace),
    liveFinal: live.hash, recordedFinal: file.meta.stateTrace?.at(-1) }, null, 1));
} else if (MODE === 'replay') {
  const file = JSON.parse(readFileSync(ARG, 'utf8'));
  const runs = Number(process.argv[6] ?? 2);
  const results = [];
  for (let r = 0; r < runs; r++) {
    // A fresh ?demo=replay page per run: the loop is held, so the world is the recording's frame 0.
    const q = new URLSearchParams(file.query); if (!q.has('enemySkins')) q.set('enemySkins', 'original'); q.set('demo', 'replay');
    await boot(q.toString());
    const before = await evaluate('__sdfGame.simState().parts.clock');
    const res = await evaluate(`(async () => {
      const file = ${JSON.stringify(file)};
      const r = await __sdfGame.demoReplay(file, {});
      return { frames: r.frames, stateHash: r.stateHash, firstDivergence: r.firstDivergence, eventMisses: r.eventMisses, stateTrace: r.stateTrace,
        census: r.census, final: __sdfGame.simState() };
    })()`, 600_000);
    results.push(res);
    if (DUMP) writeFileSync(`${ARG}.replay${r}.dump.json`, JSON.stringify(await evaluate('window.__demoSnaps', 120_000)));
    console.log(`run ${r}: pre-replay clock part ${before}`);
    console.log(`run ${r}: frames ${res.frames} final ${res.stateHash} firstDivergence-vs-recording ${res.firstDivergence} eventMisses ${res.eventMisses} census ${JSON.stringify(res.census)}`);
  }
  const rec = file.meta.stateTrace ?? [];
  for (let r = 1; r < results.length; r++) {
    const a = results[0].stateTrace, b = results[r].stateTrace;
    let d = -1;
    for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) { d = i; break; }
    console.log(`run 0 vs run ${r}: first differing frame ${d}`);
  }
  console.log(`recorded final ${rec.at(-1)}; replay finals ${results.map((x) => x.stateHash).join(' ')}`);
  writeFileSync(`${OUT}/replay-${Date.now()}.json`, JSON.stringify(results.map((x) => ({ ...x, stateTrace: undefined, parts: x.final.parts })), null, 1));
} else {
  console.error('usage: record <level|ring> [seconds] | replay <file> [runs]');
  process.exit(2);
}
process.exit(0);
