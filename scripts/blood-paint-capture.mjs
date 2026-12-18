// Blood paint phase A look check (plan docs/superpowers/plans/2026-12-09-blood-paint-phase-a.md, tasks 8 and R1).
//
// The arena floor after a slug, a pellet volley and a double barrel; each with ?bloodpaint=0 too (the A/B, the old
// geometry stains), from the same camera. Revision 1 bakes the old stain look and nothing dries, so the volley gets
// one "60 s later" shot (it must stay glossy and unchanged; booted with adrenaline=0 so it is 60 s of blood time)
// instead of the drying runs. Then the GPU checks: partial layer uploads (two tiles painted on two frames both
// show), texture growth under ?bloodpaintlayers=2 (paint from before and after the swap both draw), a repaint
// blink (a second stamp over a stain must not dip its red), tile seams top-down and at a grazing angle, old stains
// on a wall fresh and 60 s later (wet, no drying striation), stamp cost per hit kind, the stamp queue (max queued, frames to drain) and upload bytes per frame. Writes PNGs +
// metrics.json to OUT (PNGs under docs/dev-notes are gitignored).
//
// Headless Chrome only (scripts/blood-paint-capture.sh starts it): the in-app browser loses the WebGPU device.
// FAILS LOUDLY: any console error, page exception, WebGPU/WGSL/pipeline warning, uncaptured GPU error or device
// loss stops the run (failure.json beside the PNGs says why).
//
// Env: GAME_OUT (output dir), SPATTER (JSON merged with __sdfGame.setSpatter before every shot: a scratch retune),
// ONLY (comma list of sections: runs,checks,wall,grow).
import { mkdirSync, writeFileSync } from 'node:fs';
import { decodePng } from './lib/demo-presented.mjs';

const VITE = process.env.LAB_VITE_PORT ?? '5369', CDP = process.env.LAB_CDP_PORT ?? '9369';
const OUT = process.env.GAME_OUT ?? 'docs/dev-notes/2026-12-09-blood-paint';
const SPATTER = process.env.SPATTER ?? '';
const ONLY = new Set((process.env.ONLY ?? 'runs,checks,wall,grow').split(','));
const W = 1000, H = 750;
mkdirSync(OUT, { recursive: true });

// ---- CDP, with every error the page or the GPU reports collected (the surface-blood gate's way, plus warnings
// that name WebGPU problems: Chrome prints validation failures as console warnings, not errors) ----
const tab = await (await fetch(`http://localhost:${CDP}/json/new?about:blank`, { method: 'PUT' })).json();
const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((ok, err) => { ws.onopen = ok; ws.onerror = err; });
let seq = 0;
const pending = new Map(), events = [];
const GPU_WARNING = /webgpu|wgsl|pipeline|shader|invalid|validation|destroyed|device (was )?lost|uncaptured|bpShade|bpRoughness|bpNormal|not found on geometry/i;
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); return; }
  if (m.method === 'Runtime.consoleAPICalled') {
    const text = m.params.args.map(a => a.value ?? a.description).join(' ');
    if (m.params.type === 'error' || (m.params.type === 'warning' && GPU_WARNING.test(text))) events.push(`${m.params.type}: ${text}`);
  } else if (m.method === 'Runtime.exceptionThrown') events.push(`exception: ${JSON.stringify(m.params.exceptionDetails).slice(0, 600)}`);
  else if (m.method === 'Log.entryAdded' && ['error', 'warning'].includes(m.params.entry.level) && GPU_WARNING.test(m.params.entry.text)) events.push(`log ${m.params.entry.level}: ${m.params.entry.text}`);
};
const send = (method, params = {}) => new Promise(resolve => { const id = ++seq; pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params })); });
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, timeout: 300000 });
  if (r.result?.exceptionDetails) throw new Error(`page threw: ${JSON.stringify(r.result.exceptionDetails).slice(0, 600)}`);
  return r.result?.result?.value;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const check = (ok, msg) => { if (!ok) throw new Error(msg); };
async function clean(where) {
  const d = await evaluate('__sdfGame.gpuDiagnostics()').catch(() => null);
  if (d && (d.lost || d.uncapturedCount)) events.push(`gpu: ${JSON.stringify(d).slice(0, 600)}`);
  check(events.length === 0, `renderer errors (${where}):\n${events.join('\n')}`);
}

