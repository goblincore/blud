// scripts/chainsaw-gate.mjs — the chainsaw, milestone 1 (plan docs/superpowers/plans/2026-12-06-chainsaw-m1-saw-in-hand.md
// Task 7; spec docs/superpowers/specs/2026-12-06-chainsaw-design.md section 3). Bare ring page, frozen zombies, headless
// WebGPU, seams in place of pointer lock (the canvas mousedown path is NOT exercised: headless Chrome cannot lock).
//   R. AT REST: slot 9 selected and settled; the saw is drawn, on screen, its GLB in and both hands on it; the grip
//      and the bar's nose are inside the frame; the share of clipped pixels along the bar (the blow-out measure).
//   V. REV IN AIR: sawPress with nothing in reach: phase 'rev', rev 1, no contact, the nose moved up-screen (pushed out).
//   B. THE BITE: a zombie 0.7 m in front, the aim point set OFF-CENTRE on its torso (free aim on): phase 'bite', the
//      contact is that zombie, the contact is off the screen centre and the bar is not the camera forward (the
//      wound is scenarios C, D, H, P).
//   C. A STILL BITE (milestone 2a, plan docs/superpowers/plans/2026-12-06-chainsaw-m2a-growing-cut.md Task 7): held
//      on the chest, ONE live cut wound that deepens, the saw's kerf, level, bleeding as ONE emitter; let go, it stays
//      and is settled.
//   D. A DRAGGED BITE: the aim walked up the torso lengthens the cut and stands its plane up, inside one cut's room.
//      C and D each photograph the bite twice: wet, and DRY: the same bite again on another zombie with the bleed
//      switched off before it starts, so the photo is the slot and not the blood over it.
//   P. THE PULL: from the edge of the reach, no move keys, the bite draws the player in and stops short of the body.
//   H. THE BODY ON THE BAR: the zombies UNFROZEN, one walks onto a revved saw: it stops while it is cut, its collapse
//      meter climbs, and it is on its feet after 1.5 s of saw. Last of the four: it lets the room's zombies walk.
//   X. RELEASE AND SWITCH: sawRelease winds down to 'idle'; selecting the shotgun hides the saw.
//   plus THE DEPTH GUARD at every screenshot and zero console errors.
// THE SAW'S WALLS (milestone 2b, plan docs/superpowers/plans/2026-12-06-chainsaw-m2b-sawn-walls.md Task 6): the page
//   boots with ?sawage=0.6 (a frozen actor does not age its wounds: without the pin every wall is at age 0, height 0),
//   and the console is checked RIGHT AFTER BOOT, with the compiler's messages printed: this gate is the first thing
//   that compiles the walls' WGSL. C and D check the cut is marked sawn and photograph the dry slot from the side as
//   well; C prints the still frame's median ms before and in the bite (timeDraws: drawn then fenced, no vsync).
//   SAW_PLAIN=1 boots ?saw=plain instead (the shader text from before the walls): the timing and photo control. Its
//   photos are written as <name>-plain.png, so the two runs' photos sit side by side.
// THE SLOT'S INTERIOR (milestone 2c, plan docs/superpowers/plans/2026-12-07-chainsaw-m2c-mulch-blood-bits.md Task 5): C and D
//   also photograph the dry slot from 0.4 m, looking into it (C-interior-dry, D-interior-dry): the mulch relief, and
//   under SAW_PLAIN=1 the page's own relief, the control.
//   GATE_QUERY="crown&pom=wound" (env) adds to the page's query (the flag-variant boots).
// BLOOD ON THE SAW (milestone 2c, the same plan's Task 7), scenario K, after B and before the wet scenarios:
//   K. (The saw boots clean: checked at boot.) sawSetBlood(1) reddens the bar (photos at rest and revved, clean and soaked: the bar's face
//      only shows revved); a 2 s bite with the level reset soaks it to SAW_BLOOD.perSec's share; 10 s let go dries it by
//      exp(-10/120). The level is set to 0 at the end: a CLEAN saw for the scenarios after, which is not what they
//      would find without K (B's bite leaves a little on the bar, and K prints it before it wipes it), and their own
//      bites then bloody it, as in play. K is not otherwise free: its soak bite leaves a cut on a spare zombie of
//      another room and its chunks in the saw's meat pool (F allows for them), and it steps the room on by 12 s.
// FLESH OFF THE CUT (milestone 2c, the same plan's Task 9), scenario F, after D and before the pull:
//   F. With meat-chunks.glb in and the meat pool's warm run out, a 3 s bite on a spare zombie (another room's, as K's)
//      throws torn chunks on SAW_FLESH's clock into the 'saw-meat' pool: the throws asked, the live chunks (inside the
//      pool's cap, this bite's having pushed the earlier scenarios' out, each finite and on or above its floor), the crater pool untouched, and no mesh built in the bite
//      (the pool's `missed`). Photos mid-bite and half a second after letting go, from the player's own eye
//      (F-flesh-mid, F-flesh-after). The bleed is off for it, as booted (FLESH_WET=1 turns it on: the cut's own gouts
//      then cover the chunks); the saw's blood level is put back after.
//      It also prints the still frame's median ms (timeDraws(60), as C's) before the press, at the mid photo and at
//      a fixed 2 s into the hold, with the chunks live, flying and in frame, the droplets and the chunks' blood
//      trails running at each. FLESH_OFF=1 (env) is the control for those numbers: the same bite with the throws
//      switched off (sawSetFlesh(false)); F's flesh checks are then printed, not counted.
//      FLESH_TRACE=1 (env) prints each flying chunk's screen position every 6 steps and photographs the 2, 4 and 6
//      steps after the mid photo (F-flesh-mid+2 ...).
// GOING THROUGH (milestone 3, plan docs/superpowers/plans/2026-12-07-chainsaw-m3-limb-and-neck.md Task 7), after F:
//   T. A FOREARM: a spare zombie's left forearm, the bar across it at its middle, held until the cut goes through
//      (SAW_THROUGH): a limb, after at least minSec of bite; the forearm prim is a stub, the hand dead, the arm alive;
//      one more live chunk, leaving along the chain; one crowned stump wound where the blade plane crossed the limb,
//      and the saw's own cut gone from the ring; the saw is kicked back ('through') and opens no bite while it is.
//      It measures where the piece's torn end starts against the cut (the placement's jump) and the still frame's
//      median ms before the press and with the stump and the piece in view. T_NOTHROUGH=1 (env) is the control for
//      that number: the same bite stopped a beat short of the through and timed there; T's checks are then skipped.
//   N. THE NECK: the bar on a spare zombie's neck until it is through: the head off whole, one more live chunk, the
//      body down inside 2 s.
//   U. A SHIN, ON A BODY THAT WALKS, after H: standing at eye height, aim down at the middle of the left shin
//      and hold the trigger until the shin comes off. The body then walks 1 s with the end of its stub on the
//      line from knee to ankle (the rig points its binding names).
//   Each is bled dry for its photos, as F is. C also checks that a chest is not a limb (no through, thick = maxThick).
// ONLY=R,B (env) runs just those scenarios.
// ONLY=SLICE runs a separate boot with torso slicing enabled. Cut three fresh zombies at the waist, holding still,
// rolling diagonally during rev-up and dragging vertically. Capture each bite, the separation, and both moving cut faces at one instant.
// ONLY=ANGLE checks the visible guide against opposite diagonal wound planes.
// ONLY=PULL counters the loaded saw with player input and checks the actual trace and release.
// ONLY=SWEEP moves across the chest far enough to open a second wound slot.
// ONLY=SKULL holds a single bite across the face and checks the split opens on a still-attached head.
// ONLY=WALK tests three torso heights on moving zombies in the arena, with blood enabled and a respawn per cut.
// The older scenarios keep ?sawslice=0 so their long chest bites can still measure an open wound.
// MID=1 (env) adds two photos inside D's dry drag (D-dragged-bite-dry-mid5, -mid6).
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
const SAW_PLAIN = process.env.SAW_PLAIN === "1";
/** Pinned wall age (s) for the stills: past the rise and most of the ring (saw-walls.ts SAW_WALL_MOTION). SAW_AGE=0.2
 *  (env) is the overshoot's peak: the tallest wall, for a look at its silhouette. */
const SAW_AGE = Number(process.env.SAW_AGE ?? 0.6);
/** The stump's collar is the crown's wall (march/crown-flag.ts), which rises with its wound's age: pinned like the
 *  saw walls' (a frozen actor does not age its wounds: without it a stump's collar is at height 0 in every photo of
 *  T). 1.5 s is the wall at rest (CROWN_MOTION has rung down). Both ways: the collar is not a saw-wall feature. */
const CROWN_AGE = Number(process.env.CROWN_AGE ?? 1.5);
const SLICE = process.env.ONLY === "SLICE";
const WALK = process.env.ONLY === "WALK";
const SWEEP = process.env.ONLY === "SWEEP";
const SCENE = WALK ? "level=arena&spawn=zombie" : "frozen=1";
const QUERY = `seed=1&${SCENE}&vhs=off&loader=0&crownage=${CROWN_AGE}&${SAW_PLAIN ? "saw=plain" : `sawage=${SAW_AGE}`}${SLICE || WALK || SWEEP ? "" : "&sawslice=0"}${process.env.GATE_QUERY ? "&" + process.env.GATE_QUERY : ""}`;
const SUFFIX = SAW_PLAIN ? "-plain" : "";
const EYE_H = 1.62;
/** A clipped pixel: any channel at or over this. */
const CLIP = 250;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const results = [];
const fail = (msg) => { console.error(`FAIL: ${msg}`); results.push(`FAIL: ${msg}`); failures++; };
const pass = (msg) => { console.log(`PASS: ${msg}`); results.push(`PASS: ${msg}`); };
const check = (ok, msg) => (ok ? pass(msg) : fail(msg));
globalThis.__gateCheck = check;
const note = (msg) => console.log(`  measure: ${msg}`);
const die = (msg) => { console.error(`FAIL: ${msg}`); process.exit(1); };
const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`TIMEOUT(${ms}ms): ${what}`)), ms))]);
const f2 = (v) => v.map((c) => c.toFixed(3)).join(", ");
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
mkdirSync(OUT, { recursive: true });
/** ONLY=K,T runs just those scenarios. Unset runs the standard suite. */
const ONLY = process.env.ONLY ? new Set(process.env.ONLY.split(",")) : null;
if (ONLY && ONLY.size > 1 && ["SLICE", "WALK", "SWEEP"].some(k => ONLY.has(k))) {
  die("Run ONLY=SLICE, ONLY=WALK or ONLY=SWEEP separately.");
}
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
    // The browser's own log: where Chrome reports a WGSL compile or pipeline validation error that no script caught.
    // Network noise (a 404) is not the page's fault and is left out.
    if (m.method === "Log.entryAdded" && m.params.entry.level === "error" && m.params.entry.source !== "network") consoleEvents.push({ label, type: "error", text: `[log:${m.params.entry.source}] ${m.params.entry.text}` });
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
async function capture(name, { lock = true } = {}) {
  // lock: false is the capture camera's (interiorShot): a locked tick draws from the player's eye, so the caller
  // has stepped a still scene instead.
  if (lock) {
    await evaluate("__sdfGame.setRenderLock(true)");
    await evaluate("__sdfGame.step(1, 1 / 60)");
    await evaluate("__sdfGame.step(1, 1 / 60)");
  }
  const s = await send("Page.captureScreenshot", { format: "png" });
  await depthGuard(name);
  if (lock) await evaluate("__sdfGame.setRenderLock(false)");
  const buf = Buffer.from(s.result.data, "base64");
  if (name) { writeFileSync(`${OUT}/${name}${SUFFIX}.png`, buf); console.log(`  shot ${OUT}/${name}${SUFFIX}.png`); }
  return Object.assign(decodePng(buf), { buf });
}
// ---- Boot the bare ring page, frozen zombies -----------------------------------------------------------
let centre = [0, 0, 0], pool = [], spare = [], usedZ = new Set();
async function boot(label) {
  const s = await openSession(label);
  await send("Page.enable"); await send("Runtime.enable"); await send("Log.enable");
  await fetch(`http://localhost:${CDP}/json/activate/${s.tab.id}`);
  await send("Page.bringToFront");
  await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: `http://localhost:${VITE}/sdf-game.html?${QUERY}` });
  let backend = null;
  for (let i = 0; i < 240 && !backend; i++) { await sleep(500); try { backend = await evaluate("typeof window.__sdfGame === \"object\" ? window.__sdfGame.backend : null"); } catch { backend = null; } }
  if (backend !== "webgpu") die(`[${label}] backend ${backend}, expected webgpu`);
  for (let i = 0; i < 480; i++) { if (await evaluate("window.__warmGate ? window.__warmGate.phase : \"ready\"") === "ready") break; await sleep(500); }
  if (await evaluate("window.__warmGate ? window.__warmGate.phase : \"ready\"") !== "ready") die(`[${label}] warm gate never reached ready`);
  await evaluate("__sdfGame.setLoopRunning(false)");
  // The dev panels (head-damage-gate's list, and this page's own: the light layers, bullet time and surface blood
  // panels, the status bar) would sit over the photos. Never an element that holds the canvas.
  const hid = await evaluate(`(() => { const out = []; for (const e of document.body.children) { if (e.tagName === "CANVAS" || e.querySelector("canvas")) continue;
    const t = e.innerText || ""; if (/TUNING|DYNAMITE \\/ GIB|BLOOD \\+ GIB BLUR|Record \\[F8\\]|LIGHT LAYERS|BULLET TIME|Surface blood|bodies \\d+\\/\\d+/.test(t)) { e.style.display = "none"; out.push(t.slice(0, 24).replace(/\\s+/g, " ")); } } return out; })()`);
  console.log(`[${label}] panels hidden: ${JSON.stringify(hid)}`);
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
  // The other rooms' zombies, the fullest room first: the dry photos' bodies (nothing is measured on them).
  spare = [...byRoom.entries()].filter((e) => e[0] !== ROOM).sort((a, b) => b[1].length - a[1].length).flatMap((e) => e[1]);
  const room = (await evaluate("__sdfGame.rooms")).find((r) => r.id === ROOM);
  centre = [(room.bounds.minX + room.bounds.maxX) / 2, 0, (room.bounds.minZ + room.bounds.maxZ) / 2];
  // The background gib / crowd compiles would confound the draw timings AND the photos: wait for both (as
  // scripts/cloth-cost-game.mjs does). Until the crowd's pipeline is ready the bodies are drawn down another path
  // (game-main.ts crowdPath): measured 2026-12-07, the same still frame is 14.4 ms idle / 17.8 ms in the bite with the
  // crowd compiling against 11.0 / 14.2 ms ready, and a sawn cut's walls are lit darker. Which of the two a run got
  // was a race against the compile (the "first run after a server start reads 3 to 5 ms high" of the notes). The wait
  // is as long as the wall clock makes it, so the frames it draws are steps of NO sim time.
  let wb = null;
  for (let i = 0; i < 800; i++) { wb = await evaluate("__sdfGame.warmBackground()"); if ((wb.gib === "ready" && wb.crowd === "ready") || wb.gib === "failed" || wb.crowd === "failed") break; await sleep(500); if (i % 10 === 0) await evaluate("__sdfGame.step(1, 0)"); }
  if (wb?.gib !== "ready" || wb?.crowd !== "ready") die(`[${label}] the background warm is ${JSON.stringify(wb)}`);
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
/** R and V only look at a body from 3 m: they share one, so the pool's six cover B, C, D, P and H too. */
let calm = null;
const bystander = () => (calm ??= fresh());
function fresh() { const z = pool.find((q) => !usedZ.has(q.id)); if (!z) die("ran out of fresh zombies"); usedZ.add(z.id); return z; }
/** A fresh zombie for a photo only: from another room, so the pool's six still cover the measured scenarios. */
function freshSpare() { const z = spare.find((q) => !usedZ.has(q.id)); if (!z) return null; usedZ.add(z.id); return z; }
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
const meatPoolSeam = () => evaluate("(() => { const m = __sdfGame.meatChunks(); return { pool: m.pool, ready: m.ready, craters: m.chunks.length }; })()");
/** The meat pool's warm makes one mesh a step (game-meat-gib.ts warmPoolStep): step until it has made none for
 *  `quietN`. Returns the meshes made so far and the steps up to the last one made. */
