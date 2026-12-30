// src/lab/sdf-zombie/webgpu/demo-replay-determinism.test.ts
//
// One test group per cause that made a recorded run replay to a DIFFERENT
// sim state (2026-11-30, measured with scripts/sdf-demo-replay-check.mjs and the
// per-frame sim state hash). The GPU-free halves are tested behaviourally; the
// wiring that only exists inside game-main/game-tick is pinned by source
// tripwires, because the failure itself only reproduces across fresh page
// loads in a browser.
//
//   1. Mid-session start: a recording began from a world the page reached at
//      wall-clock frame times; replay frame 0 already differed in all 23 actors.
//      -> ?demo=record / ?demo=replay (demo-boot-mode.ts).
//   2. Stale aim style: free aim was snapshotted at record start and pinned on
//      replay, which also skipped the per-weapon sync; the first mouselook
//      turn (frame 81) moved the reticle instead of the camera.
//   3. Clicks outside the frame: every weapon but the shotgun handled its mouse
//      buttons in DOM listeners, so a replay never saw them.
//   4. Scaled dt: the recorder stored the dt AFTER the flail hit-stop, which
//      the replay's tick scaled again (negative control: frame 348, the first
//      hit-stop frame).
//   5. Worker timing: gib/corpse bake results were consumed whenever the reply
//      arrived live, but at the earliest frame on replay (frame 1012).

import { describe, expect, it } from 'vitest';
// @ts-expect-error — node:fs available in vitest
import { readFileSync } from 'node:fs';
import {
  demoBootMode, demoFileParam, demoFilePath, fromBootReplayProblem, playbackQueryFor, replayFreeAimPin, replayQueryFor,
  recordedQueryFor, sameWorldFlags, syncsAimStyle,
} from './demo-boot-mode';
import { asyncGate, bakesToAwait, beginReplayEvents, paceStep } from './demo-async-gate';
import { createDemoPlayer, createDemoRecorder } from './demo-recorder';
import { timeScale } from './flail-impact';
import { applyMouseButton } from './mouse-button';
import type { GameContext } from './game-context';
import { diffSimState, firstDivergence, hashSimState, type SimStateSnap } from './sim-state-hash';

const read = (f: string) => readFileSync(`src/lab/sdf-zombie/webgpu/${f}`, 'utf8') as string;

describe('cause 1: a replay starts from the boot state its recording started from', () => {
  it('?demo= is off unless it names a mode exactly', () => {
    expect(demoBootMode('')).toBe('off');
    expect(demoBootMode('?level=doom-e1m1')).toBe('off');
    expect(demoBootMode('?demo=recrod')).toBe('off');
    expect(demoBootMode('?level=doom-e1m1&demo=record&seed=7')).toBe('record');
    expect(demoBootMode('demo=replay')).toBe('replay');
  });

  it('the replay page keeps every boot flag and swaps record for replay', () => {
    const q = new URLSearchParams(replayQueryFor('level=doom-e1m1&seed=1234&demo=record'));
    expect(q.get('level')).toBe('doom-e1m1');
    expect(q.get('seed')).toBe('1234');
    expect(q.get('demo')).toBe('replay');
    expect(new URLSearchParams(replayQueryFor('seed=5')).get('demo')).toBe('replay');
  });

  it('a recording names its skins, and one that does not replays with the original ones', () => {
    const skins = (q: string) => new URLSearchParams(q).get('enemySkins');
    expect(skins(recordedQueryFor('?level=night-train&demo=record'))).toBe('sd');
    expect(skins(recordedQueryFor('?enemySkins=original'))).toBe('original');
    expect(skins(replayQueryFor('level=night-train&enemySkins=sd'))).toBe('sd');
    expect(skins(replayQueryFor('level=night-train'))).toBe('original');
    expect(sameWorldFlags('seed=7&enemySkins=sd', '?seed=7')).toBe(true);
    expect(sameWorldFlags('seed=7', '?seed=7')).toBe(false);
  });

  it('refuses a from-boot recording on a page that was not booted to replay, or has ticked', () => {
    const meta = { fromBoot: true, startSimFrame: 0 };
    expect(fromBootReplayProblem(meta, 0, 'replay')).toBeNull();
    expect(fromBootReplayProblem(meta, 0, 'off')).toMatch(/\?demo=replay/);
    expect(fromBootReplayProblem(meta, 21, 'replay')).toMatch(/already ticked/);
    // Legacy (mid-session) recordings keep their old, best-effort path.
    expect(fromBootReplayProblem({ fromBoot: false }, 999, 'off')).toBeNull();
    expect(fromBootReplayProblem(undefined, 999, 'off')).toBeNull();
  });

  it('boot arms the mode right where the tick is installed, before the loop can run it', () => {
    const main = read('game-main.ts');
    const cb = main.indexOf('ctx.boot.handle.setRenderCallback((dt) => {');
    const arm = main.indexOf("ctx.demo.bootMode = demoBootMode(location.search);");
    expect(cb).toBeGreaterThan(-1);
    expect(arm).toBeGreaterThan(cb);
    const tail = main.slice(arm, arm + 400);
    expect(tail).toContain("demoRecordStart(ctx, { fromBoot: true })");
    expect(tail).toContain('setLoopRunning(false)');
  });

  it('record start and replay start reset the same things (beginDemoRun)', () => {
    expect(read('game-demo-record.ts')).toMatch(/export function demoRecordStart[\s\S]{0,300}beginDemoRun\(ctx\.demo\.seed\)/);
    expect(read('game-demo-replay.ts')).toContain('beginDemoRun(file.seed);');
  });
});