// ---- measuring ----
/** Is this pixel blood (red well above green and blue)? The plan's rule. */
const isRed = (r, g, b) => r > 35 && r > g * 2.2 && r > b * 1.8;
/** Share (%) of blood pixels in a box of the decoded frame; box = [x0, y0, x1, y1] in px. */
function redIn(img, [x0, y0, x1, y1]) {
  const { w, h, ch, data } = img;
  let n = 0, red = 0;
  for (let y = Math.max(0, Math.floor(y0)); y < Math.min(h, Math.ceil(y1)); y++) for (let x = Math.max(0, Math.floor(x0)); x < Math.min(w, Math.ceil(x1)); x++) {
    const o = (y * w + x) * ch; n++; if (isRed(data[o], data[o + 1], data[o + 2])) red++;
  }
  return n ? +(red / n * 100).toFixed(3) : 0;
}
/** Mean "redness" (r - max(g, b), clamped at 0) of blood pixels and the blood share in a box: the seam probe. */
function rednessIn(img, [x0, y0, x1, y1]) {
  const { w, ch, data } = img;
  let n = 0, sum = 0, red = 0;
  for (let y = Math.floor(y0); y < Math.ceil(y1); y++) for (let x = Math.floor(x0); x < Math.ceil(x1); x++) {
    const o = (y * w + x) * ch, r = data[o], g = data[o + 1], b = data[o + 2];
    n++; if (isRed(r, g, b)) { red++; sum += r - Math.max(g, b); }
  }
  return { share: n ? red / n : 0, mean: red ? sum / red : 0 };
}
/** Mean RGB of the blood pixels in a box (the 60 s check: unchanged). */
function bloodRgb(img, box) {
  const { w, ch, data } = img; const [x0, y0, x1, y1] = box; let n = 0; const s = [0, 0, 0];
  for (let y = Math.floor(y0); y < Math.ceil(y1); y++) for (let x = Math.floor(x0); x < Math.ceil(x1); x++) {
    const o = (y * w + x) * ch; if (!isRed(data[o], data[o + 1], data[o + 2])) continue;
    n++; s[0] += data[o]; s[1] += data[o + 1]; s[2] += data[o + 2];
  }
  return n ? s.map(v => Math.round(v / n)) : null;
}
const LOWER = [0, H / 3, W, H];
const FULL = [0, 0, W, H];

/** Re-render without advancing time, then screenshot. Returns the decoded frame. */
async function shot(name) {
  await evaluate('__sdfGame.step(1, 0)'); await sleep(250);
  await clean(`shot ${name}`);
  const png = Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64');
  if (name) writeFileSync(`${OUT}/${name}.png`, png);
  const img = decodePng(png);
  check(img.w === W && img.h === H, `screenshot is ${img.w}x${img.h}, not ${W}x${H}`);
  return img;
}
/** A world point to screenshot px (the canvas may not fill the page exactly). */
async function toScreen(p) {
  return evaluate(`(() => { const r = document.querySelector('#app canvas').getBoundingClientRect();
    const s = __sdfGame.worldToScreen(${p[0]}, ${p[1]}, ${p[2]}, r.width, r.height);
    return s && { x: s.x + r.left, y: s.y + r.top }; })()`);
}
/** A screen box around a floor point, `half` metres each way (projected corners). */
async function floorBox(x, z, half) {
  const c = await Promise.all([[x - half, 0, z - half], [x + half, 0, z - half], [x - half, 0, z + half], [x + half, 0, z + half]].map(toScreen));
  check(c.every(Boolean), `floor box at ${x},${z} is behind the camera`);
  return [Math.min(...c.map(p => p.x)), Math.min(...c.map(p => p.y)), Math.max(...c.map(p => p.x)), Math.max(...c.map(p => p.y))];
}