async function warmQuiet(quietN = 40) {
  let steps = 0, quiet = 0, made = (await meatPoolSeam()).pool.made;
  for (; steps < 1500 && quiet < quietN; steps++) { await stepOne(); const q = (await meatPoolSeam()).pool.made; if (q === made) quiet++; else { quiet = 0; made = q; } }
  return { made, steps: steps - quiet };
}
const timeDraws = (n = 120) => evaluate(`__sdfGame.timeDraws(${n})`, 300000);
/** Every error so far: the console's, uncaught exceptions, the browser log's, and the device's uncaptured errors
 *  (lab-renderer.ts __gpuDiagnostics: validation errors no error scope claimed, which reach no console). */
async function errorsSoFar() {
  const errs = consoleEvents.filter((e) => e.type === "error" || e.type === "exception").map((e) => e.text);
  try { const g = await evaluate("window.__gpuDiagnostics ? { lost: window.__gpuDiagnostics.lost, n: window.__gpuDiagnostics.uncapturedCount, first: window.__gpuDiagnostics.uncaptured.slice(0, 6) } : null");
    if (g?.lost) errs.push(`[gpu] device lost: ${J(g.lost)}`);
    for (const u of g?.first ?? []) errs.push(`[gpu uncaptured] ${u.message}`);
    if (g && g.n > g.first.length) errs.push(`[gpu uncaptured] ... ${g.n - g.first.length} more`);
  } catch (e) { errs.push(`[gate] could not read __gpuDiagnostics: ${e.message}`); }
  return errs;
}
/** The orbit for the walls' side photos (deg round the body from its front): the walls' height only reads in profile. */
const SIDE_DEG = 60;
const yawed = (f, deg) => { const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return [f[0] * c - f[2] * s, 0, f[0] * s + f[2] * c]; };
/** A dry bite's zombie from the side, after the saw has let go (the player cannot orbit a body with the bar in it):
 *  the eye `dist` m from the wound, SIDE_DEG round from the body's front. */
async function sideShot(name, z, dist = BITE_D) {
  const cut = (await woundsOf(z.id)).find((w) => w.shape === "cut");
  if (!cut) { note(`${name}: no cut on zombie ${z.id}: the side photo is skipped`); return; }
  const f = await frontOf(z.id);
  await look(cut.pos, dist, yawed(f, SIDE_DEG));
  await stepN(2);
  await capture(name);
}

/** THE SLOT'S INTERIOR (milestone 2c, plan docs/superpowers/plans/2026-12-07-chainsaw-m2c-mulch-blood-bits.md Task 5):
 *  a dry bite's cut from close in, after the saw has let go: the camera INTERIOR_D m from the wound, out along the
 *  cut's own outward normal (the carve's depth axis, reversed), tilted INTERIOR_TILT_DEG off it along the slot (toward
 *  its upper end), so a wall and the floor are both in view. It is the page's CAPTURE camera (setCaptureView,
 *  game-seams-capture-views.ts): the player cannot stand 0.4 m from a chest (its capsule is pushed out of the body
 *  and onto the floor), and a capture camera away from the eye also leaves the saw's model out of the draw. The
 *  scene is still (frozen zombies, the saw let go), so the frames stepped to settle the temporal accumulation on the
 *  new camera change nothing. Under ?saw=plain the interior is the page's `layered` relief: the control. A photo
 *  only; nothing is measured on it but the depth guard. */
const INTERIOR_D = 0.4, INTERIOR_TILT_DEG = 20, INTERIOR_SETTLE = 20;
async function interiorShot(name, z) {
  const cut = (await woundsOf(z.id)).find((w) => w.shape === "cut");
  if (!cut || !cut.inward) { note(`${name}: no cut with a depth axis on zombie ${z.id}: the interior photo is skipped`); return; }
  const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  const outward = unit(mul(cut.inward, -1));
  // Along the slot, with the part along the normal taken out; of its two ends, the upper.
  let al = cut.dirWorld ?? [0, 1, 0];
  al = sub(al, mul(outward, dot(al, outward)));
  al = len(al) > 1e-3 ? unit(al) : [0, 1, 0];
  if (al[1] < 0) al = mul(al, -1);
  const a = INTERIOR_TILT_DEG * Math.PI / 180;
  const off = add(mul(outward, Math.cos(a)), mul(al, Math.sin(a)));
  const e = add(cut.pos, mul(off, INTERIOR_D));
  const d = mul(off, -1);
  await stepOne();
  const pp = await evaluate("__sdfGame.pose()"), pe = await eye();
  const rel = sub(e, pe), c = Math.cos(pp.yaw), sn = Math.sin(pp.yaw);
  let dyaw = yawOf(d[0], d[2]) - pp.yaw;
  dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw));
  const view = { yaw: dyaw, pitch: Math.atan2(d[1], Math.hypot(d[0], d[2])) - pp.pitch, shift: [rel[0] * c + rel[2] * sn, rel[1], -rel[0] * sn + rel[2] * c] };
  await evaluate(`__sdfGame.setCaptureView(${J(view)})`);
  await stepN(INTERIOR_SETTLE);
  note(`${name}: zombie ${z.id}, the capture camera ${INTERIOR_D} m from the wound at ${f2(e)}; outward ${f2(outward)}, along ${f2(al)}; carveDepth ${cut.carveDepth}, half-length ${cut.radius}, sawn ${cut.sawn}; view ${J(view)}`);
  await capture(name, { lock: false });
  await evaluate("__sdfGame.setCaptureView(null)");
  await stepN(2);
}

/** A capture-camera photo from `dist` m off `pos` along unit `off`. For a moving subject, settle the view at dt=0. */
async function closeShot(name, pos, off, dist = INTERIOR_D, { paused = false } = {}) {
  const e = add(pos, mul(off, dist)), d = mul(off, -1);
  const advance = (n) => paused ? evaluate(`__sdfGame.step(${n}, 0)`) : stepN(n);
  await advance(1);
  const pp = await evaluate("__sdfGame.pose()"), pe = await eye();
  const rel = sub(e, pe), c = Math.cos(pp.yaw), sn = Math.sin(pp.yaw);
  let dyaw = yawOf(d[0], d[2]) - pp.yaw;
  dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw));
  const view = { yaw: dyaw, pitch: Math.atan2(d[1], Math.hypot(d[0], d[2])) - pp.pitch, shift: [rel[0] * c + rel[2] * sn, rel[1], -rel[0] * sn + rel[2] * c] };
  const got = await evaluate(`__sdfGame.setCaptureView(${J(view)})`);
  await advance(INTERIOR_SETTLE);
  note(`${name}: the capture camera ${dist} m from ${f2(pos)} at ${f2(e)}; view asked ${J(view)}, set ${J(got)}`);
  const img = await capture(name, { lock: false });
  await evaluate("__sdfGame.setCaptureView(null)");
  await advance(2);
  return img;
}
/** GOING THROUGH (chainsaw/cut.ts SAW_THROUGH, plane-sever.ts PLANE_SEVER, chainsaw/pose.ts SAW_POSE: the numbers the checks
 *  below are written against; no seam gives them). */
const THROUGH = { minSec: 0.28, maxThick: 0.3, minT: 0.15, throughSec: 0.35 };
/** T's stance: the eye this far from the forearm's middle (inside SAW.reach, 0.9 m). */
const T_D = 0.85;
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const lerp3 = (a, b, t) => add(a, mul(sub(b, a), t));
/** A limb's bar on the posed body (world space): the long prim of `bone`, and its flags on the body itself. */
const limbBar = (id, bone) => evaluate(`(() => { const z = __sdfGame.zombie(${id}); const P = z.posed().prims;
  const i = P.findIndex((p) => p.bone === ${J(bone)} && Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1], p.b[2] - p.a[2]) > 0.1);
  if (i < 0) return null; const p = P[i], q = z.body.prims[i];
  return { i, a: [...p.a], b: [...p.b], radius: p.radius, radiusB: p.radiusB ?? p.radius, limb: p.limb, stub: !!q.stub, dead: !!q.dead }; })()`);
const primAt = (id, i) => evaluate(`(() => { const z = __sdfGame.zombie(${id}); const p = z.posed().prims[${i}], q = z.body.prims[${i}];
  return { a: [...p.a], b: [...p.b], radius: p.radius, radiusB: p.radiusB ?? p.radius, bone: p.bone ?? null, limb: p.limb, stub: !!q.stub, dead: !!q.dead }; })()`);
/** The body's wounds: the world-space rows (actorWounds) with each wound's own crown flag and event id beside them. */
const woundsFull = (id) => evaluate(`(() => { const raw = __sdfGame.zombie(${id}).woundList(); return __sdfGame.actorWounds(${id}).map((w, k) => ({ ...w, crown: !!raw[k].crown, eventId: raw[k].eventId ?? null, carved: !!raw[k].carveN })); })()`);
const liveChunks = () => evaluate("__sdfGame.debris().chunks.map((c) => ({ id: c.id, tag: c.tag, pos: c.pos, vel: c.vel, torn: c.torn, settled: c.settled }))");
/** One step, and the saw and the bar `i` of zombie `id` after it. With `track`, the view is first turned onto the
 *  bar's middle as it is now (the body flinches on every beat and a forearm is 0.1 m wide: a view left where it was
 *  set is off the limb inside 0.15 s, and the bite ends; a player follows it with the mouse). */
const sawTick = (id, i, track = false) => evaluate(`(() => { const z = __sdfGame.zombie(${id});
  if (${track}) { const q = z.posed().prims[${i}], pp = __sdfGame.pose(); const d = [(q.a[0] + q.b[0]) / 2 - pp.pos[0], (q.a[1] + q.b[1]) / 2 - pp.pos[1] - ${EYE_H}, (q.a[2] + q.b[2]) / 2 - pp.pos[2]];
    __sdfGame.setPose(pp.pos[0], pp.pos[2], Math.atan2(d[0], -d[2]), Math.atan2(d[1], Math.hypot(d[0], d[2])), pp.pos[1]); }
  __sdfGame.step(1, 1 / 60); const s = __sdfGame.saw(); const p = z.posed().prims[${i}];
  return { bone: s.bone, drift: s.drift, phase: s.phase, throughs: s.throughs, lastThrough: s.lastThrough, thick: s.thick, near: s.near, biteSec: s.biteSec, cut: s.cut, contact: s.contact, cutsTotal: s.cutsTotal, bites: s.bites,
    bar: { a: [...p.a], b: [...p.b] }, live: __sdfGame.chunkCounts().live }; })()`);
/** Where the blade plane through `point` with normal `n` crosses the bar a-b (chainsaw/cut.ts cutAlong, then planeSever's clamp). */
const crossing = (a, b, point, n) => {
  const ax = sub(b, a), L = len(ax), dn = dot3(ax, n) / L, rel = sub(point, a);
  const t = Math.abs(dn) >= 0.35 ? dot3(rel, n) / (dn * L) : dot3(rel, ax) / (L * L);
  const tc = Math.min(1 - THROUGH.minT, Math.max(THROUGH.minT, Math.min(1, Math.max(0, t))));
  return { t, tc, at: lerp3(a, b, tc) };
};
/** Stand `dist` m (eye to target) from `target`, horizontally along `from` from it, free aim on and centred. */
async function standAt(target, from, dist = BITE_D) {
  await look(target, dist, from);
  await stepN(2);
  await evaluate("__sdfGame.setFreeAim(true)");
  await evaluate("__sdfGame.setAimPoint(0, 0)");
  await stepN(3);
  return +len(sub(target, await eye())).toFixed(3);
}
/** Hold the saw on bar `i` of zombie `z` until a cut goes through (or `maxSteps`, or, with `stopSec`, the bite is that
 *  old). Returns every step's read, the step the cut opened and the step it went through (-1: it did not). */
async function sawUntilThrough(z, i, { maxSteps = 180, stopSec = Infinity, track = true } = {}) {
  const t0 = (await evaluate("__sdfGame.saw()")).throughs;
  await evaluate("__sdfGame.sawPress()");
  const rows = []; let open = -1, through = -1, cutOn = [];
  for (let k = 0; k < maxSteps; k++) {
    const r = await sawTick(z.id, i, track); rows.push(r);
    if (open < 0 && r.cut && r.cut.eventId >= 0) { open = k; cutOn = (await woundsFull(z.id)).filter((w) => w.shape === "cut" && w.live).map((w) => ({ prim: w.prim, limb: w.limb })); }
    if (r.throughs > t0) { through = k; break; }
    if (r.biteSec >= stopSec) break;
  }
  return { rows, open, through, cutOn };
}

const out = {};
const actorPhase = async (id) => (await evaluate("__sdfGame.actorList()")).find((q) => q.id === id)?.phase;
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mean = (xs) => xs.reduce((m, q) => m + q.l, 0) / xs.length;
const BITE_D = 0.7;
/** Target the chest, not the belly: the eye is at 1.62 m, and a bar that points down at the belly is not level. */
const CHEST_RISE = 0.2;
/** D's drag: the free-aim point's y, from and to (each axis -1..1 of the dead zone). Sized to stay inside ONE cut's
 *  room (CUT.maxLen 0.45 less SAW_CUT.startLen 0.24: 0.21 m of drag across the bar); -0.3 to 0.35 closed the cut and
 *  opened a second. */
const D_AIM_Y0 = -0.3, D_AIM_Y1 = 0.08;
const D_ROOM = 0.45 - 0.24;
/** P's stance: the eye this far from the chest point, so the skin is just inside SAW.reach (0.9 m). */
const PULL_D = 1.0;
/** H: the player stands this far (m) from the chest while the zombie gets into its stride (H_WALK_M in 0.6 s), and
 *  walks at it from there; it is stood back if the zombie comes inside H_MEET_FROM m (root to root) before that. */
const H_STAND_D = 3.2, H_WALK_M = 0.2, H_MEET_FROM = 1.8, H_BITE_SEC = 0.1;
/** B's set-up, shared: stand `dist` m in front of zombie `z` looking at its torso (raised `rise` m), free aim on, the
 *  reticle at `aim`, and (unless `press` is false) the trigger held. */
async function holdOn(z, { dist = BITE_D, aim = [0, 0], rise = 0, press = true } = {}) {
  const t = add(await torsoOf(z.id), [0, rise, 0]), f = await frontOf(z.id);
  await look(t, dist, f);
  await stepN(2);
  await evaluate("__sdfGame.setFreeAim(true)");
  await evaluate(`__sdfGame.setAimPoint(${aim[0]}, ${aim[1]})`);
  await stepN(3);
  const e = await eye();
  if (press) await evaluate("__sdfGame.sawPress()");
  return { target: t, dist: +len(sub(t, e)).toFixed(3) };
}
/** Let go and wind down, the reticle back at the centre, free aim off. */
async function letGo() {
  await evaluate("__sdfGame.sawRelease()");
  await stepN(30);
  await evaluate("__sdfGame.setAimPoint(0, 0)");
  await evaluate("__sdfGame.setFreeAim(false)");
}

/** Measure radians per pixel on the pointer-lock input path. Let the walk and the saw's pull move the feet. */
async function measureMouse() {
  const p0 = await evaluate("__sdfGame.pose()");
  await evaluate("__sdfGame.mouseDelta(40, 40)");
  await stepOne();
  const p1 = await evaluate("__sdfGame.pose()");
  await stepOne();
  const p2 = await evaluate("__sdfGame.pose()");
  const x = (p1.yaw - p0.yaw) / 40, y = (p1.pitch - p0.pitch) / 40;
  const drift = Math.abs(p2.yaw - p1.yaw) + Math.abs(p2.pitch - p1.pitch);
  check(Math.abs(x) > 1e-5 && Math.abs(y) > 1e-5 && drift < 1e-6,
    `mouse turns the view without smoothing (${x.toExponential(2)}, ${y.toExponential(2)} rad / px, drift ${drift.toExponential(1)})`);
  return { x, y };
}
async function turnTo(target, mouseK) {
  const p = await evaluate("__sdfGame.pose()");
  const d = sub(target, add(p.pos, [0, EYE_H, 0]));
  const yaw = yawOf(d[0], d[2]) - p.yaw;
  const pitch = Math.atan2(d[1], Math.hypot(d[0], d[2])) - p.pitch;
  await evaluate(`__sdfGame.mouseDelta(${Math.atan2(Math.sin(yaw), Math.cos(yaw)) / mouseK.x}, ${pitch / mouseK.y})`);
}

/** A live waist cut. The gut coils sit just above the pelvis. Look down through them with the bar, then keep
 *  the reticle still until the saw goes through on its own. Also test rolling the bar into contact and a vertical drag through flesh. */
