// scripts/blood-sheet-capture.mjs
//
// BLOOD SHEET CAPTURE (plan docs/superpowers/plans/2026-12-07-blood-sheet-flipbooks.md, task 7).
//
// Shoots the blood lab's splash at three moments from three cameras for three looks:
//
//   current     the shipped droplet sim (shape 'current', burst)
//   procedural  the impact splash's procedural sprite cards
//   sheets      the baked blood sheet flipbook
//
// and measures each frame's blood: how much of the frame it covers, how much of it is ONE connected piece, and how
// ragged that piece's outline is. A blob scores low on raggedness; a spray of droplets scores low on the largest
// piece's share; a torn sheet scores high on both.
//
// COST. Also times the splash with eight live events: the splash layer hidden (the baseline), procedural sprites,
// sheets, interleaved over several rounds. The clock that counts is the scene pass's GPU timestamp pair; the fenced
// wall time is recorded beside it but in headless Chrome it is ~41 ms of timestamp-resolve latency whatever is drawn.
// The spread between rounds of the SAME mode is the noise; a difference smaller than that is reported as not resolved.
//
//   node scripts/blood-sheet-capture.mjs [outDir] [--slowmo] [--shots-only]
//   LAB_VITE_PORT=5241 LAB_CDP_PORT=9241 node scripts/blood-sheet-capture.mjs
//
// --slowmo      also shoots five sheet frames 1/60 s apart at one fifth speed (the cross-fade ghosting check) and
//               writes sheet-slowmo.png, a 2x crop of the blood in each
// --shots-only  the shots, metrics and sheet.png only (no gates, no cost); with LOOKS=current,procedural it runs
//               against a commit from before the sheets existed
//
// Writes PNGs, sheet.png (rows = camera x time, columns = look; half size), sheet-close.png (the sheets alone,
// a 2x crop) and captures.json. Exits 0 when the gates
// hold, 1 when a gate fails, 2 when it could not run.
import { mkdirSync, writeFileSync, readFileSync, openSync, rmSync } from 'node:fs';
import { spawn, execFileSync } from 'node:child_process';
import { inflateSync, deflateSync } from 'node:zlib';

const fail = (msg) => { console.error(`FAIL: ${msg}`); process.exit(2); };

const argv = process.argv.slice(2);
const SLOWMO = argv.includes('--slowmo');
const SHOTS_ONLY = argv.includes('--shots-only');
const OUT = argv.find((a) => !a.startsWith('--')) ?? 'docs/dev-notes/2026-12-07-blood-sheets';
const VITE = Number(process.env.LAB_VITE_PORT ?? 5241);
const CDP = Number(process.env.LAB_CDP_PORT ?? 9241);
const LAB_TMP = process.env.LAB_TMP ?? '/tmp';
const LAB_CHROME = process.env.LAB_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const W = 800, H = 600;
const PAGE_BASE = '/sdf-blood-compare.html';
const CAMS = [
  { name: 'side', yaw: 1.35, pitch: 0.10, distance: 1.6 },
  { name: 'threeq', yaw: 0.70, pitch: 0.14, distance: 1.5 },
  { name: 'front', yaw: 0.0, pitch: 0.14, distance: 1.35 },
];
const TIMES = [0.15, 0.30, 0.55];
const LOOKS = (process.env.LOOKS ?? 'current,procedural,sheets').split(',');
const SLOW_TIMES = [0.300, 0.3033, 0.3067, 0.310, 0.3133];   // 1/60 s of wall time at one fifth speed
const BENCH_ROUNDS = 5, BENCH_FRAMES = 120, BENCH_EVENTS = 8;
const BENCH_CAM = { yaw: 1.35, pitch: 0.10, distance: 1.2 };  // as close as the lab allows: the most card pixels
const MIN_LUMA_STD = 5;                    // a flatter frame is a broken frame

