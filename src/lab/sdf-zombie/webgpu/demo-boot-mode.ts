// src/lab/sdf-zombie/webgpu/demo-boot-mode.ts
//
// `?demo=record` / `?demo=replay` (demo replay, 2026-11-30). Pure parsing and
// the rules that make a replay start from the state its recording started in.
//
// WHY FROM BOOT. A recording started mid-session (F7, or demoRecord('start')
// on a page that has been running) begins from a world the page reached by
// ticking at WALL-CLOCK frame times since load: every wandering enemy's
// position is a function of how many frames the browser happened to draw
// before the key was pressed. No replay can rebuild that, and none did — the
// first replayed frame already differed in the sim clock and in every actor
// (measured: 23/23 actors, frame 0). A fresh page load IS a reproducible world
// state: it is a function of the URL (level, seed, flags) alone. So:
//
//   ?demo=record  arms the recorder before the FIRST tick the page ever runs;
//                 the recording's frame 0 is the boot state.
//   ?demo=replay  boots the same page with the sim loop held: no tick runs
//                 until __sdfGame.demoReplay() drives frame 0 itself.
//
// Both reset the same things at their frame 0 (sim clock, RNG streams), so a
// recorded draw index means the same thing on either side.

export type DemoBootMode = 'off' | 'record' | 'replay';

/** `?demo=` -> mode. Anything else (absent, typo) is 'off': a switch that
 *  defaults off and cannot be half-on. */
export function demoBootMode(search: string): DemoBootMode {
  const q = new URLSearchParams(search);
  const v = q.get('demo');
  if (v === 'record' || v === 'replay') return v;
  // `?demofile=` alone means "play this file": it implies replay.
  return q.get('demofile') ? 'replay' : 'off';
}

/** `?demofile=<name>|latest`: the saved recording a replay page plays by
 *  itself once it is ready. A bare name is looked up in
 *  docs/dev-notes/demos/ (the F7 save folder); null when absent. */
export function demoFileParam(search: string): string | null {
  const v = new URLSearchParams(search).get('demofile');
  return v ? v : null;
}

/** Where `demofile` lives on the dev server ('latest' is resolved by the
 *  caller from /__lab/list-demos). */
export function demoFilePath(name: string): string {
  if (name.includes('/')) return name;
  return `/docs/dev-notes/demos/${name.endsWith('.json') ? name : `${name}.dem.json`}`;
}

/** The query to store in a new recording. Name the skins even when the page left them to the default: they change
 *  the soldier's body, so a replay must not follow a later change of default. */
export function recordedQueryFor(search: string): string {
  return withSkins(search, 'sd');
}

/** A recording that names no skins predates SD as the default (2026-12-30) and ran with the original ones. */
function withSkins(query: string, missing: 'sd' | 'original'): string {
  const q = new URLSearchParams(query);
  if (!q.has('enemySkins')) q.set('enemySkins', missing);
  return q.toString();
}

/** The boot flags that decide the world: the query minus the demo switches. */
function worldFlags(query: string): string {
  const q = new URLSearchParams(query);
  q.delete('demo');
  q.delete('demofile');
  return [...q.entries()].map(([k, v]) => `${k}=${v}`).sort().join('&');
}

/** Did this page boot with the same world flags (level, seed, ...) the
 *  recording was made with? If not, it must reload with them before playing. */
export function sameWorldFlags(recordedQuery: string, pageSearch: string): boolean {
  return worldFlags(withSkins(recordedQuery, 'original')) === worldFlags(withSkins(pageSearch, 'sd'));
}

/** The one-click playback link for a saved recording: its world flags, replay
 *  mode, and the file to play. */
export function playbackQueryFor(recordedQuery: string, demofile: string): string {
  const q = new URLSearchParams(replayQueryFor(recordedQuery));
  q.set('demofile', demofile);
  return q.toString();
}

/** The query a replay page must boot with for a recording: the recorded boot
 *  query with `demo=record` swapped for `demo=replay` (and `demo=replay` added
 *  if the recording predates the flag). Everything else — level, seed, flags —
 *  is kept verbatim, because it is what decides the boot state. An older recording also gets its skins named. */
export function replayQueryFor(recordedQuery: string): string {
  const q = new URLSearchParams(withSkins(recordedQuery, 'original'));
  q.set('demo', 'replay');
  return q.toString();
}

/** Does this tick derive free aim from the weapon slot (syncAimStyle)? Live
 *  play always does. A LEGACY replay does not: it pins the one free-aim value
 *  its file recorded at start. A FROM-BOOT replay must, exactly as live play
 *  did — the recorded start value is the boot default, which the first live
 *  tick replaces with the shotgun's mouselook; pinning it made every recorded
 *  turn move the reticle instead of the camera (measured: replay yaw frozen at
 *  frame 81 while the recording turned). */
export function syncsAimStyle(replayActive: boolean, replayFromBoot: boolean): boolean {
  return !replayActive || replayFromBoot;
}

/** The free-aim value a replay pins before frame 0, or null to leave the page
 *  as booted (a from-boot page already IS the recording's frame 0). */
export function replayFreeAimPin(meta: Record<string, unknown> | undefined): boolean | null {
  if (!meta || meta.fromBoot === true) return null;
  return typeof meta.freeAim === 'boolean' ? meta.freeAim : null;
}

/** Why a page cannot replay `meta` from boot, or null when it can. A from-boot
 *  recording replays only on a page that has not ticked since load (its sim
 *  frame still equals the recording's start frame); anything else would start
 *  from a different world and silently diverge. */
export function fromBootReplayProblem(meta: Record<string, unknown> | undefined, pageSimFrame: number,
  pageMode: DemoBootMode): string | null {
  if (!meta || meta.fromBoot !== true) return null;
  if (pageMode !== 'replay') {
    return 'this recording starts at page boot: replay it on a fresh page loaded with ?demo=replay '
      + '(replayQueryFor(file.query))';
  }
  const start = typeof meta.startSimFrame === 'number' ? meta.startSimFrame : 0;
  if (pageSimFrame !== start) {
    return `the page has already ticked (sim frame ${pageSimFrame}, recording starts at ${start}): `
      + 'reload it with ?demo=replay before every replay';
  }
  return null;
}
