// scripts/chainsaw-gate.mjs — the chainsaw, milestone 1 (plan docs/superpowers/plans/2026-12-06-chainsaw-m1-saw-in-hand.md
// Task 7; spec docs/superpowers/specs/2026-12-06-chainsaw-design.md section 3). Bare ring page, frozen zombies, headless
// WebGPU, seams in place of pointer lock (the canvas mousedown path is NOT exercised: headless Chrome cannot lock).
//   R. AT REST: slot 9 selected and settled; the saw is drawn, on screen, its GLB in and both hands on it; the grip
//      and the bar's nose are inside the frame; the share of clipped pixels along the bar (the blow-out measure).
//   V. REV IN AIR: sawPress with nothing in reach: phase 'rev', rev 1, no contact, the nose moved up-screen (pushed out).
//   B. THE BITE: a zombie 0.7 m in front, the aim point set OFF-CENTRE on its torso (free aim on): phase 'bite', the
//      contact is that zombie, the contact is off the screen centre and the bar is not the camera forward, and the body takes NO wound
//      (this milestone wounds nothing).
//   X. RELEASE AND SWITCH: sawRelease winds down to 'idle'; selecting the shotgun hides the saw.
//   plus THE DEPTH GUARD at every screenshot and zero console errors.
// ONLY=R,B (env) runs just those scenarios.
// Usage (bash, not zsh):
//   export LAB_VITE_PORT=5247 LAB_CDP_PORT=9247; . scripts/lab-servers.sh; trap lab_servers_down EXIT; lab_servers_up
//   node scripts/chainsaw-gate.mjs 5247 9247
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { inflateSync, deflateSync } from "node:zlib";
import { DEPTH_GUARD_PROBE, depthGuardAdd, depthGuardControl, depthGuardControlLine, depthGuardControlOk, depthGuardLine, depthGuardOk, depthGuardTexels, depthGuardTotals } from "./lib/march-depth-guard.mjs";
const VITE = Number(process.argv[2] ?? 5247);
const CDP = Number(process.argv[3] ?? 9247);
const OUT = process.env.OUT ?? "docs/dev-notes/2026-12-06-chainsaw/gate";
const W = Number(process.env.W ?? 1280), H = Number(process.env.H ?? 800);
const EYE_H = 1.62;
/** A clipped pixel: any channel at or over this. */
const CLIP = 250;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const results = [];
const fail = (msg) => { console.error(`FAIL: ${msg}`); results.push(`FAIL: ${msg}`); failures++; };
const pass = (msg) => { console.log(`PASS: ${msg}`); results.push(`PASS: ${msg}`); };
const check = (ok, msg) => (ok ? pass(msg) : fail(msg));
const note = (msg) => console.log(`  measure: ${msg}`);
const die = (msg) => { console.error(`FAIL: ${msg}`); process.exit(1); };
const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`TIMEOUT(${ms}ms): ${what}`)), ms))]);
const f2 = (v) => v.map((c) => c.toFixed(3)).join(", ");
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
mkdirSync(OUT, { recursive: true });
/** ONLY=K,T runs just those scenarios (iteration aid); unset runs them all, which is the gate. */
const ONLY = process.env.ONLY ? new Set(process.env.ONLY.split(",")) : null;
const run = (k) => !ONLY || ONLY.has(k);

// ---- A CDP session (a tab), one at a time ---------------------------------------------
let S = null;
const consoleEvents = [];
async function openSession(label) {
  const tab = await (await fetch(`http://localhost:${CDP}/json/new?about:blank`, { method: "PUT" })).json();
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((ok, err) => { ws.onopen = ok; ws.onerror = err; });
  const s = { tab, ws, seq: 0, pending: new Map(), label, rect: null };
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && s.pending.has(m.id)) { s.pending.get(m.id)(m); s.pending.delete(m.id); return; }
    if (m.method === "Runtime.consoleAPICalled") {
      consoleEvents.push({ label, type: m.params.type, text: m.params.args.map((a) => a.value ?? a.description ?? "").join(" ") });
    }
    if (m.method === "Runtime.exceptionThrown") consoleEvents.push({ label, type: "exception", text: JSON.stringify(m.params.exceptionDetails).slice(0, 500) });
  };
  s.send = (method, params = {}) => new Promise((resolve) => { const id = ++s.seq; s.pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params })); });
  S = s;
  return s;
}
function closeSession(s) {
  try { s.ws.close(); } catch {}
  try { execFileSync("curl", ["-s", "-m", "2", `http://localhost:${CDP}/json/close/${s.tab.id}`], { stdio: "ignore" }); } catch {}
}
process.on("exit", () => { if (S) closeSession(S); });
const send = (m, p) => S.send(m, p);
const evaluate = async (expression, ms = 90000) => {
  const r = await withTimeout(S.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }), ms, `evaluate: ${expression.slice(0, 80)}`);
  if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400));
  return r.result?.result?.value;
};