setTimeout(() => { console.error('FAIL: watchdog (20 min)'); process.exit(2); }, 20 * 60_000).unref();
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- Server lifecycle (blood-curl-capture's) --------------------------------

/** Anything ANSWERING counts as listening (curl-exit-7 rule), not just 200s. */
async function listening(url) {
  try {
    await fetch(url, { signal: AbortSignal.timeout(5000) });
    return true;
  } catch {
    return false;
  }
}

const started = [];
let cleanupRan = false;

function killStarted() {
  for (const s of started) {
    try { process.kill(-s.pid, 'SIGTERM'); } catch { /* already gone */ }
    try { process.kill(s.pid, 'SIGTERM'); } catch { /* already gone */ }
  }
}
process.on('exit', killStarted);

async function stopStarted() {
  if (cleanupRan) return;
  cleanupRan = true;
  killStarted();
  for (const s of started) {
    const url = s.kind === 'vite'
      ? `http://localhost:${VITE}/`
      : `http://localhost:${CDP}/json/version`;
    for (let i = 0; i < 25; i++) {
      if (!(await listening(url))) break;
      await sleep(200);
    }
    if (s.profileDir) {
      try { rmSync(s.profileDir, { recursive: true, force: true }); } catch { /* next run's problem */ }
    }
  }
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => { killStarted(); process.exit(2); });
}

async function serversUp() {
  if (!(await listening(`http://localhost:${VITE}/`))) {
    console.log(`blood-sheet-capture: starting vite on ${VITE}`);
    const log = openSync(`${LAB_TMP}/lab-vite-${VITE}.log`, 'a');
    const child = spawn('npx', ['vite', '--port', String(VITE), '--strictPort'], {
      detached: true, stdio: ['ignore', log, log],
    });
    child.unref();
    started.push({ pid: child.pid, kind: 'vite' });
    for (let i = 0; i < 40; i++) {
      if (await listening(`http://localhost:${VITE}/`)) break;
      await sleep(500);
    }
    if (!(await listening(`http://localhost:${VITE}${PAGE_BASE}`))) {
      fail(`vite never came up on ${VITE} (log: ${LAB_TMP}/lab-vite-${VITE}.log)`);
    }
  } else {
    if (!(await listening(`http://localhost:${VITE}${PAGE_BASE}`))) {
      fail(`port ${VITE} is busy but does not serve ${PAGE_BASE} — stop it or set LAB_VITE_PORT`);
    }
    console.log(`blood-sheet-capture: reusing vite on ${VITE}`);
  }

  if (!(await listening(`http://localhost:${CDP}/json/version`))) {
    console.log(`blood-sheet-capture: starting chrome (headless) on debug port ${CDP}`);
    const tmpDir = `${LAB_TMP}/tmp-${CDP}`;
    mkdirSync(tmpDir, { recursive: true });
    const profileDir = `${LAB_TMP}/chrome-blood-sheet-${CDP}`;
    const log = openSync(`${LAB_TMP}/lab-chrome-${CDP}.log`, 'a');
    const child = spawn(LAB_CHROME, [
      '--headless=new',
      `--remote-debugging-port=${CDP}`,
      '--enable-unsafe-webgpu',
      `--user-data-dir=${profileDir}`,
      '--no-first-run', '--no-default-browser-check',
      '--disable-crash-reporter',
      `--crash-dumps-dir=${LAB_TMP}/crashpad-${CDP}`,
      `--window-size=${W},${H}`,
      'about:blank',
    ], {
      detached: true, stdio: ['ignore', log, log],
      env: { ...process.env, TMPDIR: tmpDir },
    });
    child.unref();
    started.push({ pid: child.pid, kind: 'chrome', profileDir });
    for (let i = 0; i < 40; i++) {
      if (await listening(`http://localhost:${CDP}/json/version`)) break;
      await sleep(500);
    }
    if (!(await listening(`http://localhost:${CDP}/json/version`))) {
      fail(`chrome never came up on ${CDP} (log: ${LAB_TMP}/lab-chrome-${CDP}.log)`);
    }
  } else {
    console.log(`blood-sheet-capture: reusing chrome on debug port ${CDP}`);
    const probe = await fetch(`http://localhost:${CDP}/json/new?${encodeURIComponent(`http://localhost:${VITE}/`)}`, { method: 'PUT' })
      .then((r) => r.json()).catch(() => null);
    if (!probe) fail(`could not open a probe tab on reused chrome ${CDP}`);
    const verdict = await new Promise((resolve) => {
      const ws = new WebSocket(probe.webSocketDebuggerUrl);
      const done = (v) => { try { ws.close(); } catch { /* */ } resolve(v); };
      ws.onopen = () => {
        ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: {
          expression: `(async () => { if (!navigator.gpu) return 'no navigator.gpu'; return (await navigator.gpu.requestAdapter()) ? 'ok' : 'no adapter'; })()`,
          awaitPromise: true, returnByValue: true,
        } }));
      };
      ws.onmessage = (e) => {
        const m = JSON.parse(e.data);
        if (m.id === 1) done(m.result?.result?.value ?? 'probe returned nothing');
      };
      ws.onerror = () => done('probe websocket error');
      setTimeout(() => done('probe timed out'), 15000);
    });
    await fetch(`http://localhost:${CDP}/json/close/${probe.id}`).catch(() => {});
    if (verdict !== 'ok') fail(`reused chrome on ${CDP} has no working WebGPU: ${verdict}`);
  }
}