async function sliceTorso(direction) {
  const name = "SLICE-" + direction;
  const countLayers = async () => {
    const layers = await evaluate('__sdfGame.findObjects("^sawn-(tissue|gut)$", 64)');
    const count = name => layers.filter(o => o.name === name && o.size?.every(Number.isFinite) && Math.max(...o.size) > 0.04).length;
    return [count("sawn-tissue"), count("sawn-gut")];
  };
  const diagonal = direction === "diagonal", vertical = direction === "vertical";
  const z = fresh(), front = await frontOf(z.id);
  const target = add(add(z.pos, [0, 1.0, 0]), mul(front, 0.03));
  const dist = await standAt(target, front, Math.hypot(EYE_H - target[1], 0.58));
  note(`${name}: zombie ${z.id}, target ${f2(target)}, eye distance ${dist} m`);
  if (diagonal || vertical) {
    await evaluate(vertical ? "__sdfGame.setAimPoint(0, -0.20)" : "__sdfGame.setAimPoint(-0.08, -0.15)");
    await stepN(3);
  }
  const before = await evaluate("__sdfGame.saw().throughs");
  check(await evaluate("__sdfGame.sawPress()"), `${name}: the trigger takes`);
  const [tissues, guts] = await countLayers();
  let s, bite;
  for (let k = 1; k <= 150; k++) {
    if (vertical) {
      // First score a short vertical line. Even a long hold must not
      // separate the sides until the player drives the stroke further.
      if (k > 14 && k <= 26) await evaluate(`__sdfGame.setAimPoint(0, ${-0.20 + 0.19 * (k - 14) / 12})`);
      if (k > 116 && k <= 128) await evaluate(`__sdfGame.setAimPoint(0, ${-0.01 + 0.19 * (k - 116) / 12})`);
    }
    if (diagonal && k <= 6) {
      const t = 1 - k / 6;
      await evaluate(`__sdfGame.setAimPoint(${-0.08 * t}, ${-0.15 * t})`);
    }
    await stepOne();
    s = await evaluate("__sdfGame.saw()");
    if (vertical && k === 116) check(s.biteSec > 1.6 && Math.abs(s.cut?.normal[1]) < 0.2 && s.throughs === before,
      `${name}: a short stroke stays open after ${s.biteSec.toFixed(2)} s`);
    if (s.throughs > before) break;
    if (s.cut) bite = s;
    if (k === 30) await capture(`${name}-bite`, { lock: false });
  }
  await evaluate("__sdfGame.sawRelease()");
  const required = vertical ? 1.7 : diagonal ? 0.65 : 0.6;
  check(bite?.cut.actorId === z.id && bite.biteSec >= required - 1 / 60 - 1e-5 && (vertical || diagonal || bite.biteSec < 0.8),
    `${name}: the bite stays on zombie ${z.id} until the torso threshold (last bite ${bite?.biteSec?.toFixed(3)} s, ${J(bite?.cut)})`);
  check(s.throughs === before + 1 && s.lastThrough === "torso" && s.phase === "through" && !s.cut,
    `${name}: one torso through, open bite closed, saw kicked back (${before} -> ${s.throughs}, ${s.lastThrough}, ${s.phase})`);
  const validPieces = (slice) => slice?.actorId === z.id && slice.pieces?.length === 2 && slice.pieces.every(
    p => p?.center?.length === 3 && p.center.every(Number.isFinite) && p.normal?.length === 3 && Math.abs(len(p.normal) - 1) < 0.001);
  const born = s.slice;
  check(validPieces(born), `${name}: two cut faces on the target, each with a world center and unit normal (${J(born)})`);
  if (!validPieces(born) || !bite) return;
  check(born.boneCaps > 0 && born.organCaps > 0, `${name}: bisected bones and organs (${born.boneCaps} bone caps, ${born.organCaps} organ caps)`);
  if (vertical) check(born.loose?.length === 0, `${name}: each arm stays with its own shoulder`);
  else check(born.loose?.length === 2, `${name}: both severed forearms are independent pieces`);
  const [a, b] = born.pieces;
  const alignment = Math.abs(dot3(a.normal, bite.cut.normal));
  check(dot3(a.normal, b.normal) < -0.98 && alignment > 0.98,
    `${name}: opposite cut faces follow the last blade plane (alignment ${alignment.toFixed(3)})`);
  // Measure the tilt in the player's frame. These zombies can face different world directions.
  const tilt = Math.abs(dot3(a.normal, yawed(front, 90)));
  check(vertical ? tilt > 0.95 : diagonal ? tilt > 0.18 && tilt < 0.95 : tilt < 0.08, `${name}: lateral component of the cut normal ${tilt.toFixed(3)}`);
  await stepN(6);
  await capture(`${name}-through`, { lock: false });
  const [afterTissues, afterGuts] = await countLayers();
  check(afterTissues === tissues + 2 && afterGuts === guts + 1,
    `${name}: both halves carry torn tissue and one spills gut (${tissues} -> ${afterTissues} tissue meshes, ${guts} -> ${afterGuts} gut meshes)`);
  await stepN(12);
  const spread = await evaluate("__sdfGame.saw().slice");
  check(!(await evaluate("__sdfGame.actorList()")).some(q => q.id === z.id), `${name}: the intact actor is retired`);
  check(validPieces(spread), `${name}: both halves persist after release`);
  if (!validPieces(spread)) return;
  if (!vertical) check(spread.loose?.length === 2 && spread.loose.every((arm, i) =>
    Math.abs(dot3(arm.normal, spread.pieces[1].normal)) < 0.99 && len(sub(arm.center, born.loose[i].center)) > 0.05),
    `${name}: severed limbs rotate and fall independently of the hips`);
  const [p, q] = spread.pieces, gap = len(sub(p.center, q.center));
  check(gap > len(sub(a.center, b.center)) + 0.05, `${name}: the halves separate (${gap.toFixed(3)} m between cut centers after 0.30 s)`);
  await evaluate("__sdfGame.setReticleVisible(false)");
  await closeShot(`${name}-spread`, lerp3(p.center, q.center, 0.5), unit(add(yawed(front, 25), [0, 0.18, 0])), 1.45, { paused: true });
  // Approach each exposed face from the player's side, keeping the lens in the gap between the halves.
  const luma = [];
  for (const [i, face] of spread.pieces.entries()) {
    const n = face.normal, toward = unit(sub(await eye(), face.center));
    const tangent = unit(sub(toward, mul(n, dot3(toward, n))));
    const off = unit(add(mul(n, Math.min(1.5, gap * 2)), tangent));
    const img = await closeShot(`${name}-face-${i + 1}`, face.center, off, 0.40, { paused: true });
    luma.push(+discLuma(img, [W / 2, H / 2], H / 10).toFixed(1));
  }
  await evaluate("__sdfGame.setReticleVisible(true)");
  note(`${name}: mean brightness at cut centers ${luma.join(", ")} / 255`);
  return { name, target, dist, tilt, born, spread, gap, luma };
}

/** THE DRY PHOTO: a scenario's own bite (`hold`: holdOn's options; `drive`: its ticks) again on a zombie nobody has
 *  touched, with the bleed switched off BEFORE the bite starts (setBleed(false) also drops the droplets and splats in
 *  the air), so no blood is ever spawned over the slot; shot while the saw is still in it, then let go, and the bleed
 *  put back as it was. `wantDist`: the eye-to-target distance the scenario's own stance had; a spare whose stance does
 *  not come out within 0.06 m of it (another room's zombie may stand against a wall) is passed over, untouched. */
async function dryShot(name, hold, drive, wantDist) {
  const was = (await evaluate("__sdfGame.bleed")).enabled;
  await evaluate("__sdfGame.setBleed(false)");
  const em0 = (await evaluate("__sdfGame.bleed")).emitters;
  let z = null, st = null; const passed = [];
  for (;;) {
    z = freshSpare(); if (!z) break;
    st = await holdOn(z, { ...hold, press: false });
    if (Math.abs(st.dist - wantDist) <= 0.06) break;
    passed.push(`${z.id}: ${st.dist}`);
  }
  if (passed.length) note(`${name}: spares passed over for their stance (eye to target, want ${wantDist}): ${passed.join(", ")}`);
  if (!z) { note(`${name}: no spare zombie outside the pool's room gives the stance: the dry photo is skipped`); await evaluate(`__sdfGame.setBleed(${was})`); return null; }
  await evaluate("__sdfGame.sawPress()");
  await drive();
  const s = await evaluate("__sdfGame.saw()");
  const cuts = (await woundsOf(z.id)).filter((w) => w.shape === "cut");
  const b = await evaluate("__sdfGame.bleed");
  note(`${name}: zombie ${z.id} (room ${z.room}), bleed off from before the bite: ${J({ eyeToTarget: st.dist, contactDist: s.contact?.dist, cut: s.cut, wounds: cuts.map((w) => ({ kerf: w.kerf, carveDepth: w.carveDepth, radius: w.radius, live: w.live })), bleed: b })}`);
  await capture(name);
  await letGo();
  await evaluate(`__sdfGame.setBleed(${was})`);
  return { z, s, cuts, bleed: b, emittersAdded: b.emitters - em0 };
}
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
/** How red the bar is on screen: the mean of (red - green) over the pixels within 6 px of the grip-to-nose line, from
 *  45% of the way out to 97% (the bar; nearer than that is the engine and the hands). 8-bit units. */