// ---- the page ----
async function boot(query) {
  events.length = 0;
  // `frozen`: the zombie holds its spawn pose from the first frame, so every run's shot hits the same body (with
  // freeze(true) only after boot it had walked a boot-time-dependent distance: a slug left 58 stamps on one run
  // and 324 on another)
  const url = `http://localhost:${VITE}/sdf-game.html?level=arena&spawn=zombie&seed=123&frozen&${query}`;
  await send('Page.navigate', { url: 'about:blank' }); await sleep(200);
  const start = Date.now();
  await send('Page.navigate', { url });
  let phase = null;
  for (let i = 0; i < 480 && phase !== 'ready'; i++) {
    await sleep(500);
    await clean(`boot ${query}`);
    phase = await evaluate('window.__warmGate?.phase').catch(() => null);
    check(phase !== 'failed', `warm gate failed (${query})`);
  }
  check(phase === 'ready', `warm-ready timeout (${query})`);
  check(await evaluate('__sdfGame.backend') === 'webgpu', 'backend is not webgpu');
  const warm = await evaluate('window.__warmDone');
  console.log(`ready ${query} (${Date.now() - start} ms, drawOnce ${warm?.phases?.drawOnce?.toFixed?.(0)} ms)`);
  await evaluate(`(() => { const g = __sdfGame;
    g.freeze(true); g.setAdaptive(false); g.setVhs(null); g.setSmear(0); g.setInfiniteAmmo(true); g.setViewModelVisible(false);
    ${SPATTER ? `g.setSpatter(${SPATTER});` : ''}
    for (const k of ['gooPanel','woundPanel','shutterPanel','vhsPanel','lightLayersPanel','surfaceBloodPanel']) g[k]?.(false);
    document.getElementById('loader')?.classList.add('loader-hidden');
    for (const e of document.querySelectorAll('body *')) if (e.tagName !== 'CANVAS' && ['fixed','absolute'].includes(getComputedStyle(e).position)) e.style.visibility = 'hidden';
  })()`);
  return warm;
}
// setPose's yaw: yaw 0 looks down -z, yaw pi/2 down +x (aimRay at boot), so the yaw toward (dx, dz) is atan2(dx, -dz).
const yawTo = (dx, dz) => Math.atan2(dx, -dz);
/** Frames stepped after a camera move before a shot: the view and the flashlight lag behind a teleport for a few
 *  hundred ms (a shot right after setPose had the beam elsewhere; the first blink run read that as a 57 % dip). */
const SETTLE = 30;
/** Stand at (x, z) looking toward the floor point (tx, tz) at `pitch`, and let the view settle. */
async function stand(x, z, tx, tz, pitch, settle = SETTLE) {
  await evaluate(`__sdfGame.setPose(${x}, ${z}, ${yawTo(tx - x, tz - z)}, ${pitch}); __sdfGame.step(${settle})`);
}
/** Straight down from `eye` metres over (x, z). The view settles standing on the floor; then the feet are lifted to
 *  eye - 1.62 and the frame is drawn at dt 0 (any stepped frame up there would drop the player under gravity). */
async function overhead(x, z, eye, settle = SETTLE) {
  await evaluate(`__sdfGame.setPose(${x}, ${z}, 0, -1.55); __sdfGame.step(${settle});
    __sdfGame.setPose(${x}, ${z}, 0, -1.55, ${eye - 1.62}); __sdfGame.step(1, 0)`);
}
async function enemy() { return evaluate('__sdfGame.actorTrace()[0].pos'); }
/** Look down at the floor around the enemy from 1.6 m off on the diagonal (the plan's view). */
async function diagView([ex, , ez]) { await stand(ex + 1.6, ez + 1.6, ex, ez, -0.85); }
/** Straight down from 4 m over a point just off the enemy's feet (the blood lands around them; the body is in the
 *  middle of the frame). */
async function topView([ex, , ez]) { await overhead(ex + 0.3, ez + 0.3, 4.0); }
/** Step `n` frames one at a time; per frame: stamp ms spent (the paint's total and the queue's own
 *  stampMsLastFrame), the stamp queue's length after the frame, and upload bytes. The queue drains `stampBudgetMs`
 *  (1 ms) of stamps a frame; `lastQueuedFrame` is the last frame (1-based) that ended with stamps still waiting and
 *  `framesQueued` how many frames did (the wounds keep bleeding, so the queue can refill after it empties). */
