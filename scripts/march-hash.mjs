// scripts/march-hash.mjs — the before/after pixel gate for march shader
// refactors. Boots the game frozen, stages the standard close-up (room 1,
// Standard lens), and prints a deterministic hash of the 400x300 march
// target — plus a repeat-state determinism proof and a wounded variant.
//
// USAGE: run this script at commit A, save its JSON line; run it again at
// commit B (e.g. with a single shader file swapped in via `git show
// <sha>:<path> > <path>`, then restored); diff the two JSON lines. Any hash
// mismatch means the refactor changed march-target output — investigate,
// do not loosen this gate to make it pass.
//
// EXACT, not truncated: __sdfGameDebug.hashMarchTarget() (game-main.ts)
// folds each float into its FNV hash via `r | 0`, which truncates to the
// integer part — a sub-1.0 change in a pixel's float value is invisible to
// it. Measured directly: stamping wounds changed the march target's rSum
// (1784.941 -> 1784.711) but hashMarchTarget()'s hash did not move. So this
// script instead pulls the exact float readback via
// __sdfGameDebug.readMarchTarget() ({ w, h, rgba32f: base64 of the raw
// Float32Array bytes, row-depadded}) and hashes the raw bytes with sha1 in
// Node — every bit of every float participates, nothing is truncated.
//
// Output: ONE JSON line to stdout —
//   { "room1": "<hash>", "room1-repeat": "<hash>", "room1-wounded": "<hash>" }
// With MARCH_HASH_ROOM=2 the keys become room2-* and the wounded key is
// omitted (the hardcoded wound rays are the room-1 staged pose). With
// MARCH_HASH_MASK=1 the line also carries roomN-masked, roomN-masked-repeat,
// roomN-masked-fraction and roomN-tiles.
// room1-repeat must equal room1 (same staged state, hashed again after a
// couple of extra steps) — that is the determinism proof this script
// exists to provide before trusting a cross-commit comparison at all.
// room1-wounded must NOT equal room1 — the stamped wound must be visible to
// the gate, or the gate isn't testing anything. Either check failing FAILs
// loudly rather than reporting a possibly-spurious diff.
//
// FIELDS OFF, DELIBERATELY (2026-09-13). This gate used to be bimodal
// across boots — room1 came out as either 83b72b03... or ee147144...
// (both superseded, see below). The split was traced to
// fieldParity(frameIndex, fieldCount) (field-render.ts:51, called from
// sdf-layer.ts ~1720): sdf-layer.ts keeps its OWN private frame counter
// (`let frameIndex = 0`, sdf-layer.ts ~1045, incremented only inside
// sdfLayer.render(), sdf-layer.ts ~2188) with no getter, setter, or reset
// hook — it is entirely disjoint from game-main.ts's `frameCount`
// (exposed as __sdfGame.frames). Measured directly: stopping the RAF loop
// atomically the instant __sdfGame.backend becomes readable (so
// __sdfGame.frames reads 0, confirmed every run) did NOT collapse the
// bimodality — proving it is not the wall-clock/RAF drift it first looked
// like, but this private, boot-time-fixed counter that no external script
// can read or normalize. Forcing __sdfGame.setFieldStyle('off') — which
// makes sdf-layer.ts's `parity` unconditionally 0 regardless of
// frameIndex — collapsed the hash to a single value across every boot
// tested. That is the pin below.
// This is not a loosened gate: the march-shader work this script exists
// for (run 5 refine, normal stencil, trace split) is consumed in the
// fields-OFF regime — the upscale stage and the refine pass both force
// fields off in production — so hashing fields-off is hashing the regime
// that regime actually runs in. The interlaced/fields-on path keeps its
// own source-text pins in sdf-layer.test.ts; it is not this gate's job.
// The previously documented hashes (83b72b03.../ee147144...) were taken
// with fields on and are SUPERSEDED — do not compare them against output
// from this version.
//
// Env: LAB_VITE_PORT / LAB_CDP_PORT (default 5323 / 9323). Run inside
// lab-servers (see scripts/lab-servers.sh). MARCH_HASH_FLAGS=<query> appends a
// page flag in every mode and keeps that mode's pin (see EXTRA_QUERY below):
//   MARCH_HASH_FLAGS=leanwalk MARCH_HASH_BOXES=1 node scripts/march-hash.mjs
//
// SETTLING, DELIBERATELY (2026-09-20). This gate was bistable ACROSS BOOTS on
// unchanged code (8f2b74e7... / ce7045ac... / 9871c2c2... / b6422b41...),
// always within-boot deterministic, canonical on an idle machine and bogus
// under CPU load. The MARCH_HASH_DUMP instrument named the input: NOT a
// uniform, NOT temporal state — the COVERAGE-SEARCH STAGED A DIFFERENT LADDER
// RUNG. Every occupancy() read (sdf-closeup-stage.mjs) dispatches a frame and
// reads the march target back; under load three's asynchronous render
// submission can defer that frame past the readback, which then returns the
// last LANDED content — at boot, an all-zero target. cov reads 0, the first
// rung (d=1.6) wins by default, and the gate hashes a different pose. Fix, in
// the spirit of the fields-off pin: WAIT FOR THE REAL CONDITION instead of
// racing it. The ladder census (sdf-closeup-stage.mjs) now reads until two
// consecutive occupancy reads agree and are live; this script additionally
// settles the march target (hash stable across a 250 ms gap, nonZero > 0)
// before the first capture and, requiring the hash to DIFFER from room1,
// before the wounded capture, and capture() retries an all-zero readback
// (2 internal steps per attempt, so the read-parity contract below is
// preserved). This is the regime the march work is consumed in: a gate must
// hash the frame it actually staged, never whichever frame happened to land
// first. No pin was moved and no comparison loosened — the canonical below is
// the same value the idle machine always produced.
//
// LIGHT CLOCK PINNED TO 0, DELIBERATELY (2026-09-27). The gate went
// non-deterministic ACROSS BOOTS again on unchanged code (first seen at
// 8ba660aa, reproduced at 6b899f5d):
// room1 differed every boot, always within-boot deterministic. MARCH_HASH_DUMP
// named the inputs — the body key and fill uniforms (spotCfg2.zw, lightCfg.y,
// probeCfg.y) — and the clock behind them: the dynamic-light runtime
// (game-dynamic-light.ts, bb1355b4 and follow-ups) keeps its OWN light
// clock, `rt.time`, advanced by every sim step. Lamp moods (lampLevel), the
// room light that applyRoomFill scales the fill by, the lamp presentingLamp
// keys a body with (applyWindowKey), the tube swing and the storm schedule all
// read it. setLightClockFrozen(true) stops it but leaves it wherever it got to,
// and it got there during boot and the background-compile wait — a
// wall-clock-length stretch. Measured, three boots with the freeze alone: the
// clock stopped at 6.90 / 1.44 / 1.24 s, room 1's lamp level at 0.974 / 1 / 1,
// three different room1 hashes. The new __sdfGame.setLightTime(t) seam sets
// the clock; this script freezes it and sets it to 0, so the lamps, fill and
// key are a function of the level alone. Measured after: three boots, one
// hash, and the dumps agree on every uniform (only object uuids, frame
// counters and boot timings differ). The lamps stay ON — t = 0 is an ordinary
// lit moment, not a blackout — so the march is still hashed under the lighting
// it ships with, not a stripped-down rig.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { connectGame, applyShipDefaults, bootCloseupPage, stageCloseUp, sleep } from './lib/sdf-closeup-stage.mjs';

