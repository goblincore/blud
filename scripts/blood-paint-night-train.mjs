// Blood paint on Night Train (final review of the blood paint branch): the arena is not the only level that must
// boot with paint on. Boots ?level=night-train with paint (the default), FAILS on any console error, page exception,
// WebGPU/WGSL/pipeline warning, uncaptured GPU error or device loss, reports the surface-blood warm-up
// (phases.surfaceBlood: precompile, brush warm-up included), then drops test blood (surfaceBloodBurst) on the floor
// around the player and checks it baked: bloodPaint().stamps > 0 and overlayVertices > 0. Prints one JSON line.
//
// Headless Chrome only (scripts/blood-paint-night-train.sh starts it): the in-app browser loses the WebGPU device.
const VITE = process.env.LAB_VITE_PORT ?? '5369', CDP = process.env.LAB_CDP_PORT ?? '9369';

const tab = await (await fetch(`http://localhost:${CDP}/json/new?about:blank`, { method: 'PUT' })).json();
const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((ok, err) => { ws.onopen = ok; ws.onerror = err; });
let seq = 0;
const pending = new Map(), events = [];
const GPU_WARNING = /webgpu|wgsl|pipeline|shader|invalid|validation|destroyed|device (was )?lost|uncaptured|bpShade|bpNormal|not found on geometry/i;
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

let code = 0;
try {
  await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 750, deviceScaleFactor: 1, mobile: false });
  const url = `http://localhost:${VITE}/sdf-game.html?level=night-train&seed=123&frozen`;
  const start = Date.now();
  await send('Page.navigate', { url });
  let phase = null;
  for (let i = 0; i < 480 && phase !== 'ready'; i++) {
    await sleep(500);
    await clean('boot');
    phase = await evaluate('window.__warmGate?.phase').catch(() => null);
    check(phase !== 'failed', 'warm gate failed');
  }
  check(phase === 'ready', 'warm-ready timeout');
  check(await evaluate('__sdfGame.backend') === 'webgpu', 'backend is not webgpu');
  const warm = await evaluate('window.__warmDone');
  const before = await evaluate('__sdfGame.bloodPaint()');
  check(before !== null, 'paint is off on Night Train (bloodPaint() is null)');
  // test blood straight down on a ring of points around the player's feet
  const laid = await evaluate(`(() => { const g = __sdfGame; g.freeze(true); const p = g.pose().pos; let hits = 0;
    for (let k = 0; k < 8; k++) { const a = k * 0.785, x = p[0] + Math.cos(a) * 0.9, z = p[2] + Math.sin(a) * 0.9;
      if (g.surfaceBloodBurst([x, p[1] + 1.5, z], [x, p[1] - 2.5, z], 12)) hits++; }
    g.step(90); return { pos: p, hits }; })()`);
  await clean('after the blood');
  const paint = await evaluate('__sdfGame.bloodPaint()');
  const stains = await evaluate('__sdfGame.surfaceBloodStats()');
  const out = { level: 'night-train', bootMs: Date.now() - start, surfaceBloodWarmMs: +(warm?.phases?.surfaceBlood ?? NaN).toFixed(1),
    drawOnceMs: +(warm?.phases?.drawOnce ?? NaN).toFixed(0), at: laid.pos, bursts: laid.hits,
    paint: { stamps: paint.stamps, tiles: paint.tiles, capacity: paint.capacity, maxTiles: paint.maxTiles, overlayVertices: paint.overlayVertices,
      queued: paint.queued, stampMs: paint.stampMs }, stains: stains.stains, errors: events.length };
  console.log(JSON.stringify(out));
  check(laid.hits > 0, 'no floor under the player for the test blood');
  check(paint.stamps > 0, 'no paint stamps on Night Train');
  check(paint.overlayVertices > 0, 'paint stamped but no overlay drawn');
} catch (e) {
  console.error(String(e)); code = 1;
} finally {
  await fetch(`http://localhost:${CDP}/json/close/${tab.id}`).catch(() => {});
  ws.close();
}
process.exit(code);
