// Hand cannon FPV cycle/visual gate. Own tab, bounded CDP, warm-ready required.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { waitForLoader } from './lib/wait-loader.mjs';

const VITE = Number(process.argv[2] ?? 5296);
const CDP = Number(process.argv[3] ?? 9296);
const OUT = process.env.GAME_OUT ?? 'docs/dev-notes/2026-11-22-hand-cannon/runtime';
const W = Number(process.env.GAME_W ?? 800);
const H = Number(process.env.GAME_H ?? 600);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (msg) => { console.error(`FAIL: ${msg}`); process.exit(1); };

const tab = await (
  await fetch(`http://localhost:${CDP}/json/new?about:blank`, { method: 'PUT' })
).json();
const __closeTabUrl = `http://localhost:${CDP}/json/close/${tab.id}`;
process.on('exit', () => {
  try { execFileSync('curl', ['-s', '-m', '2', __closeTabUrl], { stdio: 'ignore' }); } catch {}
});

const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((ok, err) => { ws.onopen = ok; ws.onerror = err; });
let seq = 0;
const pending = new Map();
const consoleEvents = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === 'Runtime.consoleAPICalled') {
    consoleEvents.push({
      type: m.params.type,
      text: m.params.args.map((a) => a.value ?? a.description ?? '').join(' '),
    });
  }
  if (m.method === 'Runtime.exceptionThrown') {
    consoleEvents.push({ type: 'exception', text: JSON.stringify(m.params.exceptionDetails).slice(0, 500) });
  }
};
const sendRaw = (method, params = {}) => new Promise((resolve) => {
  const id = ++seq; pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params }));
});
const send = (method, params = {}) => withTimeout(sendRaw(method, params), 30000, method);
const evaluate = async (expression) => {
  const r = await withTimeout(send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }), 30000,
    `evaluate timed out: ${expression.slice(0, 80)}`);
  if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
  return r.result?.result?.value;
};

/** A crashed/tab-busy target never answers a CDP request — every await needs
 *  a bound, or the driver hangs forever with zero diagnostics. */
function withTimeout(p, ms, what) {
  return Promise.race([
    p,
    new Promise((_, rej) => setTimeout(() => rej(new Error(`TIMEOUT(${ms}ms): ${what}`)), ms)),
  ]);
}

mkdirSync(OUT, { recursive: true });
let shotCount = 0;
async function shot(name) {
  const s = await send('Page.captureScreenshot', { format: 'png' });
  const buf = Buffer.from(s.result.data, 'base64');
  writeFileSync(`${OUT}/${name}.png`, buf);
  shotCount++;
  console.log(`  shot ${name}.png (${buf.length} bytes)`);
}

await send('Page.enable');
await send('Runtime.enable');
await fetch(`http://localhost:${CDP}/json/activate/${tab.id}`);
await send('Page.bringToFront');
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });

const url = `http://localhost:${VITE}/sdf-game.html?level=arena&spawn=zombie&cannon=1&god&seed=20261122`;
console.log(`game ${url}`);
await send('Page.navigate', { url });
await waitForLoader(evaluate, { timeoutSec: 300, settleMs: 500 });
const warm = await evaluate('window.__warmGate');
if (warm?.phase !== 'ready') fail(`warm gate ${JSON.stringify(warm)}`);
for (const panel of ['woundPanel','gooPanel','vhsPanel','lightLayersPanel','dynamitePanel','shutterPanel']) await evaluate(`__sdfGame.${panel}?.(false)`);
await evaluate('__sdfGame.setLoopRunning(false)');
await evaluate('__sdfGame.freeze(true); __sdfGame.setLightClockFrozen?.(true)');
await evaluate('__sdfGame.step(2, 1/60)');
if (!(await evaluate('__sdfGame.cannon()?.ready'))) fail('cannon not loaded/ready');
const timing = await evaluate('__sdfGame.cannon().timing');
const report = { width: W, height: H, timing, warm, warmDone: await evaluate('__sdfGame.warmDone()'), errors: [], samples: [] };
async function sample(name) {
  const d = await evaluate('__sdfGame.cannon()');
  report.samples.push({ name, ...d });
  await shot(name);
  return d;
}
await sample('fpv-idle');
// Off-centre reticle: a slug that used the camera forward would pass this unnoticed.
await evaluate('__sdfGame.setAimPoint(0.35, -0.25)');
await evaluate('__sdfGame.step(2, 1/60)');
const before = (await evaluate('__sdfGame.projectiles()')).length;
if (!(await evaluate('__sdfGame.fireCannon()'))) fail('first fire refused');
if (await evaluate('__sdfGame.fireCannon()')) fail('second fire accepted before the breech cycled');
const after = (await evaluate('__sdfGame.projectiles()')).length;
if (after !== before + 1) fail(`expected one slug, projectiles ${before} -> ${after}`);
const shotInfo = (await evaluate('__sdfGame.cannon()')).lastShot;
const dot = shotInfo.dir[0]*shotInfo.aim[0] + shotInfo.dir[1]*shotInfo.aim[1] + shotInfo.dir[2]*shotInfo.aim[2];
if (!(dot > 0.98)) fail(`slug left ${Math.acos(Math.min(1, dot)) * 180 / Math.PI} deg off the reticle`);
report.shot = { ...shotInfo, dot };
await evaluate('__sdfGame.step(3, .015)');
const kick = await sample('fpv-fire-045');
if (!kick.flash || kick.loaded || kick.shots !== 1) fail('fire envelope/chamber wrong');
let elapsed = .045;
const beats = [['reach',.14],['twist',.26],['withdraw',.36],['swing',.52],['eject',.66],['carry',.90],['insert',1.04],['regrip',1.16],['shut',1.28],['lock',1.44],['settled',1.60]];
for (const [name, reloadAge] of beats) {
  const target = timing.fireLeadSec + reloadAge;
  const dt = target - elapsed;
  const n = Math.ceil(dt / (1/60));
  await evaluate(`__sdfGame.step(${n},${dt/n})`);
  elapsed = target;
  const d = await sample(`fpv-${name}`);
  const close = (a, b) => Math.abs(a - b) < 0.02;
  if (name === 'twist' && !close(d.plugTwistRad, timing.twistRad)) fail(`plug not twisted at twistSec: ${d.plugTwistRad}`);
  if (name === 'withdraw' && !close(d.carrierBackM, timing.withdrawM)) fail(`plug not backed out at withdrawSec: ${d.carrierBackM}`);
  if (name === 'swing' && !close(Math.abs(d.carrierYawRad), timing.swingRad)) fail(`plug not swung at swingSec: ${d.carrierYawRad}`);
  if ((name === 'twist' || name === 'swing' || name === 'shut') && !(d.handleDistanceM < 0.005)) fail(`support hand off the handle at ${name}: ${d.handleDistanceM}`);
  if (name === 'eject' && !d.ejectedCase) fail('spent case absent');
  if (name === 'carry' && !d.carriedRound) fail('fresh round absent');
  if (name !== 'settled' && d.ready) fail(`ready mid-reload at ${name}`);
  if (name === 'settled' && (!d.ready || d.carrierYawRad !== 0 || d.plugTwistRad !== 0 || d.carrierBackM !== 0)) fail('did not return shut, locked and loaded');
}
if (!(await evaluate('__sdfGame.reloadCannon()'))) fail('manual reload refused');
await evaluate(`__sdfGame.step(${Math.ceil((timing.reloadSec + .15)*60)}, 1/60)`);
if (!(await evaluate('__sdfGame.cannon().ready'))) fail('manual reload failed');
if (!(await evaluate('__sdfGame.selectSlot("shotgun").ok'))) fail('shotgun switch refused');
await evaluate('__sdfGame.step(30, 1/60)');
if (await evaluate('__sdfGame.fireCannon()')) fail('holstered cannon fired');
if (await evaluate('__sdfGame.cannon().visible')) fail('cannon still visible when holstered');
await evaluate('__sdfGame.selectSlot("cannon"); __sdfGame.step(30,1/60)');
if (!(await evaluate('__sdfGame.cannon().visible'))) fail('cannon failed to raise');
report.errors = consoleEvents.filter(e => e.type === 'error' || e.type === 'exception');
report.gpu = await evaluate('__sdfGame.gpuDiagnostics()');
if (report.errors.length) fail(`console errors: ${JSON.stringify(report.errors.slice(-3))}`);
if (report.gpu?.lost) fail('GPU device lost');
writeFileSync(`${OUT}/gate.json`, JSON.stringify(report, null, 2) + '\n');
console.log(`PASS: ${shotCount} images; shot/aim/breech/reload/switch gates green; drawOnce ${report.warmDone?.phases?.drawOnce?.toFixed(1)} ms`);
ws.close(); process.exit(0);