const VITE = Number(process.env.LAB_VITE_PORT ?? 5323);
const CDP = Number(process.env.LAB_CDP_PORT ?? 9323);
// CANONICAL VALUES (RE-PINNED 2026-09-29 on claude/night-train-9-27-handoff-d270c3,
// light clock pinned — see LIGHT CLOCK). The shipped default has been the QUAD
// dispatch since 2026-10-08 (game-main.ts); before that it was boxes, and the
// two hashes below simply swapped which one the no-flag boot produces:
//   shipped default (crowd, quad, tiles on)         = 0c71e71267bad979dec5b906c461851ff5043068
//   crowd boxes (?crowddispatch=boxes, tiles on)    = d7392d5234c98ddc1babb3b29860abc3a02ced84
//   per-body (?crowd=0, tiles off)                  = 470ff0b375adfdb48992adecf04e8915e814b3f7
// Each reproduced on TWO boots (ports 5288/9288, headless) at cc23eb99.
//
// 2026-10-04 RE-VERIFIED, NO MOVE — after the origin/main merge (f48e0084) and cut wounds Task 6 (ee51bc6c: the cut
// mask's back-facing gate reads nSmooth) and Task 7 (the rod; no WGSL), at fb35b370. Default d7392d52… / wounded
// 76bd51aa… on 2/2 boots; crowd quad 0c71e712… / bf6836cd…; per-body 470ff0b3… / f618070e… (ports 5241/9241, Chrome
// 154.0.8037.93). Main's merged changes moved no pin.
//
// 2026-10-03 RE-VERIFIED, NO MOVE — cut wound fix round 2 (f2be31cc: normal-gated cut mask, raw-plane lid, mask
// null-axis guard, lip-scale clamp). Default d7392d52… / wounded 76bd51aa… on 2/2 boots; crowd quad 0c71e712… /
// bf6836cd…; per-body 470ff0b3… / f618070e… (ports 5241/9241). Only flag-32 rows take the changed code.
//
// 2026-10-03 RE-VERIFIED, NO MOVE — cut wound fix round (73289ded: the cut lip's gates, the cut mask's far-side fade,
// the lid, cut threat masks). Default d7392d52… / wounded 76bd51aa… on 2/2 boots; crowd quad 0c71e712… / wounded
// bf6836cd… and per-body 470ff0b3… / wounded f618070e… on 1/1 each (ports 5241/9241, LAB_TMP=.lab-tmp). Expected: only
// flag-32 rows take the changed code, and no staged scene has one.
//
// 2026-10-03 RE-VERIFIED, NO MOVE — cut wound branch (flag 32; cut wounds M1 Task 5: applyWounds' slot carve
// and lips, woundMask's cut footprint, ngWounds' tap fallback). The shader text changed (march golden -u) but the
// branch runs only for flag-32 wounds and no staged scene has one. At 1b6ccf5e + Task 5: default d7392d52… /
// wounded 76bd51aa… on 2/2 boots; crowd quad 0c71e712… / wounded bf6836cd… and per-body 470ff0b3… / wounded
// f618070e… on 1/1 each, the wounded pair identical to the base 1b6ccf5e's (ports 5241/9241, LAB_TMP=.lab-tmp).
//
// 2026-10-03 RE-VERIFIED, NO MOVE — wound loop bound 16 -> 32 (cut wounds M1 Task 2: every
// WGSL wound loop bound and gWoundList's size now come from MAX_WOUNDS = 32). The shader text
// changed (march golden -u) but no pin moved: default d7392d52… on 2/2 boots, crowd quad
// 0c71e712… and per-body 470ff0b3… on 1/1 each (ports 5241/9241, LAB_TMP=.lab-tmp). The
// wounded variants held too (default 76bd51aa…, same as the base a66c1c4a). Expected: the
// staged scenes carry far fewer than 16 wounds and every loop breaks on the live count.
//
// 2026-09-29 RE-PIN — THE BROWSER, NOT THE CODE. Google Chrome auto-updated 153.0.8010.54 ->
// 154.0.8037.58 (2026-09-28 19:41), after the last passing run. Every probe now gives the new
// default, including commits that passed before: 248b2cee, 77ab162e (docs only since the pass),
// 51207311 (main's wounds fix). The zombie's feet (cc23eb99) do not move it (the close-up is a
// soldier). A Chrome update moves every pin at once; confirm the version before bisecting.
//
// 2026-09-28 pins (Chrome 153): default 2daf514e… / quad 55ed3dfc… / per-body ee9ae359…
//
// 2026-09-28 RE-PIN. The 2026-09-27 pins below were already stale on main
// (70f6dd37 gave 1737993e…). DEFAULT bisected, one boot per probe, four moves,
// every one a deliberate, owner-directed look change to the body shading:
//   c6c76b9f  e2ce8904…   <- 2026-09-27 pin reproduced
//   83dcd38c  2e64d920…   <- MOVED: flashlight beam shoulder (Reinhard tail)
//   11eebf83  2e64d920…
//   d88c7bb7  1737993e…   <- MOVED: flashlight judged at the chest, retuned
//   70f6dd37  1737993e…   (main tip, session base)
//   aef1f269  1737993e…   (Warbull merge: no move)
//   2742f5c8  88da3c9b…   <- MOVED: torch white clip, trim 0.43 -> 0.65
//   61929e26  88da3c9b…   (Warbull second draft: no move)
//   8aeb57a7  2daf514e…   <- MOVED: skin detail (032f3878; the room-1 close-up
//                            is a soldier, k 1 after 8aeb57a7)
//   e8aae521  2daf514e…   (ring orbs at 0.5: no move; 2 boots)
// The quad and per-body values were not bisected separately; they moved over
// the same range and are pinned from the tip.
//
// Superseded 2026-09-27 pins (claude/wake-level-pipeline-1afb01):
//   shipped default e2ce8904… / crowd quad 7386cd6b… / per-body 094176e6…
// Each reproduced on THREE consecutive boots (ports 5473/9473, headless,
// LAB_TMP=.lab-tmp) at e7155e40 + the setLightTime seam, and again (3/3 each,
// all three unchanged) at 181c4a8b after rebasing; room1-wounded for the
// default was 06eaee1b… on all runs.
//
// WAKE-LEVEL RE-PIN (2026-09-27). The main-line pins (fe94cbe8… / e911fd04… /
// 737713b7…, measured at 6b899f5d) moved on this branch. The DEFAULT value was
// bisected over 6b899f5d..e7155e40 with the pinned gate (seam injected per
// probe) and moved TWICE, both intended:
//   a8b6d599  fe94cbe8…   <- main-line pin reproduced
//   9b015e75  b5ff3d2e…   <- MOVED: "the march reads the shared list behind
//                            lightListCfg (off by default; march golden moved
//                            on purpose)". The list is off by default, so the
//                            move comes from the march WGSL change itself; its
//                            size was not measured (scripts/march-raw-diff.mjs
//                            would tell).
//   17b7ffe4  b5ff3d2e…
//   6540bd05  e2ce8904…   <- MOVED: "bodies and crowds lit by their own 4
//                            lights from the shared list" — the list goes ON
//                            by default: an owner-directed look change.
//   e7155e40  e2ce8904…   (tip)
// The quad and per-body values were not bisected separately; they moved over
// the same range and are pinned from the tip.
// BOILER ROOM BEACONS (2026-09-27, 94fc3935..the Task 5 commit): the level
// changed (two beacon lights in room 5, moved to y 2.95) and NO pin moved —
// all three held on 3/3 boots each (ports 5473/9473, LAB_TMP=.lab-tmp), the
// wounded variants too (06eaee1b… / 5773171f… / 0e1331a0…). Expected: the
// close-up is room 1 at light time 0; the beacons' spots are onlyRooms 5,
// their list records room-5 only, their omni 0 and list-only.
//
// 2026-09-27 RE-PIN — TWO FAULTS, SEPARATED:
//   1. STALE PIN. Bisected with the UNMODIFIED gate over 3691eb5b..23f6fcc6
//      (the range before the dynamic light, where the gate was still
//      deterministic: 23f6fcc6 gave 27595496… on 3/3 boots). Probes:
//        cae67e59  409be6c9…   <- 2026-09-21 pin reproduced
//        333540f7  409be6c9…
//        dc3e8917  27595496…   <- MOVED HERE
//        8fc40431  27595496…
//        23f6fcc6  27595496…
//      dc3e8917 "march: ship distance-based hit accept (near 6, fade 3 m; owner
//      A/B: invisible)" loosens the march's hit epsilon with distance — a
//      deliberate march-output change, owner-accepted. Intended, not a regression.
//   2. NON-DETERMINISM. bb1355b4 (dynamic light runtime) put the lamps, body key
//      and body fill on a sim-step light clock that the gate froze but never
//      reset (LIGHT CLOCK, header). From there no single value existed to pin;
//      the values above are with the clock at 0. Not bisected further: the
//      lighting commits between bb1355b4 and HEAD (lamp presenting key, tube
//      cones, cold fill; owner-directed look work) change what a lit body looks
//      like by design, and without the pin their hashes cannot be compared.
//
// 2026-09-21 pins, superseded: 409be6c9… / ed8c062f… / d8ba49e1…
//
// TWO MOVERS, both intended, each bisected:
//   1ba2db30 "fov: narrow the frame to 58/46" (main) moved the 2026-09-18 pins
//     on its own: 57444064… / 0feba642… / 718eb274… (every later main commit
//     up to 572fec14 held 57444064…; main was never re-pinned for it).
//   8277ec5d calcNormal one call site (cold-compile branch) moved them on its
//     own: 94c23457… / 85873b8d… / 66e50ade… (details below).
// The merge carries both. Each merged value was reproduced on two independent
// runs (ports 5398/9398 and 5399/9399).
//
// 2026-09-21 RE-PIN (owner-approved). The commit that moved all three is the
// calcNormal one-call-site change (cold Metal compile ~28 s -> ~17 s; see
// docs/dev-notes/2026-09-21-march-cold-compile/NOTES.md). Its parent held the
// 2026-09-18 pins (8f2b74e7… / c77f9008… / 2c5dac0d…) in all three modes. The
// move is fast-math noise inside the no-longer-inlined field: max RGB delta
// 6e-6, depth identical, zero hit flips (scripts/march-raw-diff.mjs). Each new
// value was reproduced on two independent runs (ports 5398/9398 and 5399/9399).
//
// 2026-09-18 pins, for the history below:
//   8f2b74e7… / c77f9008… / 2c5dac0d…
//
// WHY THESE MOVED, and how it was established. The previous pins (2026-09-15,
// 0b84c119… / a350361d… / a8ab4efa…) were set by 2b396068 and then went STALE:
// every run of this gate exited FAIL for a reason that had nothing to do with
// the change being tested, which is how a real regression gets waved through.
//
// The mover was found by bisecting all 163 commits from 2b396068 to HEAD with
// this script, two probes at a time:
//
//   2b396068 (the pin itself)                 0b84c119…   <- pin reproduced
//   index  82  f4588548 shutter blur task 2   0b84c119…
//   index  93  4ce1e826 docs: close out …     0b84c119…
//   index  98  75545d2b fix(rendering): …     0b84c119…
//   index  99  efdb5eb2 Merge reviewed …      0b84c119…
//   index 100  3662c1ca half-strength round blends for character builds
//                                             8f2b74e7…   <- MOVED HERE
//   index 103  1cd6b041                       8f2b74e7…
//   HEAD                                      8f2b74e7…
//
// ONE commit, 3662c1ca, moved all three canonicals and nothing since has moved
// them again. It changes character flesh blend geometry, so a staged character
// close-up MUST change — and it is owner-accepted work (see TASKS.md,
// "Character blends and zombie heading — owner accepted 2026-09-17"). The drift
// is therefore explained and intentional, not a regression.
//
// Each new value was reproduced on two independent runs (separate vite + Chrome
// on separate ports) before being pinned. A value that is not deterministic must
// NEVER be pinned: a flaky canonical is worse than a stale one.
//
// RE-PINNING DISCIPLINE. Do not update these to make a red run pass. Bisect to
// the commit that moved the value, confirm that commit intended to change what
// is rendered, reproduce the new value twice, and record the evidence here — as
// above. If you cannot name the commit, you have a regression, not a stale pin.
// Each stays reachable in one command:
//   node scripts/march-hash.mjs                       (default, pinned)
//   MARCH_HASH_CROWD=1 node scripts/march-hash.mjs    (quad, pinned)
//   MARCH_HASH_PERBODY=1 node scripts/march-hash.mjs  (per-body, pinned)
// The per-body value stays reachable in one command:
//   MARCH_HASH_PERBODY=1 node scripts/march-hash.mjs
// (equivalently MARCH_HASH_QUERY='crowd=0' MARCH_HASH_TILES=0 node scripts/march-hash.mjs).
const PERBODY_HASH = '470ff0b375adfdb48992adecf04e8915e814b3f7';
// MARCH_HASH_PERBODY — the per-body opt-out gate (task 8). Boots `?crowd=0`
// with the tile list off and asserts the canonical per-body sha1, so the old
// gate is still one self-checking command after the default flip.
const PERBODY = process.env.MARCH_HASH_PERBODY === '1';
// MARCH_HASH_CROWD — the QUAD-dispatch gate: boots `?crowd=1&crowddispatch=quad`,
// tiles on, and pins the quad canonical. The shipped default is the same
// dispatch, so DEFAULT_HASH (no override, no extra query) is the same value.
// MARCH_HASH_BOXES — the proxy-box dispatch, pinned to what was the default.
const CROWD = process.env.MARCH_HASH_CROWD === '1';
const BOXES = process.env.MARCH_HASH_BOXES === '1';
const CROWD_HASH = '0c71e71267bad979dec5b906c461851ff5043068';
const BOXES_HASH = 'd7392d5234c98ddc1babb3b29860abc3a02ced84';
const DEFAULT_HASH = CROWD_HASH;
// MARCH_HASH_QUERY — extra query string appended to the boot URL, so a page
// flag (e.g. `crowd=1`, `tiles-playtest`) can be hashed through this same gate.
// MARCH_HASH_PERBODY forces `crowd=0` and wins over it.
const MODE_QUERY = PERBODY ? '&crowd=0' : CROWD ? '&crowd=1&crowddispatch=quad' : BOXES ? '&crowddispatch=boxes' : (process.env.MARCH_HASH_QUERY ? `&${process.env.MARCH_HASH_QUERY}` : '');
// MARCH_HASH_FLAGS — a compile-time page flag appended in EVERY mode, after the
// mode's own query (MARCH_HASH_QUERY above loses to the three modes; this does
// not): `MARCH_HASH_FLAGS=leanwalk MARCH_HASH_BOXES=1` boots
// `...&crowddispatch=boxes&leanwalk`. For a flag whose claim is bit identity
// (?leanwalk, docs/superpowers/specs/2026-11-09-march-lean-walk-design.md): the
// pin of the mode it rides on is checked unchanged, so a flag that moves a
// single bit FAILs here exactly as a regression would. Empty or unset adds nothing.
const FLAGS_QUERY = process.env.MARCH_HASH_FLAGS ? `&${process.env.MARCH_HASH_FLAGS}` : '';
// The reference hashes were captured at 58° / 46°. Keep that projection across gameplay preset changes.
const EXTRA_QUERY = `${MODE_QUERY}${FLAGS_QUERY}&fov=standard`;
// MARCH_HASH_ROOM — which room's fill-screen close-up to stage. Room 1 is the
// canonical gate; room 2 is the crowd-parity diagnostic (more bodies per type).
const ROOM = Number(process.env.MARCH_HASH_ROOM ?? 1);
// MARCH_HASH_MASK=1 — also hash only the march-target texels that fall in
// tiles the CPU TileBinner marks SINGLE-SLOT (see __sdfGameDebug
// .readTileSlotMask). The masked hash is the crowd-parity instrument: where a
// tile holds one instance of a type, the per-slot loop is a single field eval.
const USE_MASK = process.env.MARCH_HASH_MASK === '1';
const fail = (msg) => { console.error(`FAIL: ${msg}`); process.exit(1); };
setTimeout(() => { console.error('FAIL: watchdog 14 min'); process.exit(3); }, 14 * 60_000).unref();