async function stepMeasured(n, dt = 1 / 60) {
  return evaluate(`(() => { const g = __sdfGame; let last = g.bloodPaint()?.stampMs ?? 0; const ms = [], lf = [], q = [], up = [], dirty = [];
    for (let i = 0; i < ${n}; i++) { g.step(1, ${dt}); const p = g.bloodPaint(); if (!p) continue;
      ms.push(+(p.stampMs - last).toFixed(2)); last = p.stampMs; lf.push(p.stampMsLastFrame); q.push(p.queued);
      up.push(p.uploadBytesLastFrame); dirty.push(p.dirtyLastFrame); }
    const sum = a => a.reduce((s, v) => s + v, 0);
    let lastQueuedFrame = 0; q.forEach((v, i) => { if (v > 0) lastQueuedFrame = i + 1; });
    return ms.length ? { frames: ms.length, maxStampMsFrame: Math.max(...ms), sumStampMs: +sum(ms).toFixed(2),
      maxStampMsLastFrame: Math.max(...lf), maxQueued: Math.max(...q), framesQueued: q.filter(v => v > 0).length,
      lastQueuedFrame, queuedAtEnd: q[q.length - 1],
      maxUploadBytesFrame: Math.max(...up), sumUploadBytes: sum(up), framesWithUpload: up.filter(Boolean).length,
      maxDirtyFrame: Math.max(...dirty) } : null; })()`);
}
/** Advance game time by `seconds` and return the surface-blood clock's actual advance. The game clamps a step's dt
 *  to 1/30 s, so step(120, 0.5) is 4 s, not 60: big steps do not buy time, frames do. */
async function advance(seconds) {
  return evaluate(`(() => { const g = __sdfGame, t0 = g.surfaceBloodStats().clock; g.step(${Math.ceil(seconds * 30)}, 1 / 30);
    return +(g.surfaceBloodStats().clock - t0).toFixed(2); })()`);
}
/** Drop `count` blood drops straight down onto the floor at (x, z) (the decal gate's burst) and let them land. */
async function burstAt(x, z, count, frames = 20) {
  check(await evaluate(`__sdfGame.surfaceBloodBurst([${x}, 1.2, ${z}], [${x}, -1, ${z}], ${count})`), `no floor under ${x},${z}`);
  return stepMeasured(frames);
}

// The double barrel at 1.5 m was meant to be the gib case; the arena zombie does not gib from it (it stands, the
// actor stays in actorTrace), so per the plan it plays the stump recipe instead.
const SHOTS = {
  slug: { dist: 3, fire: '__sdfGame.fireSlug()' },
  volley: { dist: 3, fire: '__sdfGame.fire(1)', adrenalineOff: true },
  double: { dist: 1.5, fire: '__sdfGame.fire(2)', mix: 'stump' },
};
const metrics = { spatter: SPATTER || null, runs: {}, checks: {} };
const line = (k, o) => console.log(k.padEnd(18), JSON.stringify(o));