// ---- PNG decode / encode ----------------------------------------------------------------
function decodePng(buf) {
  let off = 8; let w = 0, h = 0, bitDepth = 0, colorType = 0;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off); const type = buf.toString("ascii", off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); bitDepth = data[8]; colorType = data[9]; }
    else if (type === 'IDAT') idat.push(data);
    off += 12 + len;
  }
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) throw new Error(`unsupported png: depth ${bitDepth} color ${colorType}`);
  const ch = colorType === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = w * ch;
  const out = Buffer.alloc(w * h * ch);
  let p = 0;
  for (let y = 0; y < h; y++) {
    const filter = raw[p++];
    const row = raw.subarray(p, p + stride); p += stride;
    const prev = y > 0 ? out.subarray((y - 1) * stride, y * stride) : null;
    const cur = out.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? cur[x - ch] : 0;
      const b = prev ? prev[x] : 0;
      const c = x >= ch && prev ? prev[x - ch] : 0;
      let v = row[x];
      if (filter === 1) v = (v + a) & 255;
      else if (filter === 2) v = (v + b) & 255;
      else if (filter === 3) v = (v + ((a + b) >> 1)) & 255;
      else if (filter === 4) {
        const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
        v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
      }
      cur[x] = v;
    }
  }
  return { w, h, ch, data: out };
}
const px = (img, x, y) => { const i = (y * img.w + x) * img.ch; return [img.data[i], img.data[i + 1], img.data[i + 2]]; };
const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const crcTable = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function encodePng(w, h, rgb) {
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, "ascii"), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3); }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
/** A w x h RGB crop of `img` centred on (cx, cy) (out-of-frame pixels black). */
function cropRgb(img, cx, cy, w, h) {
  const out = Buffer.alloc(w * h * 3); const x0 = Math.round(cx - w / 2), y0 = Math.round(cy - h / 2);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sx = x0 + x, sy = y0 + y; if (sx < 0 || sy < 0 || sx >= img.w || sy >= img.h) continue;
    const c = px(img, sx, sy); const o = (y * w + x) * 3; out[o] = c[0]; out[o + 1] = c[1]; out[o + 2] = c[2];
  }
  return out;
}

const ndcPx = (n) => [S.rect.x + (n[0] + 1) * 0.5 * S.rect.w, S.rect.y + (1 - n[1]) * 0.5 * S.rect.h];
/** THE DEPTH GUARD, at every screenshot (scripts/lib/march-depth-guard.mjs has the rule, its positive control and the
 *  fault it was built on): each body texel of the float march target, placed in the world by its depth, lies in front
 *  of the camera and inside some actor's proxy box or gib chunk's sphere, and no run of texels shares the world
 *  origin's depth to the bit. Two reads, as the head-split gate's captures are: readMarchTarget draws a frame of its
 *  own, and a pair keeps the render-side clocks on the phase the photos were shot on. A miss is alpha exactly 1 (the
 *  clear value). S's screenshots too: the first-person axe and arms are meshes and are not in this target. */
const DEPTH = depthGuardTotals();
async function depthGuard(name) {
  await evaluate("__sdfGameDebug.readMarchTarget()", 120000);
  const r = await evaluate("__sdfGameDebug.readMarchTarget()", 120000);
  const f = new Float32Array(Uint8Array.from(Buffer.from(r.rgba32f, "base64")).buffer);
  const g = await evaluate(DEPTH_GUARD_PROBE);
  depthGuardAdd(DEPTH, depthGuardTexels({ w: r.w, h: r.h, f, miss: 1 }, g), g, name);
}
/** Screenshots lag hand-stepped frames by one: lock the sim, re-render twice, then shoot. The lock keeps the sim
 *  still (renderLock), so a capture never advances a frame. */