const { send, evaluate } = await connectGame({ vite: VITE, cdp: CDP, width: 1280, height: 800, onFail: fail });
await bootCloseupPage({
  send, evaluate, fail,
  url: `http://localhost:${VITE}/sdf-game.html?frozen=1&vhs=off&upscale=0&layers=${process.env.LIGHT_LAYERS ?? 'all'}${EXTRA_QUERY}`,
});
// WAIT FOR THE BACKGROUND COMPILES (2026-09-21). The gib and crowd programs
// compile AFTER the loader (defer-compile, 2026-09-19); until the crowd job is
// `ready` the game draws every member through the per-body FALLBACK. That
// fallback drew nothing until the cold-cache flesh fix (49751086), so the
// occupancy wait below used to cover this by accident; now it draws at once,
// and a gate that hashes early hashes the PER-BODY path — it returns exactly
// PERBODY_HASH (2c5dac0d…) and reads as "the canonical moved". Seen twice on
// 2026-09-21, both times with a second Chrome loading the machine. Neither
// ?crowd=0 (no crowd job is ever started) nor a `failed` crowd job may wait forever.
if (!PERBODY) {
  const BG_WAIT_S = Number(process.env.MARCH_HASH_BG_WAIT_S ?? 600);
  let bg = null;
  for (let i = 0; i < BG_WAIT_S * 2; i++) {
    bg = await evaluate('JSON.stringify(__sdfGame.warmBackground())').then(JSON.parse);
    // Only the CROWD job decides which path is hashed. The gib job runs first
    // and may time out cold (`failed`) — the crowd job still starts after it.
    if (bg.crowd === 'ready' || bg.crowd === 'failed') break;
    await sleep(500);
  }
  if (bg?.crowd !== 'ready') {
    fail(`background compiles not ready after ${BG_WAIT_S} s (${JSON.stringify(bg)}) — hashing now would hash the per-body fallback, not the crowd path. Cold shader cache or a loaded machine: rerun, or raise MARCH_HASH_BG_WAIT_S.`);
  }
}
// Belt-and-braces: the loop should already be stopped by the time any
// step()-driven capture happens (step() calls setLoopRunning(false)
// itself), but stopping it explicitly here costs nothing and removes one
// more source of uncontrolled frames between boot and staging.
await evaluate('__sdfGame.setLoopRunning(false)');
await applyShipDefaults(evaluate);
// MARCH_HASH_TILES — the per-BODY tile playtest (the controller is not
// `allowed` without the page flag), NOT the crowd's tile list: the crowd march
// always bins its own binding (task 8). MARCH_HASH_PERBODY pins this off so the
// per-body canonical stays the tiles-off cluster walk.
if (!PERBODY && process.env.MARCH_HASH_TILES === '1') await evaluate('__sdfGame.setTiles(true)');
// THE ACTUAL PIN (see header): force the field-interlace parity to a
// constant 0 by turning field mode off, rather than trying to read or
// normalize sdf-layer.ts's private frameIndex counter, which has no
// accessor.
await evaluate('__sdfGame.setFieldStyle("off")');
// Pin the wall-clock-driven render state: the dungeon flicker lights read
// performance.now() directly in the draw path (game-main.ts ~line 1114),
// with no gate from ?frozen=1 or freeze(true) — those only stop actors.
// The truncating hashMarchTarget() never noticed this drift (sub-1.0
// lighting deltas don't cross an integer boundary); the exact byte readback
// does (measured: two direct back-to-back readMarchTarget() calls on an
// unpinned clock produced different sha1s). Same pins scripts/upscale-parity.mjs
// uses for the same reason.
// Also pin the room-probe afterglow (game-main.ts ~line 1389, default
// blend 0.6 / fall 0.12): a slow temporal accumulation filter whose state
// depends on how many frames have been dispatched, same reasoning as
// scripts/upscale-parity.mjs — blend/fall = 1 makes it a pure per-frame
// estimate so the march target is a function of the frozen scene alone.
// And pin the dynamic-light clock to 0 (see LIGHT CLOCK in the header):
// freezing alone keeps whatever boot timing advanced it to.
await evaluate('(() => { __sdfGame.setLightClockFrozen(true); __sdfGame.setLightTime(0); __sdfGame.setDemoHold(true); __sdfGame.setProbeBlend(1); __sdfGame.setProbeFall(1); return 1; })()');
await stageCloseUp(evaluate, { room: ROOM }, fail);
await evaluate('(() => { __sdfGame.setSdfScale(0.5); __sdfGame.step(6); return 1; })()');
await evaluate('__sdfGame.resolveGpu()');