await serversUp();

// --- CDP client --------------------------------------------------------------

const tab = await (
  await fetch(`http://localhost:${CDP}/json/new?about:blank`, { method: 'PUT' })
).json();
const closeTabUrl = `http://localhost:${CDP}/json/close/${tab.id}`;
process.on('exit', () => {
  try { execFileSync('curl', ['-s', '-m', '2', closeTabUrl], { stdio: 'ignore' }); } catch { /* gone */ }
});

const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((ok, err) => { ws.onopen = ok; ws.onerror = err; });

let seq = 0;
const pending = new Map();
const consoleErrors = [];
const pageExceptions = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
    consoleErrors.push(m.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
  }
  if (m.method === 'Runtime.exceptionThrown') {
    pageExceptions.push((m.params.exceptionDetails?.exception?.description
      ?? m.params.exceptionDetails?.text ?? 'page exception').slice(0, 300));
  }
};
const send = (method, params = {}) => new Promise((resolve) => {
  const id = ++seq; pending.set(id, resolve);
  ws.send(JSON.stringify({ id, method, params }));
});
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400));
  return r.result?.result?.value;
};

// --- PNG decode / encode / stats (blood-curl-capture's) ----------------------

function decodePng(png) {
  let off = 8, w = 0, h = 0, bitDepth = 0, colorType = 0;
  const idat = [];
  while (off < png.length) {
    const len = png.readUInt32BE(off); const type = png.toString('ascii', off + 4, off + 8);
    const data = png.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); bitDepth = data[8]; colorType = data[9]; }
    if (type === 'IEND') break;
    if (type === 'IDAT') idat.push(data);
    off += 12 + len;
  }
  if (bitDepth !== 8 || ![2, 6].includes(colorType)) return { unsupported: true };
  const raw = inflateSync(Buffer.concat(idat));
  const bpp = colorType === 6 ? 4 : 3;
  const stride = w * bpp;
  const out = Buffer.alloc(h * stride);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const cur = out.subarray(y * stride, (y + 1) * stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      let v = line[i];
      if (f === 1) v = (v + a) & 0xff;
      else if (f === 2) v = (v + b) & 0xff;
      else if (f === 3) v = (v + ((a + b) >> 1)) & 0xff;
      else if (f === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 0xff;
      }
      cur[i] = v;
    }
    prev = cur;
  }
  const rgba = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = out[i * bpp]; rgba[i * 4 + 1] = out[i * bpp + 1]; rgba[i * 4 + 2] = out[i * bpp + 2];
    rgba[i * 4 + 3] = bpp === 4 ? out[i * bpp + 3] : 255;
  }
  return { w, h, rgba };
}