async function barRedness(img) {
  const rig = (await evaluate("__sdfGame.saw()")).rig;
  const g = await toPx(rig.grip), t = await toPx(rig.tip);
  if (!g || !t) return null;
  const dx = t[0] - g[0], dy = t[1] - g[1], L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L;
  let n = 0, sum = 0;
  for (let i = 45; i <= 97; i++) for (let k = -6; k <= 6; k++) {
    const x = Math.round(g[0] + dx * i / 100 + nx * k), y = Math.round(g[1] + dy * i / 100 + ny * k);
    if (x < 0 || y < 0 || x >= img.w || y >= img.h) continue;
    const c = px(img, x, y); sum += c[0] - c[1]; n++;
  }
  return n ? +(sum / n).toFixed(2) : null;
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
  // THE COMPILE CHECK, before any scenario: the walls' WGSL (saw-walls.ts) is generated text that nothing but a GPU
  // boot compiles. A WGSL error is a console error and usually a black body: say so here, with the compiler's lines,
  // and stop, instead of running eight scenarios against it.
  {
    const errs = await errorsSoFar();
    check(errs.length === 0, `boot: the march compiles ${SAW_PLAIN ? "under ?saw=plain" : "with the saw walls"} (${QUERY}; ${errs.length} console / device errors)`);
    if (errs.length) { for (const e of errs.slice(0, 12)) console.error(`  shader/console error: ${e}`); die(`boot: ${errs.length} errors before any scenario; the first is above`); }
  }
  out.query = QUERY;
  out.renderMode = await evaluate("__sdfGame.renderMode");
  out.torch = await evaluate(`__sdfGame.findObjects("flash|torch", 6)`);
  note(`render mode ${out.renderMode}; torch-ish objects ${J(out.torch)}`);
  // THE SAW'S MEAT IS WARMED FROM ITS FIRST EQUIP (game-meat-gib.ts MeatGibDeps.sawEquipped), not at boot: with the
  // meat mesh in and the boot slot's warm run out, the pool is counted, slot 9 selected, and the warm's steps counted.
  let warm0 = null;
  {
    let m = null;
    for (let i = 0; i < 100; i++) { m = await meatPoolSeam(); if (m.pool !== null && m.ready) break; await sleep(100); await stepOne(); }
    if (m?.pool && m.ready) warm0 = await warmQuiet();
    else note(`boot: meat-chunks.glb is not in after 10 s (${J(m)}): the warm after the equip is not measured (F fails on it)`);
  }
  // An empty stance: far from every zombie, so nothing is in the saw's reach.
  const sel = await evaluate(`__sdfGame.selectSlot("chainsaw")`);
  check(sel?.ok, `slot 9 selectable (${J(sel)})`);
  await stepN(40);
  if (warm0) {
    const warm1 = await warmQuiet();
    out.sawWarm = { before: warm0.made, after: warm1.made, steps: 40 + warm1.steps };
    check(warm1.made > warm0.made, `the saw's meat pool is warmed from the first equip: ${warm0.made} meshes before slot 9 (the boot slot's warm, quiet after ${warm0.steps} steps), ${warm1.made} after, the last made at most ${40 + warm1.steps} steps after the switch (40 of them stepped blind)`);
  }
  check(await sawLoaded(), "the saw's GLB and both hands load");
  { const b = (await evaluate("__sdfGame.saw()")).blood; check(b === 0, `the saw boots clean (blood ${b})`); }

  if (SLICE) {
    out.slice = [];
    for (const direction of ["still", "diagonal", "vertical"]) {
      out.slice.push(await sliceTorso(direction));
      await letGo();
    }
  }

  // A chest sweep outgrows a 45 cm wound (24 cm starting slot plus 21 cm of travel).
  if (SWEEP) {
    const z = fresh(), front = await frontOf(z.id);
    const target = add(add(z.pos, [0, 1.21, 0]), mul(front, 0.03));
    await standAt(target, front, Math.hypot(EYE_H - target[1], 0.58));
    await evaluate("__sdfGame.setAimPoint(-0.20, 0)");
    await stepN(3);
    await evaluate("__sdfGame.sawPress()");
    let previous, rollover, result;
    for (let k = 1; k <= 70; k++) {
      if (k > 10 && k <= 36) await evaluate(`__sdfGame.setAimPoint(${-0.20 + 0.42 * (k - 10) / 26}, 0)`);
      await stepOne();
      result = await evaluate("__sdfGame.saw()");
      if (result.throughs) break;
      const cut = result.cut;
      if (previous && cut && cut.cuts > previous.cuts) rollover = [previous.depth, cut.depth];
      previous = cut;
    }
    await evaluate("__sdfGame.sawRelease()");
    check(rollover && rollover[1] >= rollover[0] && rollover[0] > 0.05,
      `SWEEP: crossing wound slots preserves depth on the same drag (${J(rollover)})`);
    const slice = result.slice;
    check(result.lastThrough === "torso" && slice?.actorId === z.id && slice.pieces.length === 2 &&
        slice.boneCaps > 0 && Math.abs(slice.pieces[0].normal[1]) > 0.78 && previous?.actorId === z.id,
      `SWEEP: chest separates across the ribs (last cut ${J(previous)}, result ${result.lastThrough})`);
    await capture("SWEEP-through", { lock: false });
    await letGo();
  }

  // -------- WALK. Meet a moving enemy at the waist, lower chest and upper chest, using the game's walk and mouse.
  if (WALK) {
    const mouseK = await measureMouse();
    let [z] = await evaluate("__sdfGame.actorList()");
    for (const [height, track] of [[1.08, true], [1.21, true], [1.30, true], [1.21, false]]) {
      const label = "WALK-" + height + (track ? "" : "-fixed");
      const focus = add(z.pos, [0, height, 0]);
      await standAt(focus, await frontOf(z.id), Math.hypot(EYE_H - height, 1.2));
      await evaluate("__sdfGame.setFreeAim(false)");
      await evaluate("__sdfGame.setBleed(true)");
      await evaluate("__sdfGame.freeze(false)");
      await stepN(5);
      const before = await evaluate("__sdfGame.saw().throughs");
      check(await evaluate("__sdfGame.sawPress()"), `${label}: the trigger takes`);
      let s, first, longest = 0, moved = 0;
      for (let i = 0; i < 180; i++) {
        const [target] = await evaluate("__sdfGame.actorList()");
        if (!target) break;
        moved = Math.max(moved, len(sub(z.pos, target.pos)));
        // In the last run stop correcting the view as soon as the teeth touch.
        // Turning to follow every flinch can hide a level cut rolling vertical.
        if (track || !first) await turnTo(add(target.pos, [0, height, 0]), mouseK);
        if (!s || s.biteSec < H_BITE_SEC) await evaluate(`__sdfGame.walkTo(${target.pos[0]}, ${target.pos[2]})`);
        else await evaluate("__sdfGame.walkCancel()");
        await stepOne();
        s = await evaluate("__sdfGame.saw()");
        first ??= s.contact;
        longest = Math.max(longest, s.biteSec);
        if (s.throughs > before && s.lastThrough === "torso") break;
        if (i === 30) await capture(label + "-bite", { lock: false });
      }
      await evaluate("__sdfGame.sawRelease()");
      await evaluate("__sdfGame.walkCancel()");
      check(moved > 0.05 && first?.actorId === z.id,
        `${label}: moving zombie met the bar (moved ${moved.toFixed(3)} m, first hit ${first?.dist.toFixed(3)} m)`);
      const slice = s?.slice;
      const upright = Math.abs(slice?.pieces[0]?.normal[1] ?? 0);
      check(upright >= 0.65 && longest < 0.8,
        `${label}: a level approach gives a crosscut (vertical normal component ${upright.toFixed(3)}, ${longest.toFixed(2)} s)`);
      check(s?.throughs > before && s.lastThrough === "torso" && slice?.actorId === z.id && slice.pieces.length === 2,
        `${label}: torso separated (longest bite ${longest.toFixed(2)} s, last through ${s?.lastThrough})`);
      await stepN(10);
      await capture(label + "-through", { lock: false });
      await stepN(65);
      await capture(label + "-floor", { lock: false });
      await evaluate("__sdfGame.freeze(true)");
      await evaluate("__sdfGame.arena()");
      await stepN(18);
      const roster = await evaluate("__sdfGame.actorList()");
      const remain = await evaluate("__sdfGame.saw().slice");
      check(roster.length === 1 && roster[0].id !== z.id && !remain?.pieces.length && !remain?.loose.length,
        `${label}: arena respawn cleared the previous pieces`);
      z = roster[0];
    }
  }

  // -------- R. at rest.
  if (run("R")) {
    const z = bystander(); const t = await torsoOf(z.id), f = await frontOf(z.id);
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
    const z = bystander(); const t = await torsoOf(z.id), f = await frontOf(z.id);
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
    await evaluate("__sdfGame.sawPress()");
    // Sample the live bite before M3 can sever an off-centre limb and enter kickback.
    // Limb-through has its own checks below; this scenario tests free-aim contact.
    await stepN(20);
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
    check(d.bites >= 1, `B: a bite was counted (${d.bites})`);
    await letGo();
  }

  // -------- K. blood on the bar and the chain.
  if (run("K")) {
    // Measured 2026-12-07 (SAW_BLOOD_LOOK as committed: albedo 3.0, envKeep 0.12): 0.63 clean, 33.68 soaked.
    const K_RED_MARGIN = 16;
    // At rest the bar is edge-on and what shows is mostly the chain. Measured the same day: -9.83 clean, -0.28 soaked.
    const K_REST_MARGIN = 4;
    const blood = async () => (await evaluate("__sdfGame.saw()")).blood;
    note(`K: blood ${(await blood()).toFixed(3)} on the bar from the bites before`);
    await evaluate("__sdfGame.sawSetBlood(0)");
    const z = bystander(); const t = await torsoOf(z.id), f = await frontOf(z.id);
    await look(t, 3.0, f);
    await stepN(4);
    check(await blood() === 0, `K: sawSetBlood(0) cleans it (${await blood()})`);
    const restClean = await barRedness(await capture("K-saw-clean"));
    await evaluate("__sdfGame.sawPress()"); await stepN(30);
    const revClean = await barRedness(await capture("K-rev-clean"));
    await evaluate("__sdfGame.sawRelease()"); await stepN(40);
    await evaluate("__sdfGame.sawSetBlood(1)");
    await stepN(4);
    const restSoaked = await barRedness(await capture("K-saw-soaked"));
    await evaluate("__sdfGame.sawPress()"); await stepN(30);
    await evaluate("__sdfGame.sawSetBlood(1)");   // the half second of rev dried a hair of it
    await stepN(2);
    const revSoaked = await barRedness(await capture("K-chain-a"));
    await stepN(3);
    await capture("K-chain-b");
    await evaluate("__sdfGame.sawRelease()"); await stepN(40);
    out.k = { redness: { restClean, restSoaked, revClean, revSoaked } };
    note(`K: the bar's red minus green: ${J(out.k.redness)}`);
    check(revClean !== null && revSoaked !== null && revSoaked - revClean > K_RED_MARGIN, `K: a soaked bar is redder, revved, its face to the eye (red minus green ${revClean} clean -> ${revSoaked} soaked, a rise of ${(revSoaked - revClean).toFixed(2)} > ${K_RED_MARGIN})`);
    check(restClean !== null && restSoaked !== null && restSoaked - restClean > K_REST_MARGIN, `K: and at rest, the bar edge-on (${restClean} -> ${restSoaked}, a rise of ${restClean !== null && restSoaked !== null ? (restSoaked - restClean).toFixed(2) : "?"} > ${K_REST_MARGIN})`);
    // THE SOAK AND THE DRYING: a fresh body from another room (the pool's six are spoken for), the level from 0.
    await evaluate("__sdfGame.sawSetBlood(0)");
    let zb = null, st = null;
    for (;;) { zb = freshSpare(); if (!zb) break; st = await holdOn(zb, { rise: CHEST_RISE, press: false }); if (Math.abs(st.dist - BITE_D) <= 0.06) break; }
    if (!zb) fail("K: no spare zombie gives the bite's stance: the soak is not measured");
    else {
      await evaluate("__sdfGame.sawPress()");
      const trace = [];
      for (let i = 0; i < 4; i++) { await stepN(30); const d = await evaluate("__sdfGame.saw()"); trace.push({ blood: +d.blood.toFixed(3), biteSec: +d.biteSec.toFixed(2), event: d.cut?.eventId ?? null }); }
      const wet = await blood();
      await capture("K-ground");
      await evaluate("__sdfGame.sawRelease()");
      const wet1 = await blood();
      for (let i = 0; i < 10; i++) await evaluate("__sdfGame.step(60, 1 / 60)");
      const dry = await blood();
      out.k.soak = { zombie: zb.id, trace, wet, dry, ratio: dry / wet1, phase: await actorPhase(zb.id) };
      note(`K: the soak: ${J(out.k.soak)}`);
      check(wet >= 0.4 && wet <= 0.65, `K: two seconds of grinding soak the saw about half (blood ${wet.toFixed(3)} in 0.4..0.65; 0.3 a second from the moment the cut opens)`);
      check(Math.abs(dry / wet1 - Math.exp(-10 / 120)) < 0.01, `K: ten seconds let go dry it by exp(-10/120) (${wet1.toFixed(4)} -> ${dry.toFixed(4)}, ratio ${(dry / wet1).toFixed(4)} vs ${Math.exp(-10 / 120).toFixed(4)})`);
      await letGo();
    }
    await evaluate("__sdfGame.sawSetBlood(0)");
    await stepN(2);
  }

  // -------- C. a still bite is ONE cut that grows.
  if (run("C")) {
    const z = fresh();
    const w0 = (await woundsOf(z.id)).length;
    await evaluate("__sdfGame.setBleed(true)");   // the photo is looked at for blood
    // Every bite before this one was made with the bleed off, so the live emitters are this bite's.
    const em0 = (await evaluate("__sdfGame.bleed")).emitters;
    const st = await holdOn(z, { rise: CHEST_RISE, press: false });
    // FRAME TIME, a measurement for the notes (no threshold): the still frame drawn then fenced (timeDraws), the chest
    // filling the view, before the bite (no sawn wound on this body) and, below, with the saw in it.
    const msIdle = await timeDraws(60);
    const sC0 = await evaluate("__sdfGame.saw()");
    await evaluate("__sdfGame.sawPress()");
    // The first read at the stamp (the start depth), so the wound's growth shows; then the plan's 0.45 s and 0.95 s.
    let first = [], sF = null;
    for (let i = 0; i < 27; i++) {
      await stepOne();
      if (!first.length) { first = (await woundsOf(z.id)).filter((w) => w.shape === "cut"); if (first.length) sF = await evaluate("__sdfGame.saw()"); }
    }
    const s1 = await evaluate("__sdfGame.saw()");
    const early = (await woundsOf(z.id)).filter((w) => w.shape === "cut");
    await stepN(30);
    const s2 = await evaluate("__sdfGame.saw()");
    const late = (await woundsOf(z.id)).filter((w) => w.shape === "cut");
    const all = (await woundsOf(z.id)).length;
    out.c = { eyeToTarget: st.dist, barPitchDeg: s2.contact ? +(Math.asin(s2.contact.bar[1]) * 180 / Math.PI).toFixed(1) : null,
      biteSec: [sF?.biteSec, s1.biteSec, s2.biteSec], depth: [sF?.cut?.depth, s1.cut?.depth, s2.cut?.depth], len: [s1.cut?.len, s2.cut?.len],
      carveDepth: [first[0]?.carveDepth, early[0]?.carveDepth, late[0]?.carveDepth], radius: late[0]?.radius, kerf: late[0]?.kerf, normal: s2.cut?.normal, cuts: s2.cut?.cuts,
      contactDist: [s1.contact?.dist, s2.contact?.dist], limb: late[0]?.limb, phase: await actorPhase(z.id) };
    note(`C: ${J(out.c)}`);
    check(s1.cut && s1.cut.actorId === z.id && s1.cut.eventId > 0, `C: the bite holds a cut on the ring (event ${s1.cut?.eventId})`);
    check(early.length === 1 && late.length === 1, `C: one cut wound early and late (${early.length}, ${late.length})`);
    check(all === w0 + 1, `C: the hold cost one wound, not one a tick (${w0} -> ${all})`);
    check(late[0] && Math.abs(late[0].kerf - 0.035) < 1e-6, `C: the saw's kerf (${late[0]?.kerf})`);
    check(s1.cut && s2.cut && s2.cut.depth > s1.cut.depth + 0.05, `C: the bite deepened (${s1.cut?.depth.toFixed(3)} -> ${s2.cut?.depth.toFixed(3)} m)`);
    check(first[0] && late[0] && late[0].carveDepth > first[0].carveDepth, `C: and the wound on the body with it (${first[0]?.carveDepth?.toFixed(3)} at ${sF?.biteSec.toFixed(2)} s -> ${early[0]?.carveDepth?.toFixed(3)} -> ${late[0]?.carveDepth?.toFixed(3)} m)`);
    check(s1.cut && s2.cut && s2.cut.eventId === s1.cut.eventId && s2.cut.cuts === 1, `C: the same wound, rewritten (cuts ${s2.cut?.cuts})`);
    check(s2.cut && Math.abs(s2.cut.normal[1]) > 0.9, `C: a still saw cuts level (normal y ${s2.cut?.normal[1].toFixed(2)})`);
    check(early[0]?.live === true && late[0]?.live === true, `C: the open cut is live on the ring (${early[0]?.live}, ${late[0]?.live})`);
    // ONE EMITTER A CUT: the bite has bled twice by now (the stamp and a gout, SAW_CUT.goutSec 0.5), and both are the
    // one wound to the bleed registry, which keeps PER_BODY_EMITTER_CAP (6) a body: an emitter a gout would crowd the
    // body's other wounds out. (No seam counts emitters per body: this is the page's total, and the saw's own bite is
    // all that has bled on it. A body with other wounds bleeding beside the saw's is not staged here.)
    const bl = await evaluate("__sdfGame.bleed");
    out.c.emitters = [em0, bl.emitters]; out.c.droplets = bl.droplets;
    check(bl.emitters - em0 === 1, `C: the cut bleeds as ONE emitter, however many gouts (${em0} -> ${bl.emitters} live emitters after ${s2.biteSec.toFixed(2)} s; ${bl.droplets} droplets)`);
    const msBite = await timeDraws(60);
    out.c.frameMs = { idle: +msIdle.toFixed(2), bite: +msBite.toFixed(2) };
    console.log(`C: frame median ${msIdle.toFixed(2)} ms idle, ${msBite.toFixed(2)} ms in the bite (${SAW_PLAIN ? "?saw=plain" : "walls on"}; timeDraws(60) at ${W}x${H})`);
    // What was still compiling in the background when the frames were timed: a number read beside a compile is not
    // the settled frame's.
    note(`C: the background warm at the timing: ${J(await evaluate("__sdfGame.warmBackground()"))}`);
    check(late[0]?.sawn === true, `C: the cut is marked sawn (${late[0]?.sawn})`);
    // A chest is not a limb (milestone 3): a second of grinding, nothing goes through, and the flesh under the bar reads
    // as too thick to (SAW_THROUGH.maxThick).
    check(s2.throughs === sC0.throughs && s2.thick === THROUGH.maxThick && s2.near === 0, `C: a chest does not go through (${sC0.throughs} -> ${s2.throughs} throughs after ${s2.biteSec.toFixed(2)} s; thick ${s2.thick} = maxThick ${THROUGH.maxThick}; near ${s2.near})`);
    await capture("C-still-bite");
    await letGo();
    const after = (await woundsOf(z.id)).filter((w) => w.shape === "cut");
    check(after.length === 1 && !after[0].live, `C: let go, the cut stays and is settled (${after.length} cut, live ${after[0]?.live})`);
    // The slot itself: the same hold on another zombie, the bleed off from before the bite.
    const dry = await dryShot("C-still-bite-dry", { rise: CHEST_RISE }, () => stepN(57), st.dist);
    if (dry) check(dry.cuts.length === 1 && dry.bleed.droplets === 0 && dry.emittersAdded <= 0, `C dry: one cut and no blood spawned (${dry.cuts.length} cut, ${dry.bleed.droplets} droplets, ${dry.emittersAdded} emitters added)`);
    if (dry) { check(dry.cuts[0]?.sawn === true, `C dry: the cut is marked sawn (${dry.cuts[0]?.sawn})`); await sideShot("C-walls-side-dry", dry.z); await interiorShot("C-interior-dry", dry.z); }
    await evaluate("__sdfGame.setBleed(false)");   // as booted, for the scenarios after
  }

  // -------- D. dragging steers: the aim walks UP the torso.
  if (run("D")) {
    const z = fresh();
    await evaluate("__sdfGame.setBleed(true)");
    const drag = async () => { for (let i = 1; i <= 8; i++) { await evaluate(`__sdfGame.setAimPoint(0, ${(D_AIM_Y0 + (D_AIM_Y1 - D_AIM_Y0) * i / 8).toFixed(3)})`); await stepN(3); } };
    const st = await holdOn(z, { aim: [0, D_AIM_Y0] });
    await stepN(21);
    const s0 = await evaluate("__sdfGame.saw()");
    const len0 = s0.cut?.len ?? NaN;
    await drag();
    const s = await evaluate("__sdfGame.saw()");
    const cuts = (await woundsOf(z.id)).filter((w) => w.shape === "cut");
    const open = cuts.find((w) => w.live);
    out.d = { len: [len0, s.cut?.len], normal: s.cut?.normal, cuts: s.cut?.cuts, depth: s.cut?.depth, cutWounds: cuts.length,
      wound: open ? { kerf: open.kerf, carveDepth: open.carveDepth, radius: open.radius } : null,
      contactRoseM: s0.contact && s.contact ? +(s.contact.point[1] - s0.contact.point[1]).toFixed(3) : null,
      contactDist: [s0.contact?.dist, s.contact?.dist], limbs: cuts.map((w) => w.limb), phase: await actorPhase(z.id) };
    note(`D: ${J(out.d)}`);
    // The room is measured ACROSS the bar (the cut's length less its start), not by the contact's rise: the bar points
    // down at the belly, so part of the rise is along it.
    check(s.cut && s.cut.len - len0 < D_ROOM - 0.03, `D: the drag is inside one cut's room (${(s.cut?.len - len0).toFixed(3)} m across the bar of ${D_ROOM.toFixed(2)} m; the contact rose ${out.d.contactRoseM} m)`);
    check(s.cut && s.cut.len > len0 + 0.05, `D: the drag lengthened the cut (${len0.toFixed(3)} -> ${s.cut?.len.toFixed(3)} m)`);
    check(s.cut && Math.abs(s.cut.normal[1]) < 0.5, `D: an upward drag stands the blade plane up (normal y ${s.cut?.normal[1].toFixed(2)})`);
    check(s.cut && s.cut.cuts <= 3, `D: within the bite's cap (${s.cut?.cuts} cuts)`);
    check(s.cut?.cuts === 1 && cuts.length === 1, `D: a drag inside one cut's length is still ONE wound (${s.cut?.cuts} cuts, ${cuts.length} cut wounds)`);
    check(open && Math.abs(open.kerf - 0.035) < 1e-6, `D: at this length the slot is the saw's full kerf (${open?.kerf}, half-length ${open?.radius?.toFixed(3)} m)`);
    check(open?.sawn === true, `D: the cut is marked sawn (${open?.sawn})`);
    await capture("D-dragged-bite");
    await letGo();
    // The slot itself: the same drag on another zombie, the bleed off from before the bite.
    // MID=1 (env; photos only, no check): the dry drag is also shot after its fifth and sixth aim steps, three ticks
    // (one or two rewrites of the cut) apart, to see whether the walls' fingers hold from one rewrite to the next.
    const dragMid = async () => { for (let i = 1; i <= 8; i++) { await evaluate(`__sdfGame.setAimPoint(0, ${(D_AIM_Y0 + (D_AIM_Y1 - D_AIM_Y0) * i / 8).toFixed(3)})`); await stepN(3); if (i === 5 || i === 6) await capture(`D-dragged-bite-dry-mid${i}`); } };
    const dry = await dryShot("D-dragged-bite-dry", { aim: [0, D_AIM_Y0] }, async () => { await stepN(21); await (process.env.MID === "1" ? dragMid() : drag()); }, st.dist);
    if (dry) check(dry.cuts.length === 1 && dry.bleed.droplets === 0 && dry.emittersAdded <= 0, `D dry: one cut and no blood spawned (${dry.cuts.length} cut, ${dry.bleed.droplets} droplets, ${dry.emittersAdded} emitters added)`);
    if (dry) { check(dry.cuts[0]?.sawn === true, `D dry: the cut is marked sawn (${dry.cuts[0]?.sawn})`); await sideShot("D-walls-side-dry", dry.z); await interiorShot("D-interior-dry", dry.z); }
    await evaluate("__sdfGame.setBleed(false)");   // as booted, for the scenarios after
  }

  // -------- F. flesh off the cut.
  if (run("F")) {
    const meatSeam = meatPoolSeam;
    const byTag = async () => { const t = {}; for (const g of (await evaluate("__sdfGame.debris()")).meshGibs) t[g.tag] = (t[g.tag] ?? 0) + 1; return t; };
    // 1. The meat mesh is in (until it is the saw throws nothing).
    let m = null;
    for (let i = 0; i < 100; i++) { m = await meatSeam(); if (m.pool !== null && m.ready) break; await sleep(100); await stepOne(); }
    if (!(m?.pool && m.ready)) fail(`F: meat-chunks.glb is not in after 10 s (${J(m)}): the saw throws nothing, and nothing below is measured`);
    else {
      // The pool's warm makes one mesh a step (game-meat-gib.ts warmPoolStep): step until it has made none for 40.
      // The saw's keys are wanted from the equip at boot, so this is normally quiet at once; a body that changed room
      // since is warmed again here.
      const { made, steps: warmSteps } = await warmQuiet();
      note(`F: the meat pool's warm: ${made} meshes made, quiet after ${warmSteps} more steps (boot's steps came first)`);
      const was = (await evaluate("__sdfGame.bleed")).enabled;
      const blood0 = (await evaluate("__sdfGame.saw()")).blood;
      // The bleed is OFF for the photos (as booted): with it on the cut's own gouts cover the view and the chunks
      // with them (looked at 2026-12-07). FLESH_WET=1 (env) switches it on: the bite as played, chunk trails and all.
      await evaluate(`__sdfGame.setBleed(${process.env.FLESH_WET === "1"})`);
      const FLESH_OFF = process.env.FLESH_OFF === "1";
      // FLESH_OFF: a measurement run, the flesh checks are printed and not counted.
      const check = FLESH_OFF ? (ok, msg) => note(`(FLESH_OFF: not checked, ${ok ? "would pass" : "would fail"}) ${msg}`) : globalThis.__gateCheck;
      if (FLESH_OFF) await evaluate("__sdfGame.sawSetFlesh(false)");
      /** The still frame's cost and what is in it: the saw's chunks live, flying and inside the frame, the droplets,
       *  and how many of the flying chunks have a blood-trail clock (game-tick's emitTrails ran for them). */
      const fleshFrame = async (label) => {
        const ms = await timeDraws(60);
        const r = await evaluate(`(() => { const m = __sdfGame.meatChunks(), b = __sdfGame.bleed, ids = new Set(b.trailIds); const fly = m.saw.filter((g) => !g.settled);
          const inFrame = fly.filter((g) => { const n = __sdfGame.flail.toScreen(g.pos[0], g.pos[1], g.pos[2]); return n && Math.abs(n[0]) < 1 && Math.abs(n[1]) < 1; });
          return { live: m.saw.length, flying: fly.length, inFrame: inFrame.length, trailing: fly.filter((g) => ids.has(0x20000000 + g.id)).length, meshTrails: b.trailIds.filter((i) => i >= 0x20000000).length, droplets: b.droplets, emitters: b.emitters, bleed: b.enabled }; })()`);
        console.log(`F frame [${label}]: median ${ms.toFixed(2)} ms (timeDraws(60) at ${W}x${H}; ${SAW_PLAIN ? "?saw=plain" : "walls on"}; flesh ${FLESH_OFF ? "OFF" : "on"}) ${J(r)}`);
        return { ms, ...r };
      };
      let zf = null, st = null;
      for (;;) { zf = freshSpare(); if (!zf) break; st = await holdOn(zf, { rise: CHEST_RISE, press: false }); if (Math.abs(st.dist - BITE_D) <= 0.06) break; }
      if (!zf) fail("F: no spare zombie gives the bite's stance: the flesh is not measured");
      else {
        // 2. Before the bite.
        const tags0 = await byTag(), pool0 = (await meatSeam()).pool, thrown0 = (await evaluate("__sdfGame.saw()")).fleshThrown;
        // The bites before this one (K, C, D and their dry twins) threw theirs: the pool may be full already, never over.
        const frame0 = (await evaluate("__sdfGame.meatChunks()")).simFrame;
        check((tags0["saw-meat"] ?? 0) <= 10, `F: before the bite the saw's pool is inside its cap (${J(tags0)}; the earlier scenarios' bites threw theirs)`);
        // 3. Three simulated seconds of bite, the photo half way.
        const frames = { idle: await fleshFrame("before the press") };
        await evaluate("__sdfGame.sawPress()");
        // FLESH_TRACE=1 (env): where each flying chunk is on screen (NDC, null behind the eye) every 6 steps.
        const traceFlesh = async (n) => {
          if (process.env.FLESH_TRACE !== "1") return stepN(n);
          for (let i = 0; i < n; i++) {
            await stepOne();
            if (i % 6) continue;
            const row = await evaluate(`__sdfGame.meatChunks().saw.filter((g) => !g.settled).map((g) => ({ id: g.id, size: g.size, pos: g.pos.map((c) => +c.toFixed(2)), ndc: (__sdfGame.flail.toScreen(g.pos[0], g.pos[1], g.pos[2]) ?? []).map((c) => +c.toFixed(2)), draws: [g.inScene, g.visible, g.mask] }))`);
            note(`F trace +${i}: ${J(row)}`);
          }
        };
        // The mid photo wants a chunk in the frame: each crosses the view in about a sixth of a second (thrown along
        // the chain, across the screen, and out toward the player), so a fixed step usually photographs none. From
        // 1 s in, step until a flying one is well inside the frame and at least 4 steps out of the cut (at most 0.7 s
        // more).
        await traceFlesh(60);
        let midSteps = 60, inFrame = [];
        const flying = () => evaluate(`(() => { const m = __sdfGame.meatChunks(); return m.saw.filter((g) => !g.settled && m.simFrame - g.frame >= 4); })().map((g) => ({ id: g.id, ndc: __sdfGame.flail.toScreen(g.pos[0], g.pos[1], g.pos[2]) })).filter((g) => g.ndc && Math.abs(g.ndc[0]) < 0.6 && Math.abs(g.ndc[1]) < 0.6)`);
        for (; midSteps < 102; midSteps++) { inFrame = await flying(); if (inFrame.length) break; await stepOne(); }
        note(`F: the mid photo is ${midSteps} steps into the hold, ${inFrame.length} flying chunk(s) well inside the frame: ${J(inFrame.map((g) => ({ id: g.id, px: ndcPx(g.ndc).map(Math.round) })))}`);
        const midGibs = (await evaluate("__sdfGame.debris()")).meshGibs.filter((g) => g.tag === "saw-meat");
        const e = await eye();
        const midDist = midGibs.map((g) => +len(sub(g.pos, e)).toFixed(2));
        note(`F mid: eye ${f2(e)}; chunks ${J(await evaluate(`__sdfGame.meatChunks().saw.map((g) => ({ id: g.id, size: g.size, v: g.variant, pos: g.pos.map((c) => +c.toFixed(2)), ndc: (__sdfGame.flail.toScreen(g.pos[0], g.pos[1], g.pos[2]) ?? []).map((c) => +c.toFixed(2)), from: g.from.map((c) => +c.toFixed(2)), draws: [g.inScene, g.visible, g.mask] }))`))}`);
        await capture("F-flesh-mid");
        frames.mid = { step: midSteps, ...(await fleshFrame(`the mid photo, ${midSteps} steps in`)) };
        if (process.env.FLESH_TRACE === "1") for (const k of [2, 4, 6]) { await stepN(2); midSteps += 2; await capture(`F-flesh-mid+${k}`); }
        if (midSteps < 120) { await traceFlesh(120 - midSteps); midSteps = 120; frames.at2s = await fleshFrame("2 s into the hold"); }
        await traceFlesh(180 - midSteps);
        const s = await evaluate("__sdfGame.saw()");
        const tags1 = await byTag(), pool1 = (await meatSeam()).pool;
        const gibs = (await evaluate("__sdfGame.debris()")).meshGibs.filter((g) => g.tag === "saw-meat");
        const thrown = s.fleshThrown - thrown0;
        out.f = { frames, zombie: zf.id, room: zf.room, eyeToTarget: st.dist, thrown, biteSec: s.biteSec, cuts: s.cut?.cuts, tags: [tags0, tags1], pool: [pool0, pool1],
          midEyeDist: midDist, phase: await actorPhase(zf.id),
          chunks: gibs.map((g) => ({ pos: g.pos.map((c) => +c.toFixed(2)), floorY: g.floorY, settled: g.settled })) };
        note(`F: ${J(out.f)}`);
        check(thrown >= 10 && thrown <= 16, `F: three seconds of bite throw on the flesh clock (${thrown} throws in 10..16; ${s.biteSec.toFixed(2)} s on the body)`);
        const n = tags1["saw-meat"] ?? 0;
        const mine = (await evaluate("__sdfGame.meatChunks().saw")).filter((g) => g.frame >= frame0).length;
        check(n > 0 && n <= 10 && mine === Math.min(thrown, 10), `F: the chunks are in the saw's own pool, inside its cap, the oldest out first (${n} live, ${mine} of them this bite's ${thrown}, cap 10)`);
        check((tags1.meat ?? 0) === (tags0.meat ?? 0), `F: the saw evicted none of the crater pool (${tags0.meat ?? 0} -> ${tags1.meat ?? 0} 'meat' chunks)`);
        const bad = gibs.filter((g) => !g.pos.every(Number.isFinite) || g.pos[1] < g.floorY - 0.05);
        check(bad.length === 0, `F: every chunk is finite and on or above its floor (${bad.length} bad of ${gibs.length}${bad.length ? ": " + J(bad[0]) : ""})`);
        // 4. Half a second after letting go.
        await evaluate("__sdfGame.sawRelease()");
        await stepN(30);
        await capture("F-flesh-after");
        // Where they came down: the eye turned to the settled chunks' middle, from 1.6 m.
        {
          const down = (await evaluate("__sdfGame.meatChunks().saw")).filter((g) => g.settled);
          if (down.length) {
            const c = mul(down.reduce((m, g) => add(m, g.pos), [0, 0, 0]), 1 / down.length), pe = await eye();
            await look(c, 1.9, [pe[0] - c[0], 0, pe[2] - c[2]]);
            await stepN(2);
            note(`F: ${down.length} chunks on the floor, their middle ${f2(c)}; on screen at ${J(await Promise.all(down.map(async (g) => (await toPx(g.pos))?.map(Math.round) ?? null)))}`);
            await capture("F-flesh-floor");
          } else note("F: no chunk has settled half a second after letting go: the floor photo is skipped");
        }
        check((await evaluate("__sdfGame.saw()")).fleshThrown === s.fleshThrown, `F: let go, the throws stop (${s.fleshThrown})`);
        // 5. The warm covered the saw's buckets: no mesh was built in the bite.
        check(pool1.missed === pool0.missed, `F: no chunk's mesh was built in the bite (the pool's missed ${pool0.missed} -> ${pool1.missed}; made ${pool0.made} -> ${pool1.made}, reused ${pool0.reused} -> ${pool1.reused})`);
        await letGo();
      }
      if (FLESH_OFF) await evaluate("__sdfGame.sawSetFlesh(true)");
      // As the scenarios after would have found it without F.
      await evaluate(`__sdfGame.sawSetBlood(${blood0})`);
      await evaluate(`__sdfGame.setBleed(${was})`);
      await stepN(2);
    }
  }

  // -------- T. a forearm goes through.
  if (run("T")) {
    const NOTHROUGH = process.env.T_NOTHROUGH === "1";
    const was = (await evaluate("__sdfGame.bleed")).enabled;
    const blood0 = (await evaluate("__sdfGame.saw()")).blood;
    await evaluate("__sdfGame.setBleed(false)");
    // The stance. A frozen zombie's arms hang, the forearm's middle 0.65 m under the eye: from BITE_D the player would
    // stand inside the body and the bar would run down the limb. From T_D the eye is 0.55 m out and the bar crosses
    // the forearm at about 45 degrees; from the body's front-left, so the stump is seen from the side after.
    let z = null, fa = null, dist = 0, from = null; const passed = [];
    for (;;) {
      z = freshSpare(); if (!z) break;
      fa = await limbBar(z.id, "foreArm.l");
      if (!fa) { passed.push(`${z.id}: not the zombie's body`); continue; }
      const m = lerp3(fa.a, fa.b, 0.5), tc = await torsoOf(z.id), f = await frontOf(z.id);
      const outward = unit([m[0] - tc[0], 0, m[2] - tc[2]]);
      from = unit(add(f, outward));
      dist = await standAt(m, from, T_D);
      if (Math.abs(dist - T_D) <= 0.06) break;
      passed.push(`${z.id}: ${dist}`);
    }
    if (passed.length) note(`T: spares passed over for their stance (eye to the forearm, want ${T_D}): ${passed.join(", ")}`);
    if (!z) fail("T: no spare zombie gives the stance on its forearm: nothing is measured");
    else {
      const mid = lerp3(fa.a, fa.b, 0.5);
      note(`T: zombie ${z.id} (room ${z.room}); the left forearm is prim ${fa.i}, ${f2(fa.a)} -> ${f2(fa.b)} (${len(sub(fa.b, fa.a)).toFixed(3)} m, radius ${fa.radius} -> ${fa.radiusB}); the eye ${dist} m from its middle, from ${f2(from)}`);
      const wounds0 = await woundsFull(z.id), chunks0 = await liveChunks(), live0 = (await evaluate("__sdfGame.chunkCounts()")).live;
      const s0 = await evaluate("__sdfGame.saw()");
      await capture("T-forearm-before");
      const msIdle = await timeDraws(60);
      // A piece that has come to rest is baked and leaves the live list: where it was last seen is where it lies.
      const seen = async () => { const id = out.t?.piece?.id; if (id === undefined) return; const c = (await liveChunks()).find((q) => q.id === id); if (c) out.t.piece.last = c.pos; };
      const run1 = await sawUntilThrough(z, fa.i, NOTHROUGH ? { stopSec: THROUGH.minSec - 0.07 } : {});
      const last = run1.rows[run1.rows.length - 1], prev = run1.rows[run1.rows.length - 2] ?? last;
      const trace = run1.rows.filter((_, k) => k % 6 === 0 || k >= run1.rows.length - 2).map((r) => `${r.biteSec.toFixed(2)}s ${r.phase} depth ${r.cut?.depth?.toFixed(3) ?? "-"} thick ${r.thick.toFixed(3)} near ${r.near.toFixed(2)}`);
      note(`T: the bite: cut open at step ${run1.open}, through at step ${run1.through}; ${trace.join(" | ")}`);
      const firstCut = run1.cutOn;
      if (NOTHROUGH) {
        const ms = await timeDraws(60);
        out.t = { control: true, frameMs: { idle: +msIdle.toFixed(2), bite: +ms.toFixed(2) }, biteSec: last.biteSec, near: last.near };
        console.log(`T (T_NOTHROUGH, the control): frame median ${msIdle.toFixed(2)} ms before the press, ${ms.toFixed(2)} ms in the bite ${last.biteSec.toFixed(2)} s old, not through (timeDraws(60) at ${W}x${H}; ${SAW_PLAIN ? "?saw=plain" : "walls on"})`);
        await capture("T-forearm-nothrough");
      } else if (run1.through < 0) {
        fail(`T: the forearm did not go through in ${run1.rows.length} steps (the cut on ${J(firstCut)}; last: ${J({ phase: last.phase, thick: last.thick, near: last.near, biteSec: last.biteSec, cut: last.cut, contact: last.contact })})`);
        await capture("T-forearm-not-through");
      } else {
        // The step it happened on.
        const chunksT = await liveChunks(), woundsT = await woundsFull(z.id);
        const born = chunksT.filter((c) => !chunks0.some((q) => q.id === c.id));
        const stubT = await primAt(z.id, fa.i);
        const hand = await evaluate(`(() => { const b = __sdfGame.zombie(${z.id}).body; return b.prims.map((p, k) => ({ k, bone: p.bone ?? "", limb: p.limb, dead: !!p.dead })).filter((p) => p.limb === "armL" && p.k > ${fa.i}); })()`);
        const armPrims = await evaluate(`__sdfGame.flail.limbAlive(${z.id}, "armL")`);
        // Where the blade plane crossed the limb, on the pose and the cut of the step before.
        const x = crossing(prev.bar.a, prev.bar.b, prev.contact.point, prev.cut.normal);
        const stumps = woundsT.filter((w) => w.crown && !wounds0.some((q) => q.eventId === w.eventId));
        const slotLeft = woundsT.filter((w) => w.shape === "cut" && w.prim === fa.i);
        // The step after: the piece's velocity from two positions, and the photo.
        const msBefore = null;
        const r2 = await sawTick(z.id, fa.i);
        const chunksT2 = await liveChunks();
        const p1 = born[0], p2 = p1 ? chunksT2.find((c) => c.id === p1.id) : null;
        const v = p1 && p2 ? mul(sub(p2.pos, p1.pos), 60) : null;
        const chain = prev.contact.chain;
        const jump = p1?.torn?.[0] ? len(sub(p1.torn[0], x.at)) : null;
        out.t = { zombie: z.id, room: z.room, eyeToForearm: dist, openStep: run1.open, throughStep: run1.through, biteSec: prev.biteSec + 1 / 60, cutOpenSec: (run1.through - run1.open) / 60,
          thick: prev.thick, depth: prev.cut.depth, cutT: +x.t.toFixed(3), cutTc: +x.tc.toFixed(3), at: x.at, contact: prev.contact.point, contactToAt: +len(sub(prev.contact.point, x.at)).toFixed(3),
          stub: { a: stubT.a, b: stubT.b, len: +len(sub(stubT.b, stubT.a)).toFixed(3), stub: stubT.stub, dead: stubT.dead }, hand, armPrims,
          stumps: stumps.map((w) => ({ prim: w.prim, limb: w.limb, pos: w.pos, radius: w.radius, carveDepth: w.carveDepth, carved: w.carved, inward: w.inward, off: +len(sub(w.pos, x.at)).toFixed(4) })),
          piece: p1 ? { id: p1.id, pos: p1.pos, torn: p1.torn, vel: p1.vel, v2: v, jump } : null, chain, live: [live0, last.live], phase: last.phase, cut: last.cut, firstCut };
        note(`T: ${J(out.t)}`);
        check(last.lastThrough === "limb", `T: the cut went through, and took a limb (${last.lastThrough}; step ${run1.through}, the bite ${out.t.biteSec.toFixed(2)} s old)`);
        check(out.t.biteSec >= THROUGH.minSec - 1e-6 && out.t.cutOpenSec >= THROUGH.minSec - 0.1, `T: after at least SAW_THROUGH.minSec of bite (${out.t.biteSec.toFixed(3)} s on the body >= ${THROUGH.minSec}; the cut open ${out.t.cutOpenSec.toFixed(3)} s)`);
        check(firstCut.length === 1 && firstCut[0].prim === fa.i, `T: the cut was on the forearm's own prim (${J(firstCut)}, the forearm is ${fa.i})`);
        check(armPrims > 0 && stubT.stub && !stubT.dead && hand.length > 0 && hand.every((p) => p.dead), `T: the arm is alive (${armPrims} live prims), the forearm is a stub (stub ${stubT.stub}, dead ${stubT.dead}), the hand is gone (${hand.filter((p) => p.dead).length} of ${hand.length} hand prims dead)`);
        check(len(sub(stubT.b, stubT.a)) < len(sub(fa.b, fa.a)) * (x.tc + 0.02) && len(sub(stubT.a, prev.bar.a)) < 0.01, `T: the stub ends where the bar was, not at the elbow or the wrist (${len(sub(stubT.b, stubT.a)).toFixed(3)} m of ${len(sub(fa.b, fa.a)).toFixed(3)} m, the cut at ${x.tc.toFixed(2)} along it)`);
        check(last.live === live0 + 1 && born.length === 1, `T: one more live chunk (${live0} -> ${last.live}; ${born.length} new)`);
        check(stumps.length === 1 && stumps[0].limb === "armL" && stumps[0].prim === fa.i && len(sub(stumps[0].pos, x.at)) < 0.03, `T: one new crowned wound on the arm, where the blade plane crossed the limb (${stumps.length} new, ${stumps[0] ? `${len(sub(stumps[0].pos, x.at)).toFixed(4)} m off the crossing, on prim ${stumps[0].prim} (${stumps[0].limb}), a cap: ${stumps[0].carved}` : "none"}; the bar's contact on the skin was ${out.t.contactToAt} m from it)`);
        check(slotLeft.length === 0, `T: the saw's own cut is off the ring (${slotLeft.length} cut wounds left on the stub)`);
        check(last.phase === "through" && last.cut === null, `T: the saw is kicked back and the bite is over on that step (${last.phase}, cut ${J(last.cut)})`);
        check(v && dot3(v, chain) > 0 && p1 && dot3(p1.vel, chain) > 0, `T: the piece leaves along the chain (velocity ${v ? f2(v) : "?"} m/s over its first step, ${p1 ? f2(p1.vel) : "?"} as launched; the chain ran ${f2(chain)}; dot ${v ? dot3(v, chain).toFixed(2) : "?"})`);
        note(`T: THE PIECE'S PLACEMENT: its torn end starts ${jump === null ? "?" : (jump * 100).toFixed(1) + " cm"} from where the blade plane crossed the limb (torn ${p1?.torn?.[0] ? f2(p1.torn[0]) : "?"}, the crossing ${f2(x.at)}); its centre ${p1 ? f2(p1.pos) : "?"}`);
        const msCut = await timeDraws(60);
        out.t.frameMs = { idle: +msIdle.toFixed(2), afterSever: +msCut.toFixed(2) };
        console.log(`T: frame median ${msIdle.toFixed(2)} ms before the press, ${msCut.toFixed(2)} ms on the step after the sever, the stump and the piece in view (timeDraws(60) at ${W}x${H}; ${SAW_PLAIN ? "?saw=plain" : "walls on"}); warm ${J(await evaluate("__sdfGame.warmBackground()"))}`);
        await capture("T-forearm-through");
        // The trigger still held, the bar where the stub is: nothing is ground while the saw is kicked back.
        let kickBites = 0, kickCuts = 0, kickSteps = 0;
        for (; kickSteps < 40; kickSteps++) { const r = await sawTick(z.id, fa.i); if (r.phase !== "through") break; if (r.cut) kickCuts++; kickBites = r.bites - r2.bites; }
        await seen();
        check(kickSteps >= Math.floor(THROUGH.throughSec * 60) - 3 && kickCuts === 0 && kickBites === 0, `T: held on the stub, no bite opens while the saw is kicked back (${kickSteps + 1} steps of 'through', ${kickCuts} with a cut, ${kickBites} new bites)`);
        await capture("T-forearm-kick-end");
      }
      await evaluate("__sdfGame.sawRelease()");
      await stepN(30 - (NOTHROUGH ? 0 : 20));
      await evaluate("__sdfGame.setAimPoint(0, 0)"); await evaluate("__sdfGame.setFreeAim(false)");
      if (!NOTHROUGH && run1.through >= 0) {
        // Half a second after: the stump, from where the player stood and from close in.
        const stub = await primAt(z.id, fa.i);
        const end = stub.b;
        await look(end, T_D, from);
        await stepN(2);
        const img = await capture("T-forearm-stump");
        const c = await toPx(end); if (c) cropOut(img, c, 420, 420, `T-forearm-stump-crop${SUFFIX}`);
        const ax = unit(sub(stub.b, stub.a));
        const tilt = (deg, sideways) => { const a = deg * Math.PI / 180; return unit(add(mul(ax, Math.cos(a)), mul(sideways, Math.sin(a)))); };
        // Into the stump's end, 35 degrees off the limb's own line toward where the player stood; and square from the side.
        await closeShot("T-stump-close", end, tilt(35, from));
        await closeShot("T-stump-side", end, tilt(85, from), 0.45);
        const ws = (await woundsFull(z.id)).filter((w) => w.limb === "armL");
        note(`T: the arm's wounds half a second on: ${J(ws.map((w) => ({ prim: w.prim, shape: w.shape, crown: w.crown, radius: w.radius, carveDepth: w.carveDepth, pos: w.pos })))}`);
        // Bone: what is left of the forearm's bone on the body, against the stub's end (nothing may reach past it).
        const bones = await evaluate(`(() => { const z = __sdfGame.zombie(${z.id}); const B = z.posed().bonePrims, R = z.body.bonePrims; return B.map((p, k) => ({ k, bone: p.bone ?? null, limb: p.limb, dead: !!R[k]?.dead, stub: !!R[k]?.stub, a: [...p.a], b: [...p.b] })).filter((p) => p.limb === "armL"); })()`);
        const past = bones.filter((p) => !p.dead).map((p) => ({ k: p.k, bone: p.bone, stub: p.stub, past: +Math.max(dot3(sub(p.a, end), ax), dot3(sub(p.b, end), ax)).toFixed(4) }));
        out.t.bones = past;
        note(`T: the arm's live bone prims, and how far each reaches past the stub's flesh end along the limb (m; the flesh's round end adds its radius ${stub.radiusB}): ${J(past)}`);
        check(past.every((p) => p.past < stub.radiusB + 0.005), `T: no live bone reaches past the stump (the farthest ${Math.max(...past.map((p) => p.past)).toFixed(4)} m past the stub's endpoint, inside its round end of ${stub.radiusB} m)`);
        // The piece, where it came down.
        for (let k = 0; k < 90; k++) { await stepOne(); await seen(); }
        const pc = out.t.piece?.last;
        // From the side of the body it came off (another body may stand the other side of it).
        if (pc) { const zp = (await evaluate("__sdfGame.actorList()")).find((q) => q.id === z.id).pos; await look(pc, 1.0, [zp[0] - pc[0], 0, zp[2] - pc[2]]); await stepN(4); await capture("T-piece"); note(`T: the piece where it came down: ${f2(pc)}`); }
      }
      await evaluate(`__sdfGame.sawSetBlood(${blood0})`);
    }
    await evaluate(`__sdfGame.setBleed(${was})`);
    await stepN(2);
  }

  // -------- P. the pull: no move keys, the bite draws the player in and stops short.
  if (run("P")) {
    const z = fresh();
    const st = await holdOn(z, { dist: PULL_D, rise: CHEST_RISE, press: false });
    const zp = (await evaluate("__sdfGame.actorList()")).find((q) => q.id === z.id).pos;
    const gap = async () => { const p = (await evaluate("__sdfGame.pose()")).pos; return Math.hypot(p[0] - zp[0], p[2] - zp[2]); };
    const p0 = (await evaluate("__sdfGame.pose()")).pos;
    // No bite, no pull: the stance holds with the trigger up.
    await stepN(10);
    const pIdle = (await evaluate("__sdfGame.pose()")).pos;
    const idle = Math.hypot(pIdle[0] - p0[0], pIdle[2] - p0[2]);
    check(idle < 1e-3, `P: with the trigger up the player stands still (${idle.toFixed(4)} m in 10 ticks)`);
    await evaluate("__sdfGame.sawPress()");
    const gaps = [await gap()]; let firstDist = null, retreat = 0;
    for (let i = 0; i < 54; i++) {
      await stepOne();
      const g = await gap(); retreat = Math.max(retreat, g - Math.min(...gaps)); gaps.push(g);
      if (firstDist === null) firstDist = (await evaluate("__sdfGame.saw()")).contact?.dist ?? null;
    }
    const p1 = (await evaluate("__sdfGame.pose()")).pos;
    const s = await evaluate("__sdfGame.saw()");
    const went = Math.hypot(p1[0] - p0[0], p1[2] - p0[2]);
    // Settled: the last 0.25 s of the 0.9 s.
    const tail = gaps.slice(-15), tailMove = Math.max(...tail) - Math.min(...tail);
    out.p = { eyeToTarget: st.dist, went: +went.toFixed(3), gap: [+gaps[0].toFixed(3), +gaps[gaps.length - 1].toFixed(3)], firstContactDist: firstDist, contactDist: s.contact?.dist ?? null,
      maxRetreat: +retreat.toFixed(4), tailMove: +tailMove.toFixed(4), phase: s.phase, bite: s.bite, zombiePhase: await actorPhase(z.id) };
    note(`P: ${J(out.p)}`);
    check(firstDist !== null && firstDist > 0.6, `P: the bite starts out at arm's length (first contact at ${firstDist?.toFixed(3)} m > 0.6)`);
    check(went > 0.05, `P: the bite drew the player in (${went.toFixed(3)} m)`);
    check(gaps[gaps.length - 1] < gaps[0] - 0.05, `P: toward the body (${gaps[0].toFixed(3)} -> ${gaps[gaps.length - 1].toFixed(3)} m from its root)`);
    check(s.contact && s.contact.dist > 0.3, `P: and stopped short of the body (contact at ${s.contact?.dist.toFixed(2)} m)`);
    check(retreat < 0.01, `P: the pull never backs the player off (largest retreat ${retreat.toFixed(4)} m)`);
    await capture("P-pulled-in");
    await letGo();
  }

  // -------- H. the body on the bar: an UNFROZEN zombie walks onto a revved saw.
  if (run("H")) {
    const row = async (id) => (await evaluate("__sdfGame.actorList()")).find((q) => q.id === id);
    const brain = async (id) => { const b = (await evaluate("__sdfGame.brains()")).find((q) => q.id === id); return b ? { state: b.state, dist: +b.dist.toFixed(3), hits: b.meleeContacts } : null; };
    const hd = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
    const mouseK = await measureMouse();
    const aimChest = async (id) => turnTo(add(await torsoOf(id), [0, CHEST_RISE, 0]), mouseK);
    /** Stand the player on the line from the body to where the player is now, the eye `dist` m from its chest, with
     *  no tick spent (look() steps the sim to centre the view; the zombies are walking here). */
    const standOnItsPath = async (id, dist) => {
      const pp = await evaluate("__sdfGame.pose()"); const zp = (await row(id)).pos; const c = add(await torsoOf(id), [0, CHEST_RISE, 0]);
      const l = hd(pp.pos, zp) || 1, fx = (pp.pos[0] - zp[0]) / l, fz = (pp.pos[2] - zp[2]) / l;
      const dy = EYE_H - c[1], hz = Math.sqrt(Math.max(dist * dist - dy * dy, 0.09));
      await evaluate(`__sdfGame.placePlayer({ x: ${c[0] + fx * hz}, z: ${c[2] + fz * hz}, yaw: ${yawOf(-fx, -fz)}, pitch: ${Math.atan2(-dy, hz)} })`);
    };
    const gapTo = async (id) => hd((await row(id)).pos, (await evaluate("__sdfGame.pose()")).pos);
    /** A zombie walking at the player, met mid-stride. The player stands H_STAND_D off until it is in pursuit and has covered
     *  H_WALK_M in the last 0.6 s, then WALKS at it (walkTo: the real move path). `sawOn`: the trigger is held from the start,
     *  so the saw is pushed out when they meet, and the walk ends when the bite has had its first beat (H_BITE_SEC: a player
     *  pushes the bar in; a zombie in its ring backs off a walking player at his own pace, so the first touch is at the
     *  very end of the reach and the first flinch can lose it); from there only the pull moves the player. The control (trigger up) ends its walk at the root-to-root gap the saw run's did
     *  (`meetGap`). Then 1.5 s, the view kept on the chest. */
    const meet = async (id, sawOn, meetGap = 0) => {
      const start = await row(id);
      { const t = add(await torsoOf(id), [0, CHEST_RISE, 0]); const d = [centre[0] - t[0], 0, centre[2] - t[2]]; await look(t, H_STAND_D, Math.hypot(d[0], d[2]) > 0.5 ? d : await frontOf(id)); }
      if (sawOn) await evaluate("__sdfGame.sawPress()");
      await evaluate("__sdfGame.freeze(false)");
      const track = [start.pos]; let walking = false;
      for (let i = 0; i < 500 && !walking; i++) {
        await aimChest(id); await stepOne();
        const r = await row(id); track.push(r.pos);
        const g = await gapTo(id);
        if (g < H_MEET_FROM) await standOnItsPath(id, H_STAND_D);   // it got close before it was striding: back off again
        walking = track.length > 36 && hd(r.pos, track[track.length - 37]) > H_WALK_M && g >= H_MEET_FROM && (await brain(id))?.state === "pursue";
      }
      const stride = track.length > 36 ? hd(track[track.length - 1], track[track.length - 37]) : 0;
      const bBefore = await brain(id);
      let met = false, walkTicks = 0, touchGap = null, touchTick = -1;
      for (; walkTicks < 240 && !met; walkTicks++) {
        const zp = (await row(id)).pos;
        await evaluate(`__sdfGame.walkTo(${zp[0]}, ${zp[2]})`); await aimChest(id); await stepOne();
        if (sawOn) {
          const sw = await evaluate("__sdfGame.saw()"), c = sw.contact;
          if (c?.actorId === id && touchGap === null) { touchGap = await gapTo(id); touchTick = walkTicks; }
          met = c?.actorId === id && sw.biteSec >= H_BITE_SEC;
        } else met = await gapTo(id) <= meetGap;
      }
      await evaluate("__sdfGame.walkCancel()");
      const gapMet = await gapTo(id), bMet = await brain(id);
      const at = [await row(id)]; const brains = [bBefore, bMet]; let off = 0; const saws = []; const gaps = [gapMet];
      for (const n of [18, 36, 36]) {
        for (let i = 0; i < n; i++) {
          await aimChest(id); await stepOne();
          if (sawOn && (await evaluate("__sdfGame.saw()")).contact?.actorId !== id) off++;
        }
        at.push(await row(id)); brains.push(await brain(id)); gaps.push(await gapTo(id)); if (sawOn) saws.push(await evaluate("__sdfGame.saw()"));
      }
      return { start, walking, met, walkTicks, touchGap, pushInTicks: touchTick < 0 ? null : walkTicks - 1 - touchTick, stride06s: +stride.toFixed(3), gapMet, ticksOffTheBody: off,
        moved03s: +hd(at[1].pos, at[0].pos).toFixed(3), moved06s: +hd(at[2].pos, at[1].pos).toFixed(3), movedLast06s: +hd(at[3].pos, at[2].pos).toFixed(3),
        meter: [start.meter, ...at.map((q) => q.meter)], phase: [start.phase, ...at.map((q) => q.phase)], brains, saws, gaps: gaps.map((g) => +g.toFixed(3)) };
    };
    const z = fresh();
    const h = await meet(z.id, true);
    await capture("H-held");
    await evaluate("__sdfGame.sawRelease()");
    // THE CONTROL: R and V's bystander (never touched), met the same way with the trigger up.
    const k = await meet(bystander().id, false, h.gapMet);
    await evaluate("__sdfGame.freeze(true)");
    await letGo();
    const s9 = h.saws[1], s15 = h.saws[2];
    out.h = { ...h, saws: undefined, biteSec: h.saws.map((q) => q.biteSec), cutsTotal: s15.cutsTotal };
    out.hControl = { ...k, saws: undefined };
    note(`H: ${J(out.h)}`);
    note(`H control (no saw): ${J(out.hControl)}`);
    check(h.walking, `H: the zombie was walking at the player when the saw met it (${h.brains[0]?.state}, ${h.stride06s} m in the 0.6 s before > ${H_WALK_M})`);
    check(h.met, `H: the bar is pushed into it (${h.walkTicks} ticks of the player's walk, the last ${h.pushInTicks} in contact; first touch at ${h.touchGap?.toFixed(3)} m root to root, the walk ends at ${h.gapMet.toFixed(3)} m; its mind: ${h.brains[1]?.state})`);
    check(s9.contact?.actorId === z.id && h.ticksOffTheBody <= 12, `H: and stays in it (${h.ticksOffTheBody} of 90 ticks off the body; bite ${s9.biteSec.toFixed(2)} s at 0.9 s)`);
    check(h.moved06s < 0.12, `H: held on the bar (root moved ${h.moved06s.toFixed(3)} m in 0.6 s)`);
    check(h.movedLast06s < 0.12, `H: and the pull does not shove it along (root moved ${h.movedLast06s.toFixed(3)} m in the last 0.6 s; the player ${h.gaps[1].toFixed(3)} -> ${h.gaps[3].toFixed(3)} m from its root)`);
    // Not a check: with the trigger up the same meeting may carry the body on round its ring or stop it for its own
    // swing, as its token falls. What tells the two apart is the mind (below).
    note(`H: root motion in the 0.9 s after the meeting: on the bar ${(h.moved03s + h.moved06s).toFixed(3)} m, the control ${(k.moved03s + k.moved06s).toFixed(3)} m (walking ${k.walking})`);
    check(h.brains[2]?.state === "stagger" && h.brains[3]?.state === "stagger" && h.brains[4]?.state === "stagger", `H: its mind is held in the stagger (${h.brains.map((q) => q?.state).join(" -> ")}; the control: ${k.brains.map((q) => q?.state).join(" -> ")})`);
    check(h.brains[4]?.hits === h.brains[0]?.hits, `H: and it lands no blow from the bar (${h.brains[0]?.hits} -> ${h.brains[4]?.hits} melee contacts; the control: ${k.brains[0]?.hits} -> ${k.brains[4]?.hits})`);
    check(h.meter[3] > h.meter[0] + 0.2, `H: the collapse meter climbed (${h.meter[0].toFixed(2)} -> ${h.meter[3].toFixed(2)} at 0.9 s)`);
    check(h.phase[3] === h.phase[0], `H: on its feet at 0.9 s (${h.phase[0]} -> ${h.phase[3]})`);
    check(h.phase[4] === h.phase[0], `H: a fresh zombie survives 1.5 s of saw (${h.phase[4]}, meter ${h.meter[4].toFixed(2)}, bite ${s15.biteSec.toFixed(2)} s)`);
  }

  // -------- U. a shin cut through, on a body that then walks.
  if (run("U")) {
    const was = (await evaluate("__sdfGame.bleed")).enabled;
    await evaluate("__sdfGame.setBleed(false)");
    await evaluate("__sdfGame.sawRelease()"); await stepN(30);
    let z = null, sh = null, f = null, mid = null;
    // A front stance clears the thigh and the hanging arm. As for T, skip blocked stances before pressing.
    for (;;) {
      z = freshSpare(); if (!z) break;
      sh = await limbBar(z.id, "shin.l");
      if (!sh || (await evaluate(`__sdfGame.zombie(${z.id}).posed().prims.length`)) !== 29) continue;
      f = await frontOf(z.id);
      mid = lerp3(sh.a, sh.b, 0.5);
      const dist = await standAt(mid, f, 1.43);
      if (Math.abs(dist - 1.43) <= 0.06) break;
    }
    if (!z) fail("U: no spare zombie gives the stance on its shin");
    else {
      const e = await eye();
      note(`U: zombie ${z.id} (room ${z.room}); left shin prim ${sh.i}, ${f2(sh.a)} -> ${f2(sh.b)}; eye ${len(sub(e, mid)).toFixed(2)} m from the shin centre`);
      const live0 = (await evaluate("__sdfGame.chunkCounts()")).live;
      // The rig points the stub will bind to (rig-bind.ts bindPrim: its own bone's head and tail), and the shin against that line whole.
      const rigLine = () => evaluate(`(() => { const z = __sdfGame.zombie(${z.id}); const r = z.boundRig(), b = r.binding[${sh.i}], fr = b.armFrame ?? b.lieFrame ?? null; const p = z.posed().prims[${sh.i}];
        const P = r.rig.points; return { frame: fr ? { head: fr.head, tail: fr.tail } : null, knee: fr ? [...P[fr.head].pos] : null, ankle: fr ? [...P[fr.tail].pos] : null, a: [...p.a], b: [...p.b] }; })()`);
      const offLine = (p, a, b) => { const d = unit(sub(b, a)), r = sub(p, a); return len(sub(r, mul(d, dot3(r, d)))); };
      await capture("U-shin-before");
      const run1 = await sawUntilThrough(z, sh.i, { maxSteps: 60 });
      const hit = run1.rows[run1.open]?.contact;
      const last = run1.rows.at(-1);
      const r = run1.through >= 0 ? last.lastThrough : null;
      check(hit?.actorId === z.id && hit.dist > 1.04 && run1.cutOn[0]?.prim === sh.i,
        `U: the standing player opens a cut on the shin beyond the old reach (hit ${hit?.dist?.toFixed(3)} m, cut ${J(run1.cutOn)})`);
      check(run1.through >= 0 && (run1.through - run1.open + 1) / 60 >= THROUGH.minSec && last.phase === "through",
        `U: sustained bite and kickback within a second of pressing (open ${run1.open}, through ${run1.through}, phase ${last.phase})`);
      await evaluate("__sdfGame.sawRelease()");
      await stepN(2);
      const stub0 = await primAt(z.id, sh.i), line0 = await rigLine();
      const live1 = (await evaluate("__sdfGame.chunkCounts()")).live;
      check(r === "limb" && stub0.stub && !stub0.dead && live1 === live0 + 1, `U: the saw cuts through the shin (${r}; stub ${stub0.stub}, dead ${stub0.dead}; ${live0} -> ${live1} live chunks; ${len(sub(stub0.b, stub0.a)).toFixed(3)} m left of ${len(sub(sh.b, sh.a)).toFixed(3)} m)`);
      check(len(sub(stub0.a, sh.a)) < 0.01, `U: the knee end stays where it was at the cut (moved ${(len(sub(stub0.a, sh.a)) * 1000).toFixed(1)} mm with the binding's switch to the bone)`);
      if (!line0.frame) fail(`U: the stub is not bound to its own bone (no frame on its binding): ${J(line0)}`);
      else {
        const rest = offLine(stub0.b, line0.knee, line0.ankle);
        await capture("U-shin-stump-standing");
        await letGo();
        // Let it walk at the player for a second, the cut end read against the knee-to-ankle line as it goes.
        // From H's distance: at 2.4 m the body is in its ring already and stands there.
        // H unfreezes the whole cast and the spare may finish facing a wall. Give the
        // injured zombie an open lane to pursue into the room, regardless of its yaw.
        const room = (await evaluate("__sdfGame.rooms")).find(r => r.id === z.room);
        const lane = [(room.bounds.minX + room.bounds.maxX) / 2 - mid[0], 0,
          (room.bounds.minZ + room.bounds.maxZ) / 2 - mid[2]];
        await look(mid, H_STAND_D, len(lane) > 0.5 ? lane : f); await stepN(2);
        await evaluate("__sdfGame.freeze(false)");
        // A body that stood frozen takes a while to notice the player and set off: wait for its stride (as H does).
        const rowOf = async () => (await evaluate("__sdfGame.actorList()")).find((q) => q.id === z.id);
        { const track = [(await rowOf()).pos]; let waited = 0;
          for (; waited < 500; waited++) {
            await stepOne(); const r = await rowOf(); track.push(r.pos);
            const st = (await evaluate("__sdfGame.brains()")).find((q) => q.id === z.id)?.state;
            if (track.length > 36 && Math.hypot(r.pos[0] - track[track.length - 37][0], r.pos[2] - track[track.length - 37][2]) > 0.2 && st === "pursue") break;
            // Keep out of its reach: back the player off along its path when it gets close.
            const pp = await evaluate("__sdfGame.pose()"); const g = Math.hypot(pp.pos[0] - r.pos[0], pp.pos[2] - r.pos[2]);
            if (g < H_MEET_FROM) await evaluate(`__sdfGame.placePlayer({ x: ${r.pos[0] + (pp.pos[0] - r.pos[0]) / (g || 1) * H_STAND_D}, z: ${r.pos[2] + (pp.pos[2] - r.pos[2]) / (g || 1) * H_STAND_D}, yaw: ${pp.yaw}, pitch: ${pp.pitch} })`);
          }
          note(`U: the body set off after ${waited} steps unfrozen (${(await rowOf()).phase}, ${(await evaluate("__sdfGame.brains()")).find((q) => q.id === z.id)?.state})`); }
        const start = await rowOf();
        const samples = []; const SAW_PLAIN_SKIP = false;
        for (let k = 1; k <= 60; k++) {
          await stepOne();
          if (k % 10 === 0) {
            const L = await rigLine(), row = (await evaluate("__sdfGame.actorList()")).find((q) => q.id === z.id);
            const kneeSwing = Math.acos(Math.max(-1, Math.min(1, dot3(unit(sub(L.ankle, L.knee)), unit(sub(line0.ankle, line0.knee)))))) * 180 / Math.PI;
            samples.push({ step: k, off: +offLine(L.b, L.knee, L.ankle).toFixed(4), kneeToA: +len(sub(L.a, L.knee)).toFixed(4), shinTurnDeg: +kneeSwing.toFixed(1), moved: +Math.hypot(row.pos[0] - start.pos[0], row.pos[2] - start.pos[2]).toFixed(3), phase: row.phase, len: +len(sub(L.b, L.a)).toFixed(4) });
          }
          // Mid-stride, the view turned onto the stub's end with no tick spent (capture locks the sim; look() would step it).
          if ((k === 20 || k === 30) && !SAW_PLAIN_SKIP) { const p = await primAt(z.id, sh.i), pp = await evaluate("__sdfGame.pose()"); const d = sub(p.b, [pp.pos[0], pp.pos[1] + EYE_H, pp.pos[2]]);
            await evaluate(`__sdfGame.setPose(${pp.pos[0]}, ${pp.pos[2]}, ${yawOf(d[0], d[2])}, ${Math.atan2(d[1], Math.hypot(d[0], d[2]))}, ${pp.pos[1]})`);
            const img = await capture(k === 30 ? "U-shin-stump-walking" : "U-shin-stump-walking-a"); const c = await toPx(p.b); if (c) cropOut(img, c, 420, 420, `${k === 30 ? "U-shin-stump-walking" : "U-shin-stump-walking-a"}-crop${SUFFIX}`); }
        }
        await evaluate("__sdfGame.freeze(true)");
        const worst = Math.max(...samples.map((q) => Math.abs(q.off - rest)));
        const swung = Math.max(...samples.map((q) => q.shinTurnDeg)), walked = samples[samples.length - 1].moved;
        out.u = { zombie: z.id, room: z.room, restOff: +rest.toFixed(4), samples, worst: +worst.toFixed(4), swungDeg: swung, walked };
        note(`U: ${J(out.u)}`);
        check(samples.length >= 5 && worst < 0.02, `U: walking, the stub's cut end stays on the line from its knee to its ankle (${rest.toFixed(4)} m off it at the cut; at most ${(worst * 1000).toFixed(1)} mm from that on ${samples.length} sampled steps < 20 mm)`);
        check(walked > 0.15, `U: and the body did walk on it (the shin's bone turned up to ${swung.toFixed(1)} deg, the root moved ${walked.toFixed(3)} m in 1 s; ${samples.map((q) => q.phase).join(" ")})`);
        // The whole body on its cut leg, from the side.
        { const p = await primAt(z.id, sh.i); const tc = await torsoOf(z.id); const pe = await eye(); if (tc) { await look([tc[0], 0.8, tc[2]], 2.4, [pe[0] - tc[0], 0, pe[2] - tc[2]]); await stepN(2); await capture("U-shin-body"); }
          await closeShot("U-stump-close", p.b, unit(add(mul(unit(sub(p.b, p.a)), 0.75), mul(unit([e[0] - p.b[0], 0, e[2] - p.b[2]]), 0.66))), 0.45); }
      }
    }
    await evaluate(`__sdfGame.setBleed(${was})`);
    await stepN(2);
  }

  // -------- N. the neck goes through: the head comes off whole.
  if (run("N")) {
    const was = (await evaluate("__sdfGame.bleed")).enabled;
    const blood0 = (await evaluate("__sdfGame.saw()")).blood;
    await evaluate("__sdfGame.setBleed(false)");
    let z = null, nk = null, dist = 0, f = null; const passed = [];
    for (;;) {
      z = freshSpare(); if (!z) break;
      nk = await limbBar(z.id, "neck"); f = await frontOf(z.id);
      if (!nk || (await evaluate(`__sdfGame.zombie(${z.id}).posed().prims.length`)) !== 29) { passed.push(`${z.id}: not the zombie's body`); continue; }
      dist = await standAt(lerp3(nk.a, nk.b, 0.5), f);
      if (Math.abs(dist - BITE_D) <= 0.06) break;
      passed.push(`${z.id}: ${dist}`);
    }
    if (passed.length) note(`N: spares passed over for their stance: ${passed.join(", ")}`);
    if (!z) fail("N: no spare zombie gives the stance on its neck: nothing is measured");
    else {
      note(`N: zombie ${z.id} (room ${z.room}); the neck is prim ${nk.i} (${nk.limb}), ${f2(nk.a)} -> ${f2(nk.b)}, radius ${nk.radius}; the eye ${dist} m from its middle`);
      const chunks0 = await liveChunks(), live0 = (await evaluate("__sdfGame.chunkCounts()")).live, head0 = await evaluate(`__sdfGame.flail.limbAlive(${z.id}, "head")`);
      const phase0 = await actorPhase(z.id);
      await capture("N-neck-before");
      const run1 = await sawUntilThrough(z, nk.i);
      const last = run1.rows[run1.rows.length - 1], prev = run1.rows[run1.rows.length - 2] ?? last;
      const trace = run1.rows.filter((_, k) => k % 6 === 0 || k >= run1.rows.length - 2).map((r) => `${r.biteSec.toFixed(2)}s ${r.phase} depth ${r.cut?.depth?.toFixed(3) ?? "-"} thick ${r.thick.toFixed(3)} near ${r.near.toFixed(2)}`);
      note(`N: the bite: cut open at step ${run1.open}, through at step ${run1.through}; ${trace.join(" | ")}`);
      const cutOn = run1.cutOn;
      if (run1.through < 0) {
        fail(`N: the neck did not go through in ${run1.rows.length} steps (the cut on ${J(cutOn)}; last: ${J({ phase: last.phase, thick: last.thick, near: last.near, biteSec: last.biteSec, cut: last.cut, contact: last.contact })})`);
        if (last.contact) note(`N: the body's field along the bar from the contact, every 1 cm: ${J(await evaluate(`(() => { const c = ${J(last.contact)}; const o = []; for (let k = 0; k <= 30; k++) o.push(+__sdfGame.head.surfaceAt(${z.id}, c.point[0] + c.bar[0] * k * 0.01, c.point[1] + c.bar[1] * k * 0.01, c.point[2] + c.bar[2] * k * 0.01).toFixed(3)); return o; })()`))}`);
        await capture("N-neck-not-through");
        await letGo();
      } else {
        const born = (await liveChunks()).filter((c) => !chunks0.some((q) => q.id === c.id));
        const head1 = await evaluate(`__sdfGame.flail.limbAlive(${z.id}, "head")`);
        await sawTick(z.id, nk.i);
        await capture("N-neck-through");
        await evaluate("__sdfGame.sawRelease()");
        // The cast is let go for the fall: a frozen actor does not step, so its collapse never starts (and its dead head
        // cluster stays drawn until its first step: a frozen-page artifact, the same after debugSever('head')).
        await evaluate("__sdfGame.freeze(false)");
        const phases = [await actorPhase(z.id)]; let downAt = -1, settledAt = -1;
        for (let k = 1; k <= 120; k++) {
          await stepOne();
          const ph = await actorPhase(z.id);
          if (ph !== phases[phases.length - 1]) phases.push(ph);
          if (downAt < 0 && ph !== phase0) downAt = k;
          if (settledAt < 0 && ph === "settled") settledAt = k;
          if (k === 30) { await evaluate("__sdfGame.setAimPoint(0, 0)"); await evaluate("__sdfGame.setFreeAim(false)"); await capture("N-neck-after"); }
        }
        await evaluate("__sdfGame.freeze(true)");
        const neck1 = await primAt(z.id, nk.i);
        out.n = { zombie: z.id, room: z.room, eyeToNeck: dist, throughStep: run1.through, biteSec: prev.biteSec + 1 / 60, thick: prev.thick, depth: prev.cut?.depth, cutOn, head: [head0, head1],
          live: [live0, last.live], piece: born[0] ?? null, chain: prev.contact?.chain, phases, downAtStep: downAt, settledAtStep: settledAt, neckPrimDead: neck1.dead };
        note(`N: ${J(out.n)}`);
        check(last.lastThrough === "head", `N: the cut went through, and took the head (${last.lastThrough}; the bite ${out.n.biteSec.toFixed(2)} s old, the flesh under the bar ${prev.thick.toFixed(3)} m)`);
        check(head1 === 0 && head0 > 0, `N: the head is off (${head0} -> ${head1} live head prims)`);
        check(last.live === live0 + 1 && born.length === 1, `N: one more live chunk: the head, whole (${live0} -> ${last.live}; ${born.length} new)`);
        check(born[0] && prev.contact && dot3(born[0].vel, prev.contact.chain) > 0, `N: thrown along the chain (launched at ${born[0] ? f2(born[0].vel) : "?"} m/s; the chain ran ${prev.contact ? f2(prev.contact.chain) : "?"})`);
        check(downAt > 0 && downAt <= 120, `N: the body goes down inside 2 s (${phases.join(" -> ")}; left '${phase0}' at step ${downAt}, settled at step ${settledAt})`);
        // The body where it lies, and its neck from above the shoulders.
        const tc = await torsoOf(z.id);
        if (tc) { const pe = await eye(); await look(tc, 1.5, [pe[0] - tc[0], 0, pe[2] - tc[2]]); await stepN(20); await capture("N-neck-down"); }
        const hp = born[0] ? (await liveChunks()).find((c) => c.id === born[0].id) : null;
        if (hp) { const pe = await eye(); await look(hp.pos, 1.0, [pe[0] - hp.pos[0], 0, pe[2] - hp.pos[2]]); await stepN(20); await capture("N-head"); note(`N: the head, 2 s on: ${J(hp)}`); }
      }
      await evaluate(`__sdfGame.sawSetBlood(${blood0})`);
    }
    await evaluate(`__sdfGame.setBleed(${was})`);
    await stepN(2);
  }

  // -------- SKULL. A stationary aim at the upper face must open the skull and leave it on the neck.
  if (ONLY?.has("SKULL")) {
    let z = null, neck = null, target = null;
    for (;;) {
      z = freshSpare(); if (!z) break;
      neck = await limbBar(z.id, "neck");
      if (!neck || (await evaluate(`__sdfGame.zombie(${z.id}).posed().prims.length`)) !== 29) continue;
      const frame = await evaluate(`__sdfGame.head.frame(${z.id})`);
      target = add(frame.centre, [0, 0.025, 0]);
      if (Math.abs(await standAt(target, await frontOf(z.id)) - BITE_D) <= 0.06) break;
    }
    if (!z) fail("SKULL: no spare zombie gives the stance on its face");
    else {
      const f = await frontOf(z.id);
      const headCount = () => evaluate(`__sdfGame.flail.limbAlive(${z.id}, "head")`);
      const count = await headCount();
      check(!(await evaluate(`__sdfGame.headSplit(${z.id})`)) && count > 0, "SKULL: start on an intact head");
      await capture("SKULL-before");
      // Sample the neck, but do not track it. Leave the aim where the standing player set it.
      const run1 = await sawUntilThrough(z, neck.i, { maxSteps: 60, track: false });
      const hit = run1.rows[run1.open]?.contact, last = run1.rows.at(-1);
      check(hit?.actorId === z.id && run1.cutOn[0]?.limb === "head" && hit.point[1] > Math.max(neck.a[1], neck.b[1]),
        `SKULL: hit the face above the neck (${J(run1.cutOn)}, hit y ${hit?.point[1]?.toFixed(3)}, neck y ${neck.b[1].toFixed(3)})`);
      check(run1.through >= 0 && last.lastThrough === "split" && last.phase === "through",
        `SKULL: the bite splits the skull within one second (open ${run1.open}, through ${run1.through}, result ${last.lastThrough}, phase ${last.phase})`);
      const catchStep = run1.rows.findIndex(r => r.bone.brake > 0.9);
      const freeStep = run1.rows.findIndex(r => r.bone.run > 0.9 && Math.hypot(r.drift.x, r.drift.y) > 0.03);
      check(catchStep >= run1.open && catchStep >= 0 && freeStep > catchStep && freeStep < run1.through,
        `SKULL: teeth bind on bone and run away before the split (catch ${catchStep}, surge ${freeStep})`);
      await capture("SKULL-through");
      await letGo();
      const split = await evaluate(`__sdfGame.headSplit(${z.id})`);
      const faces = (await woundsOf(z.id)).filter(w => w.shape === "cut" && (w.headRegion === "split+" || w.headRegion === "split-"));
      check(!!split?.preset && split.angle > 0 && (await headCount()) === count, `SKULL: split open and still attached after release (${J(split)})`);
      check(faces.length === (split?.sides === 0 ? 2 : 1) && new Set(faces.map(w => w.headRegion)).size === faces.length
        && faces.every(w => w.headSlot === "keep"), `SKULL: one persistent cut face per opened side (${faces.length})`);
      out.skull = { zombie: z.id, throughStep: run1.through, result: last.lastThrough, split, faces: faces.length };
      await closeShot("SKULL-open", target, yawed(f, 28), 0.48);
    }
  }

  // Contact load shifts the actual trace. Steering against it cancels the offset without camera drift.
  if (ONLY?.has("PULL")) {
    const z = fresh();
    await holdOn(z, { rise: CHEST_RISE });
    await stepN(9);
    const begin = await evaluate("__sdfGame.saw()");
    await stepN(26);
    const loaded = await evaluate("__sdfGame.saw()");
    const amount = Math.hypot(loaded.drift.x, loaded.drift.y);
    const delta = (s) => len(sub(s.contact.bar, begin.contact.bar));
    check(loaded.cut?.actorId === z.id && amount > 0.01 && delta(loaded) > 0.012,
      `PULL: motor draws the trace along the slot (${J(loaded.drift)})`);
    await evaluate(`__sdfGame.setAimPoint(${-loaded.drift.x}, ${-loaded.drift.y})`);
    await stepOne();
    const steered = await evaluate("__sdfGame.saw()");
    check(steered.cut?.eventId === begin.cut?.eventId && delta(steered) < delta(loaded) * 0.35,
      `PULL: opposing input restores the same cut (${delta(loaded).toFixed(4)} -> ${delta(steered).toFixed(4)})`);
    await letGo();
    const relaxed = await evaluate("__sdfGame.saw()");
    check(!relaxed.contact && relaxed.drift.x === 0 && relaxed.drift.y === 0, "PULL: the saw releases cleanly");
  }

  // Releasing after circling the aim used to flip the top fist more than 150 degrees in a tick.
  // Measure the actual hands relative to the camera, before the view-model projection.
  if (ONLY?.has("ANGLE")) {
    const z = bystander();
    await look(await torsoOf(z.id), 3, await frontOf(z.id));
    await evaluate("__sdfGame.setFreeAim(true)");
    const handRotations = `(() => {
      const view = __sdfGame.viewModelAnchor;
      view.updateWorldMatrix(true, true);
      const inverse = view.matrixWorld.clone().invert();
      const motor = view.getObjectByName("chainsaw-saw").getObjectByName("Saw");
      const guide = view.getObjectByName("chainsaw-saw").getObjectByName("Guide");
      if (!guide || !motor || guide.matrixWorld.elements.some((a, i) => Math.abs(a - motor.matrixWorld.elements[i]) > 1e-5)) {
        throw new Error("The guide moved relative to its motor");
      }
      return ["saw-hand-top", "saw-hand-rear"].map(name => {
        const arm = view.getObjectByName(name), m = inverse.clone().multiply(arm.matrixWorld);
        return arm.quaternion.clone().setFromRotationMatrix(m.clone().extractRotation(m)).normalize().toArray();
      });
    })()`;
    for (const sign of [1, -1]) {
      await evaluate("__sdfGame.setAimPoint(0, -0.68)");
      await stepN(5);
      let last = await evaluate(handRotations), maxTurn = 0;
      check(await evaluate("__sdfGame.sawPress()"), "ANGLE: can rev in air");
      for (let i = -17; i <= 144; i++) {
        if (i === 121) await evaluate("__sdfGame.sawRelease()");
        if (i > 0 && i <= 120) {
          const a = i * Math.PI / 60;
          await evaluate(`__sdfGame.setAimPoint(${sign * 0.68 * Math.sin(a)}, ${-0.68 * Math.cos(a)})`);
        }
        await stepOne();
        const hands = await evaluate(handRotations);
        hands.forEach((q, j) => {
          const dot = q.reduce((v, x, k) => v + x * last[j][k], 0);
          maxTurn = Math.max(maxTurn, 360 / Math.PI * Math.acos(Math.min(1, Math.abs(dot))));
        });
        last = hands;
      }
      check(maxTurn < 20, `ANGLE: continuous grips through circle ${sign} and release (peak ${maxTurn.toFixed(1)} degrees/tick)`);
    }

    // Use the guide itself as the reference for diagonal drag and model-plane alignment.
    const samples = [];
    for (const [name, sign] of [["right", 1], ["left", -1]]) {
      const z = fresh();
      await evaluate("__sdfGame.setBleed(false)");
      await holdOn(z, { aim: [-0.16 * sign, -0.25] });
      await stepN(21);
      for (let i = 1; i <= 8; i++) {
        await evaluate(`__sdfGame.setAimPoint(${(-0.16 * sign + 0.32 * sign * i / 8).toFixed(4)}, ${(-0.25 + 0.33 * i / 8).toFixed(4)})`);
        await stepN(3);
      }
      await stepN(2);
      const data = await evaluate(`(() => {
        const s = __sdfGame.saw(), model = __sdfGame.viewModelAnchor.getObjectByName('chainsaw-saw')?.getObjectByName('Guide');
        if (!s.cut || !model) return { cut: s.cut, model: !!model, contact: s.contact };
        model.updateWorldMatrix(true, false);
        const m = model.matrixWorld.elements;
        const unit = v => { const l = Math.hypot(...v) || 1; return v.map(x => x/l); };
        const dot = (a,b) => a.reduce((v,x,i) => v+x*b[i],0);
        // A non-uniform FOV scale makes transformed local X a tangent, not the blade's geometric normal.
        const cross = (a,b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
        const face = unit(cross([m[4],m[5],m[6]], [m[8],m[9],m[10]])), axis = unit([-m[8], -m[9], -m[10]]), normal = s.cut.normal;
        const k = dot(normal, axis), projected = unit(normal.map((n, i) => n - k*axis[i]));
        const yaw = __sdfGame.pose().yaw, right = [Math.cos(yaw), 0, Math.sin(yaw)];
        return {normal, face, axis, alignment: Math.abs(dot(face, projected)), slope: dot(normal,right)*normal[1], phase:s.phase, contact:s.contact?.actorId};
      })()`);
      note(`ANGLE ${name}: ${J(data)}`);
      check(!!data.normal && data.contact === z.id, `ANGLE ${name}: the saw is cutting the intended body`);
      check(data.alignment > 0.98, `ANGLE ${name}: visible blade matches cut plane (projected normal dot ${data.alignment?.toFixed(3)}, > 0.98)`);
      await capture(`ANGLE-${name}`);
      samples.push(data);
      await letGo();
    }
    check(samples.every(s => Math.abs(s.slope) > 0.05) && samples[0].slope * samples[1].slope < 0,
      `ANGLE: opposite drags produce opposite diagonal planes (slopes ${samples.map(s => s.slope?.toFixed(3)).join(', ')})`);
    out.angle = samples;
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
  out.errors = await errorsSoFar();
} finally { closeSession(S); }
{ const k = depthGuardControl(); check(depthGuardControlOk(k), depthGuardControlLine(k)); }
check(depthGuardOk(DEPTH), depthGuardLine(DEPTH));
const errs = out.errors ?? consoleEvents.filter((e) => e.type === "error" || e.type === "exception").map((e) => e.text);
check(errs.length === 0, `zero console errors, exceptions or device errors (${errs.length}${errs.length ? ": " + J(errs.slice(0, 3)) : ""})`);
console.log(`\nsummary: ${J(out)}`);
console.log(`\n${results.length} checks, ${failures} failed`);
for (const r of results) console.log(r);
process.exit(failures ? 1 : 0);