// SETTLE before the first capture (see header): the hash must be live
// (nonZero > 0) and STABLE across a 250 ms gap — a deferred render landing
// between the two reads breaks stability, so agreement means the backlog has
// drained and the target holds the staged frame. hashMarchTarget() consumes
// no frames, so this cannot disturb the read-parity contract below.
const settleMarchTarget = async (opts = {}) => {
  const { distinctFrom = null, tries = 40 } = opts;
  let prev = null;
  for (let i = 0; i < tries; i++) {
    const cur = await evaluate('__sdfGameDebug.hashMarchTarget()');
    const live = cur.nonZero > 0;
    const stable = prev !== null && prev.hash === cur.hash;
    const distinct = distinctFrom === null || cur.hash !== distinctFrom;
    if (live && stable && distinct) return cur;
    prev = cur;
    await sleep(250);
  }
  return null;
};
if (!(await settleMarchTarget())) fail('march target never settled after staging (live + stable reads) — renderer backlog?');

// readMarchTarget() (game-main.ts) calls handle.step(0) itself before
// reading — an extra internal frame per call, on top of whatever this
// script's own step()s already advanced. That internal step flips a
// frame-parity-driven jitter: measured directly, back-to-back
// readMarchTarget() calls with zero other steps in between produce a
// strict period-2 cycle (X, Y, X, Y, ...), not noise — hashMarchTarget()
// never showed this because it reads the current target with no step of
// its own. Calling readMarchTarget() TWICE per logical capture (consuming
// an even number of internal frames each time) locks the parity so
// successive logical captures land on the same phase; verified stable
// across an intervening external step(2) too.
let rawWritten = false;
let rawIndex = 0;
const capture = async (maskInfo = null) => {
  // Each attempt consumes exactly 2 internal readMarchTarget() steps (the
  // parity contract in the comment below); a retry re-runs the whole pair, so
  // parity is preserved whatever the retry count. An all-zero readback is the
  // deferred-render signature (nothing had landed yet) — wait and re-read.
  for (let attempt = 0; ; attempt++) {
    await evaluate('__sdfGameDebug.readMarchTarget()');
    const r = await evaluate('__sdfGameDebug.readMarchTarget()');
    const bytes = Buffer.from(r.rgba32f, 'base64');
    let allZero = true;
    for (const b of bytes) { if (b !== 0) { allZero = false; break; } }
    if (allZero) {
      if (attempt >= 20) fail('readMarchTarget returned an all-zero frame 20x — renderer never caught up');
      await sleep(250);
      continue;
    }
    const full = createHash('sha1').update(bytes).digest('hex');
    // MARCH_HASH_RAW=<path>: also write the FIRST capture's raw float bytes
    // (with a {w,h} JSON sidecar) so two commits can be diffed by magnitude
    // with scripts/march-raw-diff.mjs when the exact hash moves.
    // MARCH_HASH_RAW_ALL=1: every capture, suffixed .0, .1, ... (room1, repeat, wounded).
    if (process.env.MARCH_HASH_RAW && (!rawWritten || process.env.MARCH_HASH_RAW_ALL === '1')) {
      const path = process.env.MARCH_HASH_RAW_ALL === '1' ? `${process.env.MARCH_HASH_RAW}.${rawIndex++}` : process.env.MARCH_HASH_RAW;
      rawWritten = true;
      writeFileSync(path, bytes);
      writeFileSync(`${path}.json`, JSON.stringify({ w: r.w, h: r.h }));
    }
    if (!maskInfo) return { hash: full, maskedHash: null, maskedFraction: null };
    // Hash only the texels whose TILE is single-slot (mask 0). The mask grid is
    // at the SDF-pass size (sdfLayer.targetSize); the readback IS that target.
    const { tilesX, tilesY, tilePx, mask } = maskInfo;
    const h = createHash('sha1');
    let kept = 0, total = 0;
    for (let y = 0; y < r.h; y++) {
      const ty = Math.min(tilesY - 1, Math.floor(y / tilePx));
      for (let x = 0; x < r.w; x++) {
        total++;
        const tx = Math.min(tilesX - 1, Math.floor(x / tilePx));
        if (mask[ty * tilesX + tx]) continue;
        kept++;
        const o = (y * r.w + x) * 16;
        h.update(bytes.subarray(o, o + 16));
      }
    }
    return { hash: full, maskedHash: h.digest('hex'), maskedFraction: kept / total };
  }
};