function pngStats(png) {
  const d = decodePng(png);
  if (d.unsupported) return d;
  const { w, h, rgba } = d;
  let n = 0, s = 0, s2 = 0;
  const stepX = Math.max(1, Math.floor(w / 256)), stepY = Math.max(1, Math.floor(h / 256));
  for (let y = 0; y < h; y += stepY) {
    for (let x = 0; x < w; x += stepX) {
      const i = (y * w + x) * 4;
      const l = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
      n++; s += l; s2 += l * l;
    }
  }
  const mean = s / n;
  return { w, h, mean: +mean.toFixed(2), std: +Math.sqrt(s2 / n - mean * mean).toFixed(2) };
}

const CRC_TABLE = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, crc]);
}
function encodePng(rgba, w, h) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr), pngChunk('IDAT', deflateSync(raw, { level: 6 })), pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Fraction of pixels whose luma moved > 2/255, and the mean absolute delta. */
function frameDiff(aBuf, bBuf) {
  const a = decodePng(aBuf), b = decodePng(bBuf);
  if (a.unsupported || b.unsupported) fail('frameDiff: undecodable frame');
  if (a.w !== b.w || a.h !== b.h) fail('frameDiff: size mismatch');
  let changed = 0, sum = 0, n = 0;
  const stepX = Math.max(1, Math.floor(a.w / 512)), stepY = Math.max(1, Math.floor(a.h / 512));
  for (let y = 0; y < a.h; y += stepY) {
    for (let x = 0; x < a.w; x += stepX) {
      const i = (y * a.w + x) * 4;
      const la = 0.299 * a.rgba[i] + 0.587 * a.rgba[i + 1] + 0.114 * a.rgba[i + 2];
      const lb = 0.299 * b.rgba[i] + 0.587 * b.rgba[i + 1] + 0.114 * b.rgba[i + 2];
      const d = Math.abs(la - lb);
      if (d > 2) changed++;
      sum += d; n++;
    }
  }
  return { changedFrac: changed / n, meanAbs: sum / n };
}

/** Side-by-side grid: `rows` is an array of rows of PNG buffers. */
function composeGrid(rows, outPath) {
  const dec = rows.map((row) => row.map(decodePng));
  const fw = dec[0][0].w, fh = dec[0][0].h;
  const cols = Math.max(...dec.map((r) => r.length));
  const GAP = 10;
  const SW = fw * cols + GAP * (cols + 1);
  const SH = fh * dec.length + GAP * (dec.length + 1);
  const canvas = Buffer.alloc(SW * SH * 4);
  for (let i = 0; i < SW * SH; i++) {
    canvas[i * 4] = 14; canvas[i * 4 + 1] = 16; canvas[i * 4 + 2] = 22; canvas[i * 4 + 3] = 255;
  }
  const blit = (d, dx, dy) => {
    for (let y = 0; y < d.h; y++) {
      const src = y * d.w * 4;
      const dst = ((dy + y) * SW + dx) * 4;
      d.rgba.copy(canvas, dst, src, src + d.w * 4);
    }
  };
  dec.forEach((row, r) => row.forEach((d, c) => {
    blit(d, GAP + c * (fw + GAP), GAP + r * (fh + GAP));
  }));
  writeFileSync(outPath, encodePng(canvas, SW, SH));
  return { w: SW, h: SH };
}

/** 2-column x R rows side-by-side sheet. */
function composeSheet(rows, outPath) {
  return composeGrid(rows, outPath);
}

// --- boot --------------------------------------------------------------------

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });

let backend = 'unknown';