try {
  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });

  // ---- 1. the hits, paint and paint-0 ----
  if (ONLY.has('runs')) for (const paint of ['1', '0']) for (const [name, s] of Object.entries(SHOTS)) {
    // the volley carries the 60 s shot: adrenaline off, or the rush a hit sets off scales the world dt (and the
    // surface clock) to 0.55 for 30 s and 1,800 frames are ~48 s of blood time, not 60
    const warm = await boot(`bloodpaint=${paint}${s.adrenalineOff ? '&adrenaline=0' : ''}`);
    const e = await enemy();
    await stand(e[0], e[2] + s.dist, e[0], e[2], -0.05, 1);
    if (s.mix) await evaluate(`__sdfGame.setBloodMix('${s.mix}')`);
    check(await evaluate(s.fire), `${name} did not fire`);
    const cost = await stepMeasured(180); // 3 s: the blood lands
    // stamps per hit are counted here, at 3 s (the wounds keep bleeding while the views below settle)
    const at3s = await evaluate('__sdfGame.bloodPaint()');
    const mix = await evaluate('(() => { const m = __sdfGame.bloodMixState(); return { recipe: m.recipe, bursts: m.bursts, laid: m.laid }; })()');
    const gibbed = (await evaluate('__sdfGame.actorTrace().length')) === 0;
    const key = `${name}-paint${paint}`;
    await diagView(e);
    const diag = await shot(key);
    await topView(e);
    const top = await shot(`${key}-top`);
    const run = { drawOnce: warm?.phases?.drawOnce, red: redIn(diag, LOWER), topRed: redIn(top, FULL), topRgb: bloodRgb(top, FULL),
      cost, mix, gibbed, at3s, paint: await evaluate('__sdfGame.bloodPaint()'), stains: await evaluate('__sdfGame.surfaceBloodStats()') };
    if (paint === '1') check(run.paint?.stamps > 0, `no paint stamps on the ${name}`);
    else check(run.paint === null, `?bloodpaint=0 still has paint: ${JSON.stringify(run.paint)}`);
    if (name === 'volley') {
      // nothing dries since revision 1: 60 s on (past the old 60 s dry time and the 63 s clock rebase) the stains must
      // look the same, still glossy. The wounds may bleed a little more meanwhile, so the red share can grow.
      run.laterClock = await advance(60);
      check(Math.abs(run.laterClock - 60) < 0.5, `the 60 s advance moved the surface clock ${run.laterClock} s`);
      await diagView(e);
      const later = await shot(`${key}-60s`);
      await topView(e);
      const laterTop = await shot(`${key}-60s-top`);
      Object.assign(run, { laterRed: redIn(later, LOWER), laterTopRed: redIn(laterTop, FULL), laterTopRgb: bloodRgb(laterTop, FULL),
        laterPaint: await evaluate('__sdfGame.bloodPaint()'), laterStains: (await evaluate('__sdfGame.surfaceBloodStats()'))?.stains });
    }
    metrics.runs[key] = run;
    line(key, { red: run.red, topRed: run.topRed, topRgb: run.topRgb, laterRed: run.laterRed, laterTopRed: run.laterTopRed, laterTopRgb: run.laterTopRgb,
      stamps3s: at3s?.stamps, tiles3s: at3s?.tiles, stampMs3s: at3s?.stampMs, stamps: run.paint?.stamps, tiles: run.paint?.tiles, maxStampMsFrame: run.cost?.maxStampMsFrame,
      maxStampMsLastFrame: run.cost?.maxStampMsLastFrame, maxQueued: run.cost?.maxQueued, framesQueued: run.cost?.framesQueued, lastQueuedFrame: run.cost?.lastQueuedFrame,
      maxUpload: run.cost?.maxUploadBytesFrame, sumUpload: run.cost?.sumUploadBytes, textureBytes: run.paint?.textureBytes,
      stains: run.stains?.stains, gibbed, bursts: mix.bursts });
  }

  // ---- 2. GPU checks on one paint boot ----
  if (ONLY.has('checks')) {
    const warm = await boot('bloodpaint=1');
    const c = metrics.checks;
    c.drawOnce = warm?.phases?.drawOnce;
    // the device: the adapter's layer limit and the tile budget the view clamped to it
    c.limits = await evaluate(`(async () => { const a = await navigator.gpu.requestAdapter();
      return { adapterMaxTextureArrayLayers: a?.limits.maxTextureArrayLayers ?? null, maxTiles: __sdfGame.bloodPaint().maxTiles }; })()`);
    line('limits', c.limits);
    // Empty floor around the player's spawn; tile centres are odd multiples of 0.25 (tile 0.5 m).
    // standing on the floor (eye 1.62 m), so the blink check can step frames without the camera falling
    const cam = () => overhead(0, -1.0, 1.62);

    // (a) partial uploads: tile A on one frame, tile B on a later one; both must show
    await evaluate('__sdfGame.clearSurfaceBlood()'); await stepMeasured(2);
    const A = [-0.75, -1.25], B = [0.75, -1.25];
    const a1 = await burstAt(...A, 1);
    const afterA = await evaluate('__sdfGame.bloodPaint()');
    const b1 = await burstAt(...B, 1);
    const afterB = await evaluate('__sdfGame.bloodPaint()');
    await cam();
    let img = await shot('check-uploads');
    c.uploads = { afterA: { tiles: afterA.tiles, cost: a1 }, afterB: { tiles: afterB.tiles, cost: b1 },
      redA: redIn(img, await floorBox(...A, 0.2)), redB: redIn(img, await floorBox(...B, 0.2)) };
    line('uploads', c.uploads);
    check(afterA.tiles >= 1 && afterB.tiles > afterA.tiles, 'the second burst made no new tile');
    check(b1.maxUploadBytesFrame > 0 && b1.maxUploadBytesFrame < afterB.textureBytes, `the second tile did not go up as a layer update (${b1.maxUploadBytesFrame} B)`);
    check(c.uploads.redA > 1 && c.uploads.redB > 1, 'paint from one of two tiles painted on separate frames is missing');

    // (b) repaint blink: a stain, 0.5 s, a second stamp on it; red over it must not dip on any frame after
    await evaluate('__sdfGame.clearSurfaceBlood()'); await stepMeasured(2);
    const E = [0.25, -1.75];
    await cam(); // the camera first: a camera move after the stain would change the light on it (see SETTLE)
    await burstAt(...E, 12, 30); // lands, then ~0.3 s more: 0.5 s in all
    const box = await floorBox(...E, 0.3);
    const before = redIn(await shot('check-blink-before'), box);
    check(await evaluate(`__sdfGame.surfaceBloodBurst([${E[0]}, 1.2, ${E[1]}], [${E[0]}, -1, ${E[1]}], 12)`), 'no floor for the second stamp');
    const frames = [];
    for (let i = 0; i < 24; i++) {
      await evaluate('__sdfGame.step(1, 1 / 60)');
      frames.push(redIn(await shot(i === 6 ? 'check-blink-f6' : ''), box));
    }
    c.blink = { before, frames, min: Math.min(...frames), dipPct: +((1 - Math.min(...frames) / before) * 100).toFixed(2) };
    line('blink', c.blink);
    check(Math.min(...frames) >= before * 0.98, `repaint blink: red over the stain dipped from ${before} to ${Math.min(...frames)}`);

    // (c) seams: a burst on a tile corner (x = 0, z = -1.5), top-down and grazing; the seam probe compares a
    // 3 px band on the projected tile edge with bands 6 px either side
    await evaluate('__sdfGame.clearSurfaceBlood()'); await stepMeasured(2);
    await burstAt(0, -1.5, 60, 30);
    await overhead(0, -1.5, 1.82);
    img = await shot('check-seams-top');
    const edge = await toScreen([0, 0, -1.5]);
    const band = (dx, dy) => rednessIn(img, dx !== undefined ? [edge.x + dx - 1, edge.y - 120, edge.x + dx + 2, edge.y + 120] : [edge.x - 120, edge.y + dy - 1, edge.x + 120, edge.y + dy + 2]);
    c.seams = { tilesAtCorner: (await evaluate('__sdfGame.bloodPaint()')).tiles,
      xEdge: { on: band(0), left: band(-6), right: band(6) }, zEdge: { on: band(undefined, 0), up: band(undefined, -6), down: band(undefined, 6) } };
    // the eye is 1.62 m up (setPose cannot hold the player under it), so a grazing view stands back: 20 and 12 degrees
    await stand(4.45, -1.5, 0, -1.5, -Math.atan(1.62 / 4.45));
    await shot('check-seams-grazing20');
    await stand(7.6, -1.5, 0, -1.5, -Math.atan(1.62 / 7.6));
    await shot('check-seams-grazing12');
    await stand(1.0, -0.5, 0, -1.5, -0.5); // a mid angle, the corner in the middle
    await shot('check-seams-mid');
    line('seams', c.seams);
  }

  // ---- 3. old stains on a wall: walls keep the geometry stains under paint; nothing dries, so 60 s later they must
  // still be wet (gloss, no dry striation) ----
  if (ONLY.has('wall')) {
    await boot('bloodpaint=1');
    const w = {};
    // the nearest wall down -z from the empty floor behind the spawn, at chest height
    const from = [0, 1.2, -1.0];
    const hit = await evaluate(`__sdfGame.surfaceBloodTrace([${from}], [0, 1.2, -40])`);
    check(hit && Math.abs(hit.normal[1]) < 0.3, `no wall down -z: ${JSON.stringify(hit)}`);
    w.wall = { pos: hit.pos, normal: hit.normal };
    const [wx, , wz] = hit.pos, [nx, , nz] = hit.normal;
    // stand 1.6 m out from the wall, looking at the splash, slightly down
    const at = (d, side = 0) => [wx + nx * d - nz * side, wz + nz * d + nx * side];
    await stand(...at(1.6, 0.4), wx, wz, -0.15);
    check(await evaluate(`__sdfGame.surfaceBloodBurst([${wx + nx * 0.6}, 1.2, ${wz + nz * 0.6}], [${wx - nx * 0.5}, 1.2, ${wz - nz * 0.5}], 40)`), 'the wall burst hit nothing');
    w.cost = await stepMeasured(60);
    const box = [W * 0.2, H * 0.1, W * 0.8, H * 0.9];
    let img = await shot('wall-paint1');
    w.fresh = { red: redIn(img, box), rgb: bloodRgb(img, box), stats: await evaluate('__sdfGame.surfaceBloodStats()') };
    w.clock = await advance(60);
    await stand(...at(1.6, 0.4), wx, wz, -0.15);
    img = await shot('wall-paint1-60s');
    w.later = { red: redIn(img, box), rgb: bloodRgb(img, box), stats: await evaluate('__sdfGame.surfaceBloodStats()') };
    metrics.checks.wall = w;
    line('wall', { wall: w.wall, fresh: { red: w.fresh.red, rgb: w.fresh.rgb, stains: w.fresh.stats.stains },
      later: { red: w.later.red, rgb: w.later.rgb, stains: w.later.stats.stains }, clock: w.clock, paintStamps: w.later.stats.paint?.stamps });
    check(w.fresh.stats.stains > 0, 'no wall stains');
  }

  // ---- 4. growth: two layers to start; paint before and after the swap must both draw ----
  if (ONLY.has('grow')) {
    await boot('bloodpaint=1&bloodpaintlayers=2');
    const g = {};
    const pts = [[-0.75, -1.25], [0.75, -1.25], [-0.75, -2.25], [0.75, -2.25]];
    await burstAt(...pts[0], 1); await burstAt(...pts[1], 1);
    g.beforeGrow = await evaluate('__sdfGame.bloodPaint()');
    check(g.beforeGrow.grows === 0 && g.beforeGrow.tiles === 2, `expected 2 tiles and no growth yet: ${JSON.stringify(g.beforeGrow)}`);
    await burstAt(...pts[2], 1); await burstAt(...pts[3], 1);
    g.afterGrow = await evaluate('__sdfGame.bloodPaint()');
    await overhead(0, -1.75, 2.82);
    const img = await shot('grow-tiles');
    g.red = await Promise.all(pts.map(async p => redIn(img, await floorBox(...p, 0.2))));
    // the plan's run: a volley on top (more growth), from 3 m, the diagonal view
    const e = await enemy();
    await stand(e[0], e[2] + 3, e[0], e[2], -0.05, 1);
    check(await evaluate('__sdfGame.fire(1)'), 'volley did not fire');
    g.cost = await stepMeasured(180);
    await diagView(e);
    g.volleyRed = redIn(await shot('volley-grow'), LOWER);
    await overhead(0, -1.75, 2.82);
    const after = await shot('grow-tiles-after-volley');
    g.redAfterVolley = await Promise.all(pts.map(async p => redIn(after, await floorBox(...p, 0.2))));
    g.paint = await evaluate('__sdfGame.bloodPaint()');
    metrics.runs.grow = g;
    line('grow', { beforeGrow: { tiles: g.beforeGrow.tiles, capacity: g.beforeGrow.capacity }, afterGrow: { tiles: g.afterGrow.tiles, capacity: g.afterGrow.capacity, grows: g.afterGrow.grows },
      red: g.red, redAfterVolley: g.redAfterVolley, volleyRed: g.volleyRed, final: { tiles: g.paint.tiles, capacity: g.paint.capacity, grows: g.paint.grows } });
    check(g.paint.grows >= 1, 'texture never grew with bloodpaintlayers=2');
    check(g.red.every(r => r > 1), `paint missing after growth: ${g.red}`);
    check(g.redAfterVolley.every(r => r > 1), `paint missing after the volley's growth: ${g.redAfterVolley}`);
  }
  await clean('end');
  writeFileSync(`${OUT}/metrics.json`, JSON.stringify(metrics, null, 2));
} catch (e) {
  writeFileSync(`${OUT}/failure.json`, JSON.stringify({ error: String(e), events, metrics }, null, 2));
  throw e;
} finally {
  await fetch(`http://localhost:${CDP}/json/close/${tab.id}`).catch(() => {});
  ws.close();
}
process.exit(0);