// MARCH_HASH_DUMP=<path> — write a JSON snapshot of the scene state at hash
// time (march material uniforms per piece, camera/projection, staged actor
// poses, probe-gather census, warm phase, march-target rSum) BEFORE the first
// capture. This is the instrument that named the bistability input (task 0 of
// the march phase-2 plan): run two boots that disagree, diff the files.
// Big Float32Arrays (dataTexture/records/probeDyn) are folded in-page to
// `fnv#len` strings; everything else crosses as compact numbers.
if (process.env.MARCH_HASH_DUMP) {
  const dump = await evaluate(`(async () => {
    const fnv = (arr) => { const f = Float32Array.from(arr); let h = 0x811c9dc5; for (let i = 0; i < f.length; i++) h = Math.imul(h ^ (f[i] | 0), 0x01000193); return (h >>> 0).toString(16) + '#' + f.length; };
    const r6 = (a) => Array.from(a, (v) => +Number(v).toFixed(6));
    const st = __sdfGameDebug.normalCaptureState();
    const dyn = Array.from(await __sdfGame.probeDynReadback());
    return {
      frames: __sdfGame.frames,
      camera: r6(st.camera), projection: r6(st.projection),
      zombies: __sdfGame.zombies().map((z) => ({ id: z.id, room: z.room, pos: r6(z.pos) })),
      pieces: st.pieces.map((p) => ({
        key: p.key, data: fnv(p.data), records: fnv(p.records),
        uniforms: Object.fromEntries(Object.entries(p.uniforms).map(([k, v]) => [k, Array.isArray(v) ? r6(v) : v])),
      })),
      probeDynamic: __sdfGame.probeDynamic,
      probeDynHash: fnv(dyn), probeDynNonZero: dyn.reduce((n, v) => n + (v !== 0 ? 1 : 0), 0),
      levelProbes: __sdfGame.levelProbes,
      lights: __sdfGame.lights(),
      sdfScale: __sdfGame.sdfScale,
      warmDone: __sdfGame.warmDone(),
      chunkCount: __sdfGame.chunkCount, bodiesOnScreen: __sdfGame.bodiesOnScreen,
      marchTarget: await __sdfGameDebug.hashMarchTarget(),
    };
  })()`);
  writeFileSync(process.env.MARCH_HASH_DUMP, JSON.stringify(dump, null, 1));
}