async function capture(name) {
  await evaluate("__sdfGame.setRenderLock(true)");
  await evaluate("__sdfGame.step(1, 1 / 60)");
  await evaluate("__sdfGame.step(1, 1 / 60)");
  const s = await send("Page.captureScreenshot", { format: "png" });
  await depthGuard(name);
  await evaluate("__sdfGame.setRenderLock(false)");
  const buf = Buffer.from(s.result.data, "base64");
  if (name) { writeFileSync(`${OUT}/${name}.png`, buf); console.log(`  shot ${OUT}/${name}.png`); }
  return Object.assign(decodePng(buf), { buf });
}
// ---- Boot the bare ring page, frozen zombies -----------------------------------------------------------
let centre = [0, 0, 0], pool = [], usedZ = new Set();
async function boot(label) {
  const s = await openSession(label);
  await send("Page.enable"); await send("Runtime.enable");
  await fetch(`http://localhost:${CDP}/json/activate/${s.tab.id}`);
  await send("Page.bringToFront");
  await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: `http://localhost:${VITE}/sdf-game.html?seed=1&frozen=1&vhs=off&loader=0` });
  let backend = null;
  for (let i = 0; i < 240 && !backend; i++) { await sleep(500); try { backend = await evaluate("typeof window.__sdfGame === \"object\" ? window.__sdfGame.backend : null"); } catch { backend = null; } }
  if (backend !== "webgpu") die(`[${label}] backend ${backend}, expected webgpu`);
  for (let i = 0; i < 480; i++) { if (await evaluate("window.__warmGate ? window.__warmGate.phase : \"ready\"") === "ready") break; await sleep(500); }
  if (await evaluate("window.__warmGate ? window.__warmGate.phase : \"ready\"") !== "ready") die(`[${label}] warm gate never reached ready`);
  await evaluate("__sdfGame.setLoopRunning(false)");
  // The dev panels (head-damage-gate's list) would sit over the photos.
  await evaluate(`(() => { for (const e of document.body.children) { if (/TUNING|DYNAMITE \\/ GIB|BLOOD \\+ GIB BLUR|Record \\[F8\\]/.test(e.innerText || "")) e.style.display = "none"; } return 1; })()`);
  s.rect = await evaluate(`(() => { const r = document.querySelector("#app canvas, canvas").getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
  await evaluate("__sdfGame.freeze(true)");
  // The page names no skull, so it draws the default: the sculpted skull, `full`. Checked, so a change of default
  // shows here and not as a drift in a pixel measure.
  const sd = await evaluate("__sdfGame.skeletonDiagnostics()");
  check(sd.skull === "sculpt" && sd.sculptVariant === "full", `[${label}] the page names no skull and draws the default: the sculpted skull, full (${sd.skull}, ${sd.sculptVariant}, ${JSON.stringify(sd.sculpt)})`);
  // No blood over the wound (the photos judge the carve and its shading; the rod's own bleed is exercised in R, where
  // it is switched back on), and free aim OFF so the DOM reticle is not drawn over the cut (R turns it on for its
  // setAimPoint sweep).
  await evaluate("__sdfGame.setBleed(false)");
  await evaluate("__sdfGame.setFreeAim(false)");
  const zs = (await evaluate("__sdfGame.actorList()")).filter((a) => a.kind === "zombie");
  const byRoom = new Map();
  for (const z of zs) byRoom.set(z.room, [...(byRoom.get(z.room) ?? []), z]);
  const ROOM = [...byRoom.entries()].sort((a, b) => b[1].length - a[1].length)[0][0];
  pool = byRoom.get(ROOM);
  const room = (await evaluate("__sdfGame.rooms")).find((r) => r.id === ROOM);
  centre = [(room.bounds.minX + room.bounds.maxX) / 2, 0, (room.bounds.minZ + room.bounds.maxZ) / 2];
  // The background gib / crowd compiles would confound the draw timings: wait for the gib warm, as the head-burst gate
  // does. The wait is as long as the wall clock makes it, so the frames it draws are steps of NO sim time.
  let wb = null;
  for (let i = 0; i < 400; i++) { wb = await evaluate("__sdfGame.warmBackground()"); if (wb.gib === "ready" || wb.gib === "failed") break; await sleep(500); if (i % 10 === 0) await evaluate("__sdfGame.step(1, 0)"); }
  if (wb?.gib !== "ready") die(`[${label}] the background gib warm is ${JSON.stringify(wb)}`);
  // THE PINS, after everything whose length the wall clock sets (scripts/march-hash.mjs has the measurements behind
  // each; scripts/head-split-gate.mjs pins the same): the dynamic-light clock frozen and set to 0 (every sim step
  // advances it, and the lamps, the room fill and the body key read it), the room probes' afterglow a per-frame
  // estimate, the field interlace off, the render-side subsampling clocks held. Without them the lit frame of one
  // scene differs from boot to boot.
  await evaluate(`(() => { __sdfGame.setLightClockFrozen(true); __sdfGame.setLightTime(0); __sdfGame.setDemoHold(true); __sdfGame.setProbeBlend(1); __sdfGame.setProbeFall(1); __sdfGame.setFieldStyle("off"); return 1; })()`);
  for (let i = 0; i < 90; i++) await evaluate("__sdfGame.step(1, 1 / 60)");
  await evaluate("__sdfGame.installDebugProbe()");
  console.log(`[${label}] ready; room ${ROOM} (${pool.length} zombies); warm ${JSON.stringify(wb)}`);
  console.log(`[${label}] pool yaws (deg): ${pool.map((z) => `${z.id}:${(z.yaw * 180 / Math.PI).toFixed(1)}`).join(" ")}`);
}
const stepOne = () => evaluate("__sdfGame.step(1, 1 / 60)");
async function stepN(n) { for (let i = 0; i < n; i++) await stepOne(); }
const yawOf = (dx, dz) => Math.atan2(dx, -dz);
function fresh() { const z = pool.find((q) => !usedZ.has(q.id)); if (!z) die("ran out of fresh zombies"); usedZ.add(z.id); return z; }
const J = (v) => JSON.stringify(v);
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => mul(a, 1 / (len(a) || 1));
const qRot = (q, v) => {
  const [x, y, z, w] = q;
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
};
/** The body's FRONT (horizontal unit): its head frame's forward (head-damage-gate's fwdOf). Frozen zombies stand square. */
const frontOf = async (id) => { const fr = await evaluate(`__sdfGame.head.frame(${id})`); const f = qRot(fr.quat, [0, 0, 1]); return unit([f[0], 0, f[2]]); };
const torsoOf = (id) => evaluate(`__sdfGame.actorLimbCenter(${id}, "torso")`);
const headOf = (id) => evaluate(`__sdfGame.actorLimbCenter(${id}, "head")`);
const woundsOf = (id) => evaluate(`__sdfGame.actorWounds(${id})`);
const eye = async () => { const p = await evaluate("__sdfGame.pose()"); return [p.pos[0], p.pos[1] + EYE_H, p.pos[2]]; };
const toPx = async (p) => { const n = await evaluate(`__sdfGame.flail.toScreen(${p[0]}, ${p[1]}, ${p[2]})`); return n ? ndcPx(n) : null; };
/** The body's surface along a ray (sphere-traced on the CPU body field, the one shots and cuts trace). */
const surfHit = (id, o, d, maxT = 4) => evaluate(`(() => { const o = ${J(o)}, d = ${J(d)}; let t = 0;
  for (let i = 0; i < 600 && t < ${maxT}; i++) { const p = [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t];
    const s = __sdfGame.head.surfaceAt(${id}, p[0], p[1], p[2]); if (s < 2e-4) return p; t += Math.max(s * 0.8, 3e-4); } return null; })()`);
/** Nudge the view until world point `t` sits at the screen centre (head-damage-gate's centreOn). */
async function centreOn(t, iters = 10) {
  let n = null;
  for (let i = 0; i < iters; i++) {
    n = await evaluate(`__sdfGame.flail.toScreen(${t[0]}, ${t[1]}, ${t[2]})`);
    if (!n || (Math.abs(n[0]) < 0.01 && Math.abs(n[1]) < 0.01)) break;
    const pp = await evaluate("__sdfGame.pose()");
    await evaluate(`__sdfGame.setPose(${pp.pos[0]}, ${pp.pos[2]}, ${pp.yaw + 0.45 * n[0]}, ${pp.pitch + 0.45 * n[1]}, ${pp.pos[1]})`);
    await stepOne();
  }
  return n;
}
/** The view stance: horizontally along `from` (default: toward the room centre) from `target`, the eye `dist` m from it
 *  (3D), looking at it (the eye stays at standing height, so a torso is seen from above).
 *  Returns the view basis: `right` (horizontal) and `up` (world). */
async function look(target, dist, from = null) {
  const ax = from ? from[0] : centre[0] - target[0], az = from ? from[2] : centre[2] - target[2], l = Math.hypot(ax, az) || 1;
  const fx = ax / l, fz = az / l;
  const dy = EYE_H - target[1];
  const hz = Math.sqrt(Math.max(dist * dist - dy * dy, 0.09));
  await evaluate(`__sdfGame.placePlayer({ x: ${target[0] + fx * hz}, z: ${target[2] + fz * hz}, yaw: ${yawOf(-fx, -fz)}, pitch: ${Math.atan2(-dy, hz)} })`);
  await stepOne();
  await centreOn(target);
  const pp = await evaluate("__sdfGame.pose()");
  return { right: [Math.cos(pp.yaw), 0, Math.sin(pp.yaw)], up: [0, 1, 0], back: [fx, 0, fz], pose: pp };
}
/** Mean luma in a px disc. */
function discLuma(img, c, r) {
  let s = 0, n = 0;
  for (let y = Math.max(0, Math.floor(c[1] - r)); y <= Math.min(img.h - 1, Math.ceil(c[1] + r)); y++)
    for (let x = Math.max(0, Math.floor(c[0] - r)); x <= Math.min(img.w - 1, Math.ceil(c[0] + r)); x++)
      if ((x - c[0]) ** 2 + (y - c[1]) ** 2 <= r * r) { s += luma(px(img, x, y)); n++; }
  return n ? s / n : 0;
}
/** Mean per-pixel |delta luma| between two images in a px disc. */
function discDelta(a, b, c, r) {
  let s = 0, n = 0;
  for (let y = Math.max(0, Math.floor(c[1] - r)); y <= Math.min(a.h - 1, Math.ceil(c[1] + r)); y++)
    for (let x = Math.max(0, Math.floor(c[0] - r)); x <= Math.min(a.w - 1, Math.ceil(c[0] + r)); x++)
      if ((x - c[0]) ** 2 + (y - c[1]) ** 2 <= r * r) { s += Math.abs(luma(px(a, x, y)) - luma(px(b, x, y))); n++; }
  return n ? s / n : 0;
}
/** px distance from point p to segment ab (all px). */
function segDist(p, a, b) {
  const d = [b[0] - a[0], b[1] - a[1]], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / (d[0] * d[0] + d[1] * d[1] || 1)));
  return Math.hypot(p[0] - a[0] - d[0] * t, p[1] - a[1] - d[1] * t);
}
/** Luma profile ACROSS a cut: from c along unit px direction u, t in [-half, half], each sample averaged over +-avg px
 *  along unit px direction v (the cut line). */
function profile(img, c, u, v, half, avg) {
  const out = [];
  for (let t = -half; t <= half; t++) {
    let s = 0, n = 0;
    for (let k = -avg; k <= avg; k++) {
      const x = Math.round(c[0] + u[0] * t + v[0] * k), y = Math.round(c[1] + u[1] * t + v[1] * k);
      if (x < 0 || y < 0 || x >= img.w || y >= img.h) continue;
      s += luma(px(img, x, y)); n++;
    }
    out.push({ t, l: n ? s / n : 0 });
  }
  return out;
}
/** Write a crop of the image (centred, w x h) for the notes. */
function cropOut(img, c, w, h, name) { writeFileSync(`${OUT}/${name}.png`, encodePng(w, h, cropRgb(img, c[0], c[1], w, h))); console.log(`  crop ${OUT}/${name}.png`); }
const timeDraws = () => evaluate("__sdfGame.timeDraws(120)", 300000);

const out = {};
const actorPhase = async (id) => (await evaluate("__sdfGame.actorList()")).find((q) => q.id === id)?.phase;
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mean = (xs) => xs.reduce((m, q) => m + q.l, 0) / xs.length;
const BITE_D = 0.7;
/** The saw's light along the bar: from the rear grip to the nose, the brightest pixel within 4 px of the line at 56
 *  stations; the share clipped and the mean luma (the axe gate's haft measure). */
async function sawLight(img) {
  const rig = (await evaluate("__sdfGame.saw()")).rig;
  const g = await toPx(rig.grip), t = await toPx(rig.tip);
  const r = { visible: rig.visible, glb: rig.glb, hands: rig.hands };
  if (!g || !t) return { ...r, offscreen: true };
  const inFrame = (p) => p[0] >= S.rect.x && p[1] >= S.rect.y && p[0] <= S.rect.x + S.rect.w && p[1] <= S.rect.y + S.rect.h;
  const dx = t[0] - g[0], dy = t[1] - g[1], L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L;
  let n = 0, clip = 0, lum = 0;
  for (let i = 2; i < 58; i++) {
    const cx = g[0] + dx * i / 60, cy = g[1] + dy * i / 60;
    let best = null;
    for (let k = -4; k <= 4; k++) {
      const x = Math.round(cx + nx * k), y = Math.round(cy + ny * k);
      if (x < 0 || y < 0 || x >= img.w || y >= img.h) continue;
      const c = px(img, x, y); if (!best || luma(c) > luma(best)) best = c;
    }
    if (!best) continue;
    n++; lum += luma(best); if (Math.max(...best) >= CLIP) clip++;
  }
  return { ...r, offscreen: false, tipInFrame: inFrame(t), gripPx: g.map(Math.round), tipPx: t.map(Math.round), lengthPx: Math.round(L),
    n, clipped: n ? +(clip / n).toFixed(3) : null, meanLuma: n ? +(lum / n).toFixed(1) : null };
}
/** Wait (stepping) until the saw's GLB and both hands are in, up to ~10 s of wall clock. */
async function sawLoaded() {
  for (let i = 0; i < 100; i++) {
    const r = (await evaluate("__sdfGame.saw()"))?.rig;
    if (r?.glb && r.hands === 2) return true;
    await sleep(100); await stepOne();
  }
  return false;
}
try {
  await boot("saw");
  out.renderMode = await evaluate("__sdfGame.renderMode");
  out.torch = await evaluate(`__sdfGame.findObjects("flash|torch", 6)`);
  note(`render mode ${out.renderMode}; torch-ish objects ${J(out.torch)}`);
  // An empty stance: far from every zombie, so nothing is in the saw's reach.
  const sel = await evaluate(`__sdfGame.selectSlot("chainsaw")`);
  check(sel?.ok, `slot 9 selectable (${J(sel)})`);
  await stepN(40);
  check(await sawLoaded(), "the saw's GLB and both hands load");

  // -------- R. at rest.
  if (run("R")) {
    const z = fresh(); const t = await torsoOf(z.id), f = await frontOf(z.id);
    await look(t, 3.0, f);
    await stepN(2);
    const img = await capture("R-rest");
    out.rRest = await sawLight(img);
    note(`R: the saw at rest: ${J(out.rRest)}`);
    const d = await evaluate("__sdfGame.saw()");
    check(d.phase === "idle" && d.rev === 0, `R: idle at rest (${d.phase}, rev ${d.rev})`);
    check(out.rRest.visible && !out.rRest.offscreen && out.rRest.glb && out.rRest.hands === 2, `R: the saw is drawn with its model and both hands (${J({ visible: out.rRest.visible, glb: out.rRest.glb, hands: out.rRest.hands })})`);
    check(out.rRest.lengthPx > 80, `R: the bar reads on screen (${out.rRest.lengthPx} px grip to nose > 80)`);
    check(out.rRest.clipped !== null && out.rRest.clipped < 0.2, `R: the bar is not blown out by the torch (${out.rRest.clipped} of its samples clipped < 0.2)`);
    const u0 = d.chainU; await stepN(10);
    const u1 = (await evaluate("__sdfGame.saw()")).chainU;
    check(u1 > u0, `R: the chain runs at idle (U ${u0.toFixed(2)} -> ${u1.toFixed(2)})`);
  }

  // -------- V. rev in air.
  if (run("V")) {
    const z = fresh(); const t = await torsoOf(z.id), f = await frontOf(z.id);
    await look(t, 3.0, f);
    await stepN(2);
    const rest = await sawLight(await capture(null));
    const took = await evaluate("__sdfGame.sawPress()");
    check(took === true, `V: the press takes on the live slot (${took})`);
    await stepN(30);
    const d = await evaluate("__sdfGame.saw()");
    check(d.phase === "rev" && d.rev === 1 && d.contact === null, `V: revved in air, no contact (${d.phase}, rev ${d.rev}, contact ${J(d.contact)})`);
    const img = await capture("V-rev");
    out.vRev = await sawLight(img);
    note(`V: the saw revved: ${J(out.vRev)}`);
    check(out.vRev.tipInFrame, `V: the bar's nose stays in frame pushed out (${J(out.vRev.tipPx)})`);
    check(out.vRev.tipPx[1] < rest.tipPx[1] - 10 || Math.abs(out.vRev.tipPx[0] - rest.tipPx[0]) > 10, `V: the nose moved when pushed out (rest ${J(rest.tipPx)} -> ${J(out.vRev.tipPx)})`);
    await evaluate("__sdfGame.sawRelease()");
    await stepN(30);
  }

  // -------- B. the bite, aimed off-centre.
  if (run("B")) {
    const z = fresh(); const t = await torsoOf(z.id), f = await frontOf(z.id);
    await look(t, BITE_D, f);
    await stepN(2);
    await evaluate("__sdfGame.setFreeAim(true)");
    // The reticle OFF-CENTRE (setAimPoint takes the free-aim point, each axis -1..1 of its dead zone), still on the torso.
    await evaluate("__sdfGame.setAimPoint(0.5, 0.3)");
    await stepN(3);
    const w0 = (await woundsOf(z.id)).length;
    await evaluate("__sdfGame.sawPress()");
    await stepN(40);
    const d = await evaluate("__sdfGame.saw()");
    check(d.phase === "bite" && d.contact?.actorId === z.id, `B: the saw bites the zombie in front (${d.phase}, contact ${d.contact?.actorId} vs ${z.id})`);
    if (d.contact) {
      // The contact follows the reticle, not the camera: it is off the screen centre, and the bar is not the view's forward.
      const cp = await toPx(d.contact.point);
      const centrePx = [S.rect.x + S.rect.w / 2, S.rect.y + S.rect.h / 2];
      out.bOffCentrePx = cp ? +Math.hypot(cp[0] - centrePx[0], cp[1] - centrePx[1]).toFixed(1) : null;
      const pp = await evaluate("__sdfGame.pose()");
      const fwd = [Math.sin(pp.yaw) * Math.cos(pp.pitch), Math.sin(pp.pitch), -Math.cos(pp.yaw) * Math.cos(pp.pitch)];
      out.bBarOffForwardDeg = +(Math.acos(Math.min(1, d.contact.bar[0] * fwd[0] + d.contact.bar[1] * fwd[1] + d.contact.bar[2] * fwd[2])) * 180 / Math.PI).toFixed(2);
      check(out.bOffCentrePx !== null && out.bOffCentrePx > 20, `B: the contact is at the off-centre reticle, not the screen centre (${out.bOffCentrePx} px from the centre > 20)`);
      check(out.bBarOffForwardDeg > 1, `B: the bar follows the aim, not the camera forward (${out.bBarOffForwardDeg} deg apart > 1)`);
      check(d.contact.dist <= 0.9, `B: the contact is within the saw's reach (${d.contact.dist.toFixed(3)} m <= 0.9)`);
    }
    const img = await capture("B-bite");
    out.bBite = await sawLight(img);
    const w1 = (await woundsOf(z.id)).length;
    check(w1 === w0, `B: milestone 1 wounds nothing (${w0} -> ${w1} wounds)`);
    check(d.bites >= 1, `B: a bite was counted (${d.bites})`);
    await evaluate("__sdfGame.setFreeAim(false)");
  }

  // -------- X. release and switch.
  if (run("X")) {
    await evaluate("__sdfGame.sawRelease()");
    await stepN(40);
    const d = await evaluate("__sdfGame.saw()");
    check(d.phase === "idle" && d.rev === 0 && d.contact === null, `X: released, the saw winds down (${d.phase}, rev ${d.rev})`);
    await evaluate(`__sdfGame.selectSlot("shotgun")`);
    await stepN(40);
    const h = await evaluate("__sdfGame.saw()");
    check(h.rig.visible === false, `X: holstered, the saw is hidden (${h.rig.visible})`);
    check(await evaluate("__sdfGame.sawPress()") === false, "X: a press off its slot does not take");
  }
} finally { closeSession(S); }
{ const k = depthGuardControl(); check(depthGuardControlOk(k), depthGuardControlLine(k)); }
check(depthGuardOk(DEPTH), depthGuardLine(DEPTH));
const errs = consoleEvents.filter((e) => e.type === "error" || e.type === "exception");
check(errs.length === 0, `zero console errors or exceptions (${errs.length}${errs.length ? ": " + J(errs.slice(0, 3)) : ""})`);
console.log(`\nsummary: ${J(out)}`);
console.log(`\n${results.length} checks, ${failures} failed`);
for (const r of results) console.log(r);
process.exit(failures ? 1 : 0);