async function freshPage() {
  await send('Page.navigate', { url: `http://localhost:${VITE}${PAGE_BASE}` });
  let ready = false;
  for (let i = 0; i < 120; i++) {
    await sleep(500);
    try {
      ready = await evaluate('typeof window.__bloodCompare === "object"');
    } catch { /* still booting */ }
    if (ready) break;
  }
  if (!ready) fail('__bloodCompare never appeared');
  await evaluate('window.__bloodCompare.pause()');
  backend = await evaluate('window.__bloodCompare.state().backend');
  if (backend !== 'webgpu') fail(`backend is "${backend}" — not the WebGPU path`);
  // Hide the page chrome permanently: updateDiag() re-shows #paused on every
  // draw, so an inline display:none is not enough — this is a look capture,
  // not a UI capture.
  await evaluate(`(() => {
    const style = document.createElement('style');
    style.textContent = '#ui, #status, #paused, #errors { display: none !important; }';
    document.head.appendChild(style);
    return true;
  })()`);
}

const shots = [];

async function shoot(name, meta) {
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  const buf = Buffer.from(shot.result.data, 'base64');
  writeFileSync(`${OUT}/${name}`, buf);
  const stats = pngStats(buf);
  if (stats.unsupported) fail(`${name}: not a decodable 8-bit RGB(A) PNG`);
  if ((stats.std ?? 0) < MIN_LUMA_STD) {
    fail(`${name}: flat frame (luma std ${stats.std} < ${MIN_LUMA_STD}) — nothing rendered`);
  }
  shots.push({ ...meta, file: name, std: stats.std, buf });
  console.log(`${name}  (luma std=${stats.std})`);
}

// --- blood shape metrics -----------------------------------------------------
// Blood is the only saturated red in the lab's scene (dark backdrop, tan body proxy).
function bloodMask(d) {
  const { w, h, rgba } = d;
  const mask = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < w * h; i++, p += 4) {
    const r = rgba[p], g = rgba[p + 1], b = rgba[p + 2];
    mask[i] = r > 60 && r > 2.5 * g && r > 2.5 * b ? 1 : 0;
  }
  return mask;
}

/** coverage: blood pixels / frame. largestShare: the biggest 4-connected piece / all blood.
 *  raggedness: that piece's outline squared over 4*pi*area (1 = a disc). pieces: pieces of 12 px or more. */
function shapeMetrics(d) {
  const { w, h } = d;
  const mask = bloodMask(d);
  const label = new Int32Array(w * h).fill(-1);
  const stack = [];
  let total = 0, best = { area: 0, perimeter: 0 }, pieces = 0;
  for (let s = 0; s < w * h; s++) {
    if (!mask[s] || label[s] !== -1) continue;
    let area = 0, perimeter = 0;
    stack.push(s); label[s] = s;
    while (stack.length) {
      const i = stack.pop();
      area++;
      const x = i % w, y = (i - x) / w;
      const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
      for (const j of nb) {
        if (j < 0 || !mask[j]) { perimeter++; continue; }
        if (label[j] === -1) { label[j] = s; stack.push(j); }
      }
    }
    total += area;
    if (area >= 12) pieces++;
    if (area > best.area) best = { area, perimeter };
  }
  return {
    coverage: +(total / (w * h)).toFixed(5),
    largestShare: total ? +(best.area / total).toFixed(4) : 0,
    raggedness: best.area ? +((best.perimeter * best.perimeter) / (4 * Math.PI * best.area)).toFixed(2) : 0,
    pieces,
  };
}

/** Half-size copy of a PNG (2x2 box filter): the nine-row sheet is otherwise 2440 x 5500. */
function halvePng(buf) {
  const d = decodePng(buf);
  const w = d.w >> 1, h = d.h >> 1;
  const out = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 4; c++) {
        const a = (y * 2 * d.w + x * 2) * 4 + c;
        out[(y * w + x) * 4 + c] = (d.rgba[a] + d.rgba[a + 4] + d.rgba[a + d.w * 4] + d.rgba[a + d.w * 4 + 4] + 2) >> 2;
      }
    }
  }
  return encodePng(out, w, h);
}

