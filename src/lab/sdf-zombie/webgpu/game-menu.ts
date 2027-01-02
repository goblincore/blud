// src/lab/sdf-zombie/webgpu/game-menu.ts
//
// The Esc menu's decisions, as pure functions: where New game starts, which levels the
// dev picker offers, the URL that starts one, and when the menu shows. Starting a level is a page reload with
// ?level= (the engine cannot swap levels live yet). Pure: no DOM, no three.js; the
// overlay itself is game-menu-dom.ts.

export interface LevelChoice { id: string; label: string }

/** New game starts here (new game flow spec 2026-09-24): the hub, unlit. */
export const NEW_GAME_LEVEL = 'the-void';

/** The dev level picker's first page. `ring` is the testbed (no ?level param); every other id is
 *  public/assets/levels/<id>.level.json. */
export const LEVEL_CHOICES: readonly LevelChoice[] = [
  { id: 'ring', label: 'Ring (testbed)' },
  { id: 'the-void', label: 'The Void' },
  { id: 'night-train', label: 'Night Train (WIP)' },
  { id: 'the-wake', label: 'The Wake (WIP)' },
  { id: 'flat', label: 'The Flat (goblin apartment)' },
];

/** A submenu of the level picker: `label` opens it, `note` says what is in it. */
export interface LevelGroup { id: string; label: string; note: string; levels: readonly LevelChoice[] }

/** The converted maps, one submenu per source. They are generated from a local WAD and gitignored, so they load only
 *  where the files exist. The sequence is in play order (scripts/levels/doom_sequence.sh): each exit leads to the next. */
export const LEVEL_GROUPS: readonly LevelGroup[] = [
  {
    id: 'doom-seq', label: 'Doom sequence', note: 'local conversions · each exit leads to the next map',
    levels: [
      { id: 'doom-seq-e1m2', label: '1 · Nuclear Plant' },
      { id: 'doom-seq-e1m3', label: '2 · Toxin Refinery' },
      { id: 'doom-seq-e1m7', label: '3 · Computer Station' },
      { id: 'doom-seq-e1m6', label: '4 · Central Processing' },
      { id: 'doom-seq-map07', label: '5 · Dead Simple' },
      { id: 'doom-seq-e2m1', label: '6 · Deimos Anomaly' },
      { id: 'doom-seq-e2m2', label: '7 · Containment Area' },
      { id: 'doom-seq-e2m6', label: '8 · Halls of the Damned' },
      { id: 'doom-seq-hellgate', label: '9 · Hell Gate' },
      { id: 'doom-seq-e3m1', label: '10 · Hell Keep' },
      { id: 'doom-seq-e4m1', label: '11 · Hell Beneath' },
      { id: 'doom-seq-e3m3', label: '12 · Pandemonium' },
    ],
  },
  {
    id: 'tight', label: 'Small and tight', note: 'dense, lit and painted',
    levels: [{ id: 'the-confinement', label: 'The Confinement' }, { id: 'toxic-gestation', label: 'Toxic Gestation' }, { id: 'lying-in-ward', label: 'The Lying-In Ward' }, { id: 'gullet-test', label: 'The Gullet (test tunnel)' }],
  },
  {
    id: 'c7', label: 'Corridor 7 mazes', note: 'local conversions · painted look · the first three run in order',
    levels: [
      { id: 'c7-base', label: '1 · Base' },
      { id: 'c7-junctions', label: '2 · Junctions' },
      { id: 'c7-hive', label: '3 · Hive' },
      { id: 'c7-floor1', label: 'Whole floor, for size' },
    ],
  },
  {
    id: 'doom-other', label: 'Other Doom maps', note: 'local conversions',
    levels: [
      { id: 'doom-e1m1', label: 'Doom E1M1' },
      { id: 'doom-map28', label: 'Doom MAP28' },
      { id: 'freedoom1-e1m1', label: 'Freedoom E1M1' },
      { id: 'freedoom1-e1m2', label: 'Freedoom E1M2' },
      { id: 'freedoom1-e1m3', label: 'Freedoom E1M3' },
    ],
  },
];

/** `href` with the level switched to `id`: ?state is dropped (it names a state of the old
 *  level). Choosing a lineup also exits single-character and studio previews. */
export function levelUrl(href: string, id: string, sd?: boolean): string {
  const url = new URL(href);
  url.searchParams.delete('state');
  if (sd !== undefined) {
    const q = url.searchParams;
    if (q.has('gunnerFace') || q.has('dream')) q.delete('frozen');
    for (const key of Array.from(q.keys())) if (key.startsWith('dream')) q.delete(key);
    q.delete('gunnerFace');
    if (q.get('spawn') === 'chaingunner') q.delete('spawn');
    if (sd) q.delete('enemySkins');
    else q.set('enemySkins', 'original');
  }
  if (id === 'ring') url.searchParams.delete('level');
  else url.searchParams.set('level', id);
  return url.toString();
}

/** The menu shows whenever the pointer is free after the player has locked it once
 *  (before the first lock the loader and the click-to-lock hint cover it). */
export function shouldShowMenu(s: { locked: boolean; everLocked: boolean }): boolean {
  return s.everLocked && !s.locked;
}
