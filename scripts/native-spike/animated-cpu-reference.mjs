// Launch the paired benchmark under servers.sh with the same fixture on both
// pages. Serve the production modules from a local, pre-optimization
// commit on the reference page. No checkout or changes to either source tree.
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { createServer } from 'vite';

const [, , revision, output, ...scenes] = process.argv;
if (!/^[0-9a-f]{7,40}$/.test(revision) || !output || !scenes.length)
  throw Error('Usage: animated-cpu-reference.mjs COMMIT_SHA OUT crowd [path/to/demo.dem.json]');
const sources = new Map([
  'game-tick', 'game-render-controls', 'zombie-gpu', 'crowd-type', 'crowd-atlas',
  'impact-splash', 'shell-hull-outer', 'occluder-hull', 'surface-blood-view', 'blood-view-gpu',
].map(name => {
  const file = 'src/lab/sdf-zombie/webgpu/' + name + '.ts';
  return [file, execFileSync('git', ['show', revision + ':' + file], { encoding: 'utf8' })];
}));
const seen = new Set();
const port = Number(process.env.LAB_VITE_PORT) + 1;
const cacheDir = mkdtempSync(join(tmpdir(), 'blud-cpu-reference-'));
let server;
try {
  server = await createServer({
    cacheDir,
    server: { port, strictPort: true, hmr: false },
    plugins: [{
      name: 'animated-cpu-reference', enforce: 'pre',
      load(id) {
        const file = relative(process.cwd(), id);
        if (!sources.has(file)) return;
        seen.add(file);
        return sources.get(file);
      },
    }],
  });
  await server.listen();
  for (const scene of scenes) {
    const args = ['scripts/native-spike/animated-cpu.mjs', output];
    if (scene !== 'crowd') args.push(scene);
    const child = spawn(process.execPath, args, {
      stdio: 'inherit', env: { ...process.env, REFERENCE_PORT: String(port) },
    });
    const [code] = await once(child, 'exit');
    if (code !== 0 || seen.size !== sources.size) throw Error('Incomplete comparison for ' + scene);
  }
} finally {
  await server?.close();
  rmSync(cacheDir, { recursive: true, force: true });
}