/** The same rectangle (the blood's bounds over all the frames, padded) cut from each frame and doubled. */
function cropToBlood(bufs, pad = 16) {
  const dec = bufs.map(decodePng);
  const { w, h } = dec[0];
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (const d of dec) {
    const mask = bloodMask(d);
    for (let i = 0; i < w * h; i++) {
      if (!mask[i]) continue;
      const x = i % w, y = (i - x) / w;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) fail('cropToBlood: no blood in any frame');
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad);
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
  return dec.map((d) => {
    const out = Buffer.alloc(cw * 2 * ch * 2 * 4);
    for (let y = 0; y < ch * 2; y++) {
      for (let x = 0; x < cw * 2; x++) {
        const s = ((y0 + (y >> 1)) * w + x0 + (x >> 1)) * 4;
        d.rgba.copy(out, (y * cw * 2 + x) * 4, s, s + 4);
      }
    }
    return encodePng(out, cw * 2, ch * 2);
  });
}

// --- run ---------------------------------------------------------------------
await freshPage();
const api = (expr) => evaluate(`window.__bloodCompare.${expr}`);
await api('setSource(400, 300)');

async function setLook(look) {
  if (look === 'current') { await api(`setShape('current')`); return; }
  await api(`setShape('splash')`);
  // a commit from before the sheets has no sprite modes: its splash IS the procedural look
  if (look === 'procedural' && !(await evaluate('typeof window.__bloodCompare.setSplashSprites === "function"'))) return;
  await api(`setSplashSprites(${JSON.stringify(look)})`);
  if (look === 'sheets') {
    await api('setSplashTime(0.30)');
    let ready = false;
    for (let i = 0; i < 100 && !ready; i++) {
      await api('present()');
      if (await api('splashSheetsFailed()')) fail('the sheet atlases failed to load (see the page console)');
      ready = await api('splashSheetsReady()');
      if (!ready) await sleep(100);
    }
    if (!ready) fail('the sheet atlases never loaded (splashSheetsReady stayed false for 10 s)');
  }
}

const records = [];
const grid = [];
for (const cam of CAMS) {
  await api(`setCamera(${JSON.stringify({ yaw: cam.yaw, pitch: cam.pitch, distance: cam.distance })})`);
  for (const sec of TIMES) {
    const row = [];
    for (const look of LOOKS) {
      await setLook(look);
      await api(`setSplashTime(${sec})`);
      await api('present()');
      const name = `${look}-${cam.name}-t${sec.toFixed(2)}.png`;
      await shoot(name, { look, camera: cam.name, sec });
      const buf = shots[shots.length - 1].buf;
      const metrics = shapeMetrics(decodePng(buf));
      records.push({ look, camera: cam.name, sec, file: name, ...metrics });
      console.log(`${name}  coverage ${(metrics.coverage * 100).toFixed(2)}%  largest ${(metrics.largestShare * 100).toFixed(0)}%  ragged ${metrics.raggedness}  pieces ${metrics.pieces}`);
      row.push(buf);
    }
    grid.push(row);
  }
}
composeSheet(grid, `${OUT}/sheet.png`);
writeFileSync(`${OUT}/sheet.png`, halvePng(readFileSync(`${OUT}/sheet.png`)));
console.log(`sheet.png  (rows ${CAMS.map((c) => c.name).join('/')} x ${TIMES.join('/')} s, columns ${LOOKS.join(' | ')}; half size)`);
if (LOOKS.includes('sheets')) {
  // the sheets alone, close: one shared rectangle, doubled (rows = camera, columns = time)
  const close = cropToBlood(shots.filter((s) => s.look === 'sheets').map((s) => s.buf));
  composeGrid(CAMS.map((_, r) => close.slice(r * TIMES.length, (r + 1) * TIMES.length)), `${OUT}/sheet-close.png`);
  console.log(`sheet-close.png  (the sheets only, 2x crop: rows ${CAMS.map((c) => c.name).join('/')}, columns ${TIMES.join('/')} s)`);
}

function rendererGuard() {
  const rendererErrors = consoleErrors.filter((t) => /THREE\.WebGPURenderer.*(pipeline|ShaderModule|fragment error|unresolved value)/i.test(t));
  if (rendererErrors.length > 0) fail(`renderer pipeline error: ${rendererErrors[0].slice(0, 300)}`);
  const realExceptions = pageExceptions.filter((t) => !/NotFoundError|setPointerCapture/.test(t));
  if (realExceptions.length > 0) fail(`page threw: ${realExceptions[0]}`);
}