let maskInfo = null;
if (USE_MASK) {
  maskInfo = await evaluate('__sdfGameDebug.readTileSlotMask()');
  if (!maskInfo || !Array.isArray(maskInfo.mask)) fail('readTileSlotMask returned nothing');
}

const cap0 = await capture(maskInfo);
const room1 = cap0.hash;
// MARCH_HASH_NOPIN=1 — report a moved pin on stderr and carry on to the repeat and the wounded capture, so two
// commits (or a flag off and on) can be compared line for line while the pins themselves are stale (a Chrome
// update moves all of them). It asserts nothing about the pins and must never be used to call a run green.
const pinFail = process.env.MARCH_HASH_NOPIN === '1' ? (m) => console.error(`PIN NOT ASSERTED (MARCH_HASH_NOPIN): ${m}`) : fail;
if (PERBODY && room1 !== PERBODY_HASH) {
  pinFail(`per-body canonical moved: room1=${room1} expected ${PERBODY_HASH}`);
}
if (CROWD && room1 !== CROWD_HASH) {
  pinFail(`crowd canonical moved: room1=${room1} expected ${CROWD_HASH}`);
}
if (BOXES && !PERBODY && !CROWD && room1 !== BOXES_HASH) {
  pinFail(`boxes canonical moved: room1=${room1} expected ${BOXES_HASH}`);
}
if (!PERBODY && !CROWD && !BOXES && !process.env.MARCH_HASH_QUERY && process.env.MARCH_HASH_TILES !== '0' && room1 !== DEFAULT_HASH) {
  pinFail(`shipped-default canonical moved: room1=${room1} expected ${DEFAULT_HASH}`);
}

