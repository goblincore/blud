// src/lab/sdf-zombie/webgpu/game-seams-replay.ts
//
// Expose recorded demo discovery, playback and individual replay steps to the browser API.

import type { DemoFile } from './demo-recorder';
import { withCtx } from './game-context';
import { DemoReplayOpts, demoSynthesize, openDemoReplay, runDemoReplay } from './game-demo-replay';
import type { GameContext } from './game-context';

export function createReplaySeams(ctx: GameContext) {
  return {
    /** Replay a `.dem` (`file` object, or a path/URL to fetch) headlessly and
     *  return `{ frames, census, ... }`. `hash: true` also digests the frame
     *  every `every` steps — the surface scripts/sdf-demo-hash.mjs drives for
     *  DEMO_HASH_DEM. The caller owns booting a page with the matching seed. */
    /** WATCHABLE REPLAY (debug). `name` = a file in docs/dev-notes/demos
     *  (with or without .dem.json), a full path, or omitted = the newest
     *  recording (F7 records). Real-time by default; `stopAt: n` freezes on
     *  frame n (e.g. the frame after a headshot). `__sdfGame.setLoopRunning(true)`
     *  resumes live play afterwards. */
    replayDemo: async (name?: string, opts: DemoReplayOpts = {}) => {
      let path = name;
      if (!path) {
        const list = await fetch('/__lab/list-demos', { cache: 'no-store' }).then(r => r.json()) as string[];
        if (!list.length) throw new Error('replayDemo: no recordings in docs/dev-notes/demos (press F7 to record)');
        path = list[0]!;
      }
      if (!path.includes('/')) path = `/docs/dev-notes/demos/${path.endsWith('.json') ? path : `${path}.dem.json`}`;
      const file = await fetch(path, { cache: 'no-store' }).then(r => {
        if (!r.ok) throw new Error(`replayDemo: fetch ${path} -> ${r.status}`);
        return r.json() as Promise<DemoFile>;
      });
      console.info(`[sdf-game] replayDemo ${path}: ${file.frames.length} frames`);
      return runDemoReplay(ctx, file, { speed: 1, resume: true, ...opts });
    },
    /** Recordings on disk, newest first. */
    demoList: () => fetch('/__lab/list-demos', { cache: 'no-store' }).then(r => r.json() as Promise<string[]>),
    /** FRAME-BY-FRAME REPLAY, for capture scripts. Open a recording (a
     *  DemoFile or a URL path to one) on a fresh `?demo=replay` page, then
     *  `demoReplayStep(n)` plays n frames and resolves once the last one is
     *  drawn and the GPU is idle, so the canvas IS that frame — screenshot it
     *  — and `demoReplayClose()` restores the page and returns the summary.
     *  See docs/tasks/engineering.md "Recording and replaying a run". */
    demoReplayOpen: async (fileOrPath: DemoFile | string) => {
      if (ctx.demo.replaySession && !ctx.demo.replaySession.done) throw new Error('demoReplayOpen: a replay is already open (demoReplayClose() first)');
      const file = typeof fileOrPath === 'string'
        ? await fetch(fileOrPath, { cache: 'no-store' }).then((r) => {
          if (!r.ok) throw new Error(`demoReplayOpen: fetch ${fileOrPath} -> ${r.status}`);
          return r.json() as Promise<DemoFile>;
        })
        : fileOrPath;
      ctx.demo.replaySession = await openDemoReplay(ctx, file);
      return { total: ctx.demo.replaySession.total, fromBoot: file.meta?.fromBoot === true, traced: Array.isArray(file.meta?.stateTrace) };
    },
    demoReplayStep: async (n = 1) => {
      if (!ctx.demo.replaySession) throw new Error('demoReplayStep: no replay open (demoReplayOpen first)');
      let last: { frame: number; stateHash: string; matches: boolean | null } | null = null;
      let mismatches = 0;
      for (let i = 0; i < Math.max(1, Math.floor(n)); i++) {
        const r = await ctx.demo.replaySession.stepOne();
        if (!r) break;
        last = r;
        if (r.matches === false) mismatches++;
      }
      await ctx.boot.handle.resolveGpu();
      return { ...(last ?? { frame: ctx.demo.replaySession.frame - 1, stateHash: null, matches: null }), mismatches, done: ctx.demo.replaySession.done, total: ctx.demo.replaySession.total };
    },
    demoReplayClose: (opts: { resume?: boolean } = {}) => {
      if (!ctx.demo.replaySession) return null;
      const r = ctx.demo.replaySession.close(opts);
      ctx.demo.replaySession = null;
      return r;
    },
    demoReplay: (fileOrPath: DemoFile | string, opts: DemoReplayOpts = {}) => {
      if (typeof fileOrPath === 'string') {
        return fetch(fileOrPath, { cache: 'no-store' })
          .then((r) => {
            if (!r.ok) throw new Error(`demoReplay: fetch ${fileOrPath} -> ${r.status}`);
            return r.json() as Promise<DemoFile>;
          })
          .then((file) => runDemoReplay(ctx, file, opts));
      }
      return runDemoReplay(ctx, fileOrPath, opts);
    },
    /** The executor's stand-in for a hand-played run: drive the scripted
     *  firefight through the input seam and return the recording. See
     *  demoSynthesize's note — it records a fight that actually happened. */
    demoSynthesize: withCtx(ctx, demoSynthesize),
  };
}