if (SHOTS_ONLY) {
  rendererGuard();
  writeFileSync(`${OUT}/captures.json`, JSON.stringify({ url: PAGE_BASE, backend, viewport: { width: W, height: H }, cameras: CAMS, times: TIMES, looks: LOOKS, records }, null, 2) + '\n');
  await stopStarted();
  process.exit(0);
}

// determinism: the same sheet frame shot twice is the same picture
await api(`setCamera(${JSON.stringify(CAMS[0])})`);
await setLook('sheets');
await api('setSplashTime(0.30)'); await api('present()');
await shoot('sheets-side-t0.30-again.png', { look: 'sheets', repeat: true });
const repeat = frameDiff(readFileSync(`${OUT}/sheets-side-t0.30.png`), readFileSync(`${OUT}/sheets-side-t0.30-again.png`));
rmSync(`${OUT}/sheets-side-t0.30-again.png`);

// slow motion: five frames 1/60 s apart at one fifth speed, around 0.30 s
let slowmo = null;
if (SLOWMO) {
  const bufs = [];
  for (const [i, t] of SLOW_TIMES.entries()) {
    await api(`setSplashTime(${t})`); await api('present()');
    await shoot(`sheets-side-slow-${i}.png`, { look: 'sheets', slowmo: true, sec: t });
    bufs.push(shots[shots.length - 1].buf);
  }
  composeGrid([cropToBlood(bufs)], `${OUT}/sheet-slowmo.png`);
  slowmo = { times: SLOW_TIMES, steps: bufs.slice(1).map((b, i) => +(frameDiff(bufs[i], b).changedFrac * 100).toFixed(3)) };
  console.log(`sheet-slowmo.png  (${SLOW_TIMES.join(' / ')} s, 2x crop; frame-to-frame changed % ${slowmo.steps.join(' / ')})`);
}

// cost: eight live events; the layer hidden, procedural sprites, sheets; interleaved rounds
await api(`setCamera(${JSON.stringify(BENCH_CAM)})`);
const MODES = [
  { name: 'none', sprites: 'procedural', layer: false },
  { name: 'procedural', sprites: 'procedural', layer: true },
  { name: 'sheets', sprites: 'sheets', layer: true },
];
const bench = [];
for (let round = 0; round < BENCH_ROUNDS; round++) {
  for (const m of MODES) {
    const r = await api(`benchSplash(${JSON.stringify({ sprites: m.sprites, layer: m.layer, events: BENCH_EVENTS, frames: BENCH_FRAMES })})`);
    bench.push({ mode: m.name, round, ...r });
    console.log(`bench ${m.name} round ${round}: gpu ${r.gpu ? `${r.gpu.medianMs} ms (quartiles ${r.gpu.p25Ms} to ${r.gpu.p75Ms})` : 'no timestamps'}  fenced ${r.medianMs} ms`);
  }
}
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const summarize = (pick) => Object.fromEntries(MODES.map((m) => {
  const xs = bench.filter((b) => b.mode === m.name).map(pick);
  return [m.name, { median: +median(xs).toFixed(4), min: +Math.min(...xs).toFixed(4), max: +Math.max(...xs).toFixed(4) }];
}));
const hasGpu = bench.every((b) => b.gpu);
const costOf = (clock, s) => {
  // noise: the widest round-to-round range of any one mode's median
  const noise = +Math.max(...Object.values(s).map((v) => v.max - v.min)).toFixed(4);
  const d = (a, b) => +(s[a].median - s[b].median).toFixed(4);
  const diffs = { proceduralOverNone: d('procedural', 'none'), sheetsOverNone: d('sheets', 'none'), sheetsOverProcedural: d('sheets', 'procedural') };
  return { clock, unit: 'ms', perMode: s, noise, diffs, resolved: Object.fromEntries(Object.entries(diffs).map(([k, v]) => [k, Math.abs(v) > noise])) };
};
const cost = {
  events: BENCH_EVENTS, frames: BENCH_FRAMES, rounds: BENCH_ROUNDS, camera: BENCH_CAM,
  sheetCards: bench.find((b) => b.mode === 'sheets').sheetCards,
  gpu: hasGpu ? costOf('scene pass GPU timestamps, median of each round', summarize((b) => b.gpu.medianMs)) : null,
  fenced: costOf('fenced wall time (draw to timestamp resolve), median of each round', summarize((b) => b.medianMs)),
};
for (const c of [cost.gpu, cost.fenced]) {
  if (!c) continue;
  console.log(`cost, ${c.clock}:`);
  for (const [k, v] of Object.entries(c.perMode)) console.log(`  ${k.padEnd(10)} ${v.median} ms  (rounds ${v.min} to ${v.max})`);
  console.log(`  noise ${c.noise} ms; sheets over procedural ${c.diffs.sheetsOverProcedural} ms (${c.resolved.sheetsOverProcedural ? 'resolved' : 'NOT resolved: inside the noise'})`);
}