await evaluate('(() => { __sdfGame.step(2); return 1; })()');
await evaluate('__sdfGame.resolveGpu()');
const cap1 = await capture(maskInfo);
const room1Repeat = cap1.hash;

if (room1Repeat !== room1) {
  fail(`not deterministic within boot: room1=${room1} room1-repeat=${room1Repeat}`);
}
if (maskInfo && cap1.maskedHash !== cap0.maskedHash) {
  fail(`masked hash not deterministic: masked=${cap0.maskedHash} repeat=${cap1.maskedHash}`);
}

// Wounded variant — reuse the stamp dance from scripts/sdf-game-parity.mjs,
// EXCEPT the ray origin/direction are hardcoded literals, not this run's
// __sdfGame.predictSlugHit() output.
//
// WHY: predictSlugHit()'s traced hit point carries ~1e-10 run-to-run float
// noise even with a bit-identical staged pose (measured directly: same
// pose, same predictSlugHit() call site, hit.x differing in the 10th
// decimal digit across boots) — small enough to be visually meaningless
// but large enough to flip the exact sha1 byte hash every run. The origin/
// dir predictSlugHit() itself computes from the pose (pure trig on
// already-identical floats) are NOT the noisy part; passing THOSE through
// literally, instead of re-deriving them from a fresh predictSlugHit()
// call each run, removes the noise — confirmed stable across 4 back-to-
// back boots after this change (room1-wounded was previously bimodal-to-
// multimodal even after the fields-off pin above).
// The three shots below are literally __sdfGame.predictSlugHit()'s
// origin/dir for the staged room-1 pose, captured once and rounded to 3
// decimals — regenerate them (see git history around this comment) only if
// CLOSEUP_LADDER, room 1's staged pose, or the dyaw/dpitch offsets below
// change.
const WOUND_SHOTS = [
  { origin: [-4.764, 1.096, -4.461], dir: [-0.005, -0.647, -0.762], kind: 'slug' },
  { origin: [-4.764, 1.096, -4.461], dir: [0.096, -0.605, -0.790], kind: 'pellet' },
  { origin: [-4.764, 1.096, -4.461], dir: [-0.005, -0.647, -0.762], kind: 'pellet' },
];
const stampWounds = () => evaluate(`(async () => {
  __sdfGame.setWoundTuning({ spillChance: 0 });
  const shots = ${JSON.stringify(WOUND_SHOTS)};
  const hits = [];
  for (const { origin, dir, kind } of shots) {
    const hit = __sdfGame.stampWoundAt(origin[0], origin[1], origin[2],
      dir[0], dir[1], dir[2], kind, 1);
    if (hit) hits.push({ kind, at: hit });
  }
  __sdfGame.step(5);
  return { stamped: hits.length };
})()`);