describe('cause 2: a from-boot replay derives aim style as live play does', () => {
  it('live always syncs; a legacy replay pins; a from-boot replay syncs', () => {
    expect(syncsAimStyle(false, false)).toBe(true);
    expect(syncsAimStyle(true, false)).toBe(false);
    expect(syncsAimStyle(true, true)).toBe(true);
  });

  it('a from-boot replay does not pin the recorded start value', () => {
    expect(replayFreeAimPin({ fromBoot: true, freeAim: true })).toBeNull();
    expect(replayFreeAimPin({ freeAim: false })).toBe(false);
    expect(replayFreeAimPin({})).toBeNull();
  });

  it('applyInputFrame asks syncsAimStyle, not replayActive alone', () => {
    expect(read('game-player-input.ts')).toContain('if (syncsAimStyle(ctx.demo.replayActive, ctx.demo.replayFromBoot)) syncAimStyle(ctx);');
  });
});

describe('cause 3: every mouse button goes through the recorded frame', () => {
  type Calls = string[];
  function fakeCtx(live: string, calls: Calls, takes: string | null = null): GameContext {
    const weapon = (name: string) => ({
      onMouseDown: (b: number) => { calls.push(`${name}:down${b}`); return takes === name; },
      onMouseUp: (b: number) => { calls.push(`${name}:up${b}`); },
    });
    return {
      weapon: {
        slotState: { target: live, live, down: 0, up: 1, phase: 'up' },
        flail: weapon('flail'), flare: weapon('flare'), melter: weapon('melter'),
        rod: weapon('rod'), axe: weapon('axe'), launcher: weapon('launcher'),
      },
      dynamite: { press: false, release: false },
    } as unknown as GameContext;
  }

  it('a shotgun press resolves to barrels: left = both, right = one', () => {
    expect(applyMouseButton(fakeCtx('shotgun', []), 'd0')).toBe(2);
    expect(applyMouseButton(fakeCtx('shotgun', []), 'd2')).toBe(1);
  });

  it('a slot that takes the click gets it and no shot fires', () => {
    const calls: Calls = [];
    expect(applyMouseButton(fakeCtx('rod', calls, 'rod'), 'd0')).toBe(0);
    expect(calls).toContain('rod:down0');
  });

  it('releases reach the flail, rod and axe; the dynamite throw needs a locked release', () => {
    const calls: Calls = [];
    const ctx = fakeCtx('dynamite', calls);
    applyMouseButton(ctx, 'x0');
    expect((ctx as unknown as { dynamite: { release: boolean } }).dynamite.release).toBe(false);
    applyMouseButton(ctx, 'u0');
    expect((ctx as unknown as { dynamite: { release: boolean } }).dynamite.release).toBe(true);
    expect(calls).toEqual(['flail:up0', 'rod:up0', 'axe:up0', 'flail:up0', 'rod:up0', 'axe:up0']);
  });

  it('no verbs mid-switch', () => {
    const calls: Calls = [];
    const ctx = fakeCtx('shotgun', calls);
    (ctx.weapon.slotState as { phase: string }).phase = 'lowering';
    expect(applyMouseButton(ctx, 'd0')).toBe(0);
    expect(calls).toEqual([]);
  });

  it('the recorder and player carry mouse events through a round trip', () => {
    const rec = createDemoRecorder({ seed: 1, query: '', room: 1, dt: 1 / 60 });
    const frame = { keys: [], dx: 0, dy: 0, fire: 0 as const, reload: false, look: [0, 0] as [number, number], mouse: ['d0', 'u0'] };
    rec.push(frame);
    frame.mouse.push('d2'); // mutating after push must not rewrite history
    const back = createDemoPlayer(JSON.parse(JSON.stringify(rec.stop()))).next()!;
    expect(back.mouse).toEqual(['d0', 'u0']);
  });

  it('the canvas listeners only queue; they no longer drive any weapon', () => {
    const player = read('game-player-setup.ts');
    const down = player.slice(player.indexOf("ctx.boot.canvas.addEventListener('mousedown'"));
    const body = down.slice(0, down.indexOf('});'));
    expect(body).toContain('ctx.weapon.pendingMouse.push(');
    expect(body).not.toMatch(/onMouseDown|pendingFire|dynamite/);
    expect(player).not.toMatch(/addEventListener\('mouseup', \(e\) => ctx\.weapon\.\w+\?\.onMouseUp/);
    expect(read('game-demo-record.ts')).toContain('mouse: ctx.weapon.pendingMouse');
  });
});

describe('cause 4: the recorder stores the dt tick() was given, not the scaled one', () => {
  // The real flail time channel: a hit-stop, then the slow tail.
  const fresh = () => ({ stopLeft: 0.09, slowOn: true, slowT: 0, slowSec: 0.5, slowScale: 0.4 });
  const run = (dts: number[]) => {
    const s = fresh() as Parameters<typeof timeScale>[0];
    return dts.map((d) => d * timeScale(s, d));
  };
  const live = Array.from({ length: 40 }, (_, i) => 1 / 60 + (i % 3) * 0.002);

  it('replaying the GIVEN dts reproduces every scaled step; replaying scaled ones does not', () => {
    const scaled = run(live);
    expect(run(live)).toEqual(scaled);
    expect(run(scaled)).not.toEqual(scaled);
  });

  it('game-tick captures tickDt before the flail scale and records it', () => {
    const tick = read('game-tick.ts');
    const capture = tick.indexOf('const tickDt = dt;');
    const scale = tick.indexOf('dt *= ctx.weapon.flail?.timeScale(dt) ?? 1;');
    expect(capture).toBeGreaterThan(-1);
    expect(capture).toBeLessThan(scale);
    expect(tick).toContain('ctx.demo.recorder.push({ ...inputFrame, dt: tickDt })');
  });
});

describe('the measure: sim state hash', () => {
  const snap = (): SimStateSnap => ({
    simFrame: 3, simMs: 50,
    player: { pos: [1, 0, 2], vel: [0, 0, 0], yaw: 0.5, pitch: 0, grounded: true },
    health: 100, weapon: 'shotgun:2:0',
    actors: [{ id: 1, pos: [3, 0, 4], yaw: 1, state: 'idle', wounds: 0, woundKey: [], flags: 'none|0|0' }],
    counts: { droplets: 0, splats: 0 },
  });

  it('is stable and moves on a last-bit float change, naming the part', () => {
    const a = hashSimState(snap());
    expect(hashSimState(snap())).toEqual(a);
    const s = snap();
    (s.actors[0]!.pos as number[])[0] = 3 + Number.EPSILON * 2;
    const b = hashSimState(s);
    expect(b.hash).not.toBe(a.hash);
    expect(diffSimState(a, b)).toEqual(['actor1']);
  });

  it('count keys hash in sorted order, so object key order cannot move it', () => {
    const s = snap();
    s.counts = { splats: 0, droplets: 0 };
    expect(hashSimState(s).hash).toBe(hashSimState(snap()).hash);
  });

  it('firstDivergence finds the first differing frame, -1 for none, null with no trace', () => {
    expect(firstDivergence(['a', 'b', 'c'], ['a', 'b', 'c'])).toBe(-1);
    expect(firstDivergence(['a', 'b', 'c'], ['a', 'x', 'c'])).toBe(1);
    expect(firstDivergence(undefined, ['a'])).toBeNull();
  });
});

describe('cause 5: worker results are consumed on the frames the recording consumed them on', () => {
  it('live: anything ready may be consumed, and the consumption is recorded on the frame', () => {
    const rec = createDemoRecorder({ seed: 1, query: '', room: 1, dt: 1 / 60 });
    const s = { replayEvents: null, replayEventMisses: 0 };
    rec.push({ keys: [], dx: 0, dy: 0, fire: 0, reload: false, look: [0, 0] });
    const gate = asyncGate(s, (ev) => rec.annotate(ev));
    expect(gate.may('chunk')).toBe(true);
    gate.note('chunk');
    expect(rec.stop().frames[0]!.events).toEqual(['chunk']);
  });

  it('replay: only on a recorded frame, once per recorded consumption', () => {
    const s: { replayEvents: string[] | null; replayEventMisses: number } = { replayEvents: null, replayEventMisses: 0 };
    beginReplayEvents(s, []);
    expect(asyncGate(s, null).may('chunk')).toBe(false); // a fast worker must WAIT for the recorded frame
    beginReplayEvents(s, ['chunk']);
    const g = asyncGate(s, null);
    expect(g.may('corpse')).toBe(false);
    expect(g.may('chunk')).toBe(true);
    g.note('chunk');
    expect(g.may('chunk')).toBe(false);
  });

  it('a recorded consumption that found nothing is counted, never hidden', () => {
    const s: { replayEvents: string[] | null; replayEventMisses: number } = { replayEvents: null, replayEventMisses: 0 };
    beginReplayEvents(s, ['chunk', 'corpse']);
    beginReplayEvents(s, null);
    expect(s.replayEventMisses).toBe(2);
    expect(s.replayEvents).toBeNull();
  });

  it('both bake sites go through the gate, and a from-boot replay tick loads its frame events', () => {
    expect(read('game-chunk-bake.ts')).toMatch(/if \(!gate\.may\('chunk'\)\) return;\s+const done = ctx\.bake\.jobs\.takeCompleted\(\);/);
    expect(read('soldier-corpse-bake.ts')).toContain("(gate?.may('corpse') ?? true) ? jobs.takeCompleted() : null");
    const tick = read('game-tick.ts');
    expect(tick).toContain('if (ctx.demo.replayFromBoot) beginReplayEvents(ctx.demo, inputFrame.events ?? []);');
    for (const stage of ['actors/step.ts', 'game-pellet-hits.ts']) {
      expect(read(stage).match(/soldierCorpses\?\.update\(ctx\.world\.actors,\w+,demoAsyncGate\(ctx\)\)/g)?.length).toBe(1);
    }
  });
});

describe('?demofile= playback links', () => {
  it('a demofile alone means replay, and names the file', () => {
    expect(demoBootMode('?demofile=latest')).toBe('replay');
    expect(demoFileParam('?demofile=latest')).toBe('latest');
    expect(demoFileParam('?level=x')).toBeNull();
    expect(demoFilePath('2026-11-30T18-00-00-000Z-room1')).toBe('/docs/dev-notes/demos/2026-11-30T18-00-00-000Z-room1.dem.json');
    expect(demoFilePath('/elsewhere/run.dem.json')).toBe('/elsewhere/run.dem.json');
  });

  it('the world flags ignore the demo switches and their order', () => {
    expect(sameWorldFlags('level=doom-e1m1&seed=7&demo=record', '?demofile=a&seed=7&demo=replay&level=doom-e1m1&enemySkins=original')).toBe(true);
    expect(sameWorldFlags('level=doom-e1m1&seed=7&demo=record', '?demofile=a')).toBe(false);
    expect(sameWorldFlags('level=doom-e1m1&seed=7', '?level=doom-e1m1&seed=8')).toBe(false);
  });

  it('the playback link boots the recorded world in replay mode with the file', () => {
    const q = new URLSearchParams(playbackQueryFor('level=doom-e1m1&seed=7&demo=record', 'run1'));
    expect(Object.fromEntries(q)).toEqual({ level: 'doom-e1m1', seed: '7', enemySkins: 'original', demo: 'replay', demofile: 'run1' });
    expect(sameWorldFlags('level=doom-e1m1&seed=7&demo=record', `?${q}`)).toBe(true);
  });
});

describe('playback does not freeze or fast-forward (owner, 2026-11-30)', () => {
  it('a from-boot replay waits only for the workers the recorded frame consumed', () => {
    expect(bakesToAwait(undefined)).toEqual([]);
    expect(bakesToAwait([])).toEqual([]);
    expect(bakesToAwait(['corpse'])).toEqual(['corpse']);
    expect(bakesToAwait(['chunk', 'corpse'])).toEqual(['chunk', 'corpse']);
    expect(read('game-demo-replay.ts')).toContain('if (fromBoot) await awaitRecordedBakes(ctx, frame.events);');
  });

  it('on time: wait out the remainder; slightly late: no wait, no shift', () => {
    expect(paceStep(0, 100, 1, 90)).toEqual({ wait: 10, origin: 0 });
    expect(paceStep(0, 100, 1, 150)).toEqual({ wait: -50, origin: 0 });
  });

  it('after a hitch the lost time is dropped, so the next frames keep recorded speed', () => {
    // 20 s behind: no sprint — the origin moves so this frame is due now.
    const p = paceStep(0, 1000, 1, 21_000);
    expect(p).toEqual({ wait: 0, origin: 20_000 });
    // The following frame (33 ms of sim later) is then due 33 ms later, not at once.
    expect(paceStep(p.origin, 1033, 1, 21_000).wait).toBeCloseTo(33);
  });
});