// --- gates -------------------------------------------------------------------
const at = (look, camera, sec) => records.find((r) => r.look === look && r.camera === camera && r.sec === sec);
const gates = [];
const gate = (name, ok, detail) => { gates.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: ${detail}`); };
for (const camera of ['side', 'threeq']) {
  const s = at('sheets', camera, 0.30), c = at('current', camera, 0.30);
  gate(`sheets ${camera} 0.30 s is mostly one piece`, s.largestShare >= 0.6, `largest piece ${(s.largestShare * 100).toFixed(0)}% of the blood (current: ${(c.largestShare * 100).toFixed(0)}%)`);
  gate(`sheets ${camera} 0.30 s is ragged, not a blob`, s.raggedness >= 3, `raggedness ${s.raggedness} (a disc is 1)`);
  gate(`sheets ${camera} 0.30 s is big enough to read`, s.coverage >= 0.015, `covers ${(s.coverage * 100).toFixed(2)}% of the frame`);
}
const vsProcedural = frameDiff(readFileSync(`${OUT}/sheets-side-t0.30.png`), readFileSync(`${OUT}/procedural-side-t0.30.png`));
gate('sheets differ from procedural sprites', vsProcedural.changedFrac > 0.004, `side 0.30 s: ${(vsProcedural.changedFrac * 100).toFixed(2)}% of pixels changed`);
gate('a sheet frame repeats exactly', repeat.changedFrac === 0, `changed ${(repeat.changedFrac * 100).toFixed(3)}%`);
{
  // The gate is the GPU clock. It passes when sheets are within 10% of procedural, or the difference is inside the
  // round-to-round noise (then the detail says so: "not measurably slower", not "as fast").
  const c = cost.gpu ?? cost.fenced;
  const p = c.perMode.procedural.median, s = c.perMode.sheets.median;
  const ok = s <= p * 1.1 || !c.resolved.sheetsOverProcedural;
  gate('sheets cost no more than procedural sprites', ok,
    `${BENCH_EVENTS} events, ${c === cost.gpu ? 'GPU pass' : 'fenced (no GPU timestamps)'}: sheets ${s} ms, procedural ${p} ms, layer hidden ${c.perMode.none.median} ms; noise ${c.noise} ms; difference ${c.diffs.sheetsOverProcedural} ms ${c.resolved.sheetsOverProcedural ? 'resolved' : 'not resolved'}`);
}

rendererGuard();
writeFileSync(`${OUT}/captures.json`, JSON.stringify({
  url: PAGE_BASE, backend, viewport: { width: W, height: H }, cameras: CAMS, times: TIMES, looks: LOOKS,
  records, repeat, slowmo, cost, bench, gates,
}, null, 2) + '\n');
await stopStarted();
process.exit(gates.every((g) => g.ok) ? 0 : 1);