let capW = null;
if (ROOM === 1) {
  const stamp = await stampWounds();
  if (!stamp.stamped) fail(`no wounds stamped: ${JSON.stringify(stamp)}`);
  await evaluate('__sdfGame.resolveGpu()');
  // Same settle as the first capture, plus the wound must already be visible:
  // a stale pre-wound frame would read as room1 and make the visibility check
  // below fail spuriously, so settle on stable AND distinct-from-room1.
  if (!(await settleMarchTarget({ distinctFrom: room1 }))) fail('march target never settled post-wound (stable + distinct from room1)');
  capW = await capture(maskInfo);

  if (capW.hash === room1) {
    fail(`wound not visible to the gate: room1-wounded=${capW.hash} equals room1=${room1}`);
  }
} else {
  console.error(`note: room ${ROOM} — wounded variant skipped (the hardcoded shots are staged for room 1)`);
}

const K = `room${ROOM}`;
const out = { [K]: room1, [`${K}-repeat`]: room1Repeat };
if (maskInfo) {
  out[`${K}-masked`] = cap0.maskedHash;
  out[`${K}-masked-repeat`] = cap1.maskedHash;
  out[`${K}-masked-fraction`] = +cap0.maskedFraction.toFixed(4);
  out[`${K}-tiles`] = `${maskInfo.tilesX}x${maskInfo.tilesY}`;
  const multi = maskInfo.mask.reduce((n, v) => n + v, 0);
  out[`${K}-multi-tile-fraction`] = +(multi / maskInfo.mask.length).toFixed(4);
}
if (capW) out[`${K}-wounded`] = capW.hash;
console.log(JSON.stringify(out));
process.exit(0);
