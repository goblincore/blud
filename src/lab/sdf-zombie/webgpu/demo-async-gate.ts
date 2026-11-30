// src/lab/sdf-zombie/webgpu/demo-async-gate.ts
//
// WORKER RESULTS AS RECORDED EVENTS (demo replay, 2026-11-30).
//
// The gib-chunk bake and the soldier-corpse bake run on workers. Live play
// consumes a reply on whichever tick it happens to be in hand — a function of
// worker speed, i.e. of wall time — and that consumption is a sim change (the
// chunk leaves `liveChunks`, the next bake can only be submitted after it). The
// replay drivers await every outstanding reply before each step, so they always
// consumed at the EARLIEST legal frame; live consumed a frame or more later
// whenever the worker was slow. Measured: a 40 s dynamite run on doom-e1m1
// replayed identically twice, but left its own recording at frame 1012, the
// frame the live gib bake landed one tick after the replay's.
//
// The fix is the classic one for a nondeterministic source: record its
// outcome. Live (and while recording), a tick consumes whatever is ready and
// the recorder notes the channel on that frame (DemoFrame.events). A from-boot
// replay consumes ONLY on the frames the recording noted — the reply is always
// in hand by then because the replay awaits bakes before each step. A noted
// consumption that finds nothing ready is counted as a miss, never hidden.
//
// Pure state machine; the GameContext wiring is in game-tick.ts and the two
// bake call sites.

export type AsyncChannel = 'chunk' | 'corpse';

export interface AsyncGateState {
  /** The current replay frame's not-yet-consumed events, or null when this
   *  tick is not a from-boot replay (consume whatever is ready). */
  replayEvents: string[] | null;
  /** Recorded consumptions the replay could not perform (nothing was ready). */
  replayEventMisses: number;
}

export interface AsyncGate {
  /** May this tick consume a completed result on `ch`? */
  may(ch: AsyncChannel): boolean;
  /** A result on `ch` WAS consumed this tick. */
  note(ch: AsyncChannel): void;
}

/** The gate for one tick. `annotate` adds an event to the frame being
 *  recorded (null when not recording). */
export function asyncGate(s: AsyncGateState, annotate: ((ev: string) => void) | null): AsyncGate {
  return {
    may: (ch) => s.replayEvents === null || s.replayEvents.includes(ch),
    note: (ch) => {
      if (s.replayEvents) {
        const i = s.replayEvents.indexOf(ch);
        if (i >= 0) s.replayEvents.splice(i, 1);
      } else {
        annotate?.(ch);
      }
    },
  };
}

/** Start a replay tick on `events` (the frame's recorded events), counting any
 *  the previous tick left unconsumed as misses. Pass null to stop gating. */
export function beginReplayEvents(s: AsyncGateState, events: readonly string[] | null): void {
  if (s.replayEvents) s.replayEventMisses += s.replayEvents.length;
  s.replayEvents = events ? [...events] : null;
}
