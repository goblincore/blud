// src/lab/sdf-zombie/webgpu/game-demo-autoplay.ts
//
// `?demofile=<name>|latest`: a page that plays a saved recording by itself
// (demo replay, 2026-11-30). Open the link F7 prints after saving and watch.
//
// The recording replays exactly only in the world it was recorded in, so the
// page first checks its own boot flags (level, seed, ...) against the file's
// and, if they differ, reloads itself with the file's flags. Then it waits for
// the warm-up, plays the run at recorded speed and says on screen whether
// every frame matched the recording.

import type { GameContext } from './game-context';
import type { DemoFile } from './demo-recorder';
import { demoFilePath, playbackQueryFor, sameWorldFlags } from './demo-boot-mode';
import { setDemoBanner } from './game-demo-record';
import { runDemoReplay } from './game-demo-replay';

async function resolveName(name: string): Promise<string> {
  if (name !== 'latest') return name;
  const list = await fetch('/__lab/list-demos', { cache: 'no-store' }).then((r) => r.json() as Promise<string[]>);
  if (!list.length) throw new Error('no recordings saved yet (record with ?demo=record, F7 to stop)');
  return list[0]!.replace(/\.dem\.json$/, '');
}

export async function autoplayDemoFile(ctx: GameContext, requested: string): Promise<void> {
  try {
    const name = await resolveName(requested);
    setDemoBanner(ctx, `loading ${name}…`);
    const file = await fetch(demoFilePath(name), { cache: 'no-store' }).then((r) => {
      if (!r.ok) throw new Error(`no recording '${name}' (${r.status})`);
      return r.json() as Promise<DemoFile>;
    });
    if (!sameWorldFlags(file.query, location.search) || requested !== name) {
      // Wrong level/seed for this file (or 'latest' resolved): reload into the right world.
      location.replace(`${location.pathname}?${playbackQueryFor(file.query, name)}`);
      return;
    }
    if (file.meta?.fromBoot !== true) throw new Error(`'${name}' was recorded mid-game; only ?demo=record recordings replay`);
    setDemoBanner(ctx, `${name}: waiting for the warm-up…`);
    await ctx.boot.warmPromise;
    await new Promise((r) => setTimeout(r, 1500)); // the loader overlay fades out
    let drift = -1;
    const res = await runDemoReplay(ctx, file, {
      speed: 1,
      onFrame: (f, total, matches) => {
        if (matches === false && drift < 0) drift = f;
        if (f % 15 === 0 || f === total - 1) {
          setDemoBanner(ctx, `REPLAY ▶ ${name}  ${f + 1}/${total}${drift >= 0 ? `  (diverged at ${drift})` : ''}`);
        }
      },
    });
    const verdict = res.firstDivergence === -1 ? 'matched the recording on every frame'
      : res.firstDivergence === null ? 'done (no recorded hashes to compare)'
        : `DIVERGED from the recording at frame ${res.firstDivergence}`;
    setDemoBanner(ctx, `REPLAY done: ${name}, ${res.frames} frames — ${verdict}. Reload to play again.`);
    console.info(`[demo] replay ${name}: ${verdict}`, res);
  } catch (e) {
    setDemoBanner(ctx, `replay failed: ${e instanceof Error ? e.message : String(e)}`);
    console.error('[demo] autoplay', e);
  }
}
