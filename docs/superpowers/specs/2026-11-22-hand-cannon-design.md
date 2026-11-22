# Hand cannon: a two-handed single-shot with a screw breech — design

2026-11-22 · branch `claude/large-bore-pistol-weapon-11d186`

## What and why

A two-handed, single-shot large-bore hand cannon that reloads after every shot. It fires the existing
**slug** (`spawnSlug` / `woundFromSlug`, `game-weapon.ts`), so it needs no new wound, blow-away or gib work.
Every shot carries weight; the reload is the weapon's personality.

Origin: the owner started from a shotgun-shell revolver concept (`~/Downloads/heavy_revolver_concept.glb`,
a Sketchfab model, **reference only, never imported or shipped**) and pivoted to a single-shot cannon.

### Design rule: every weapon has its own mechanical action

Owner, 2026-11-22: each weapon should feel unique through a different mechanical action. Today's set:

| Weapon | Action |
| --- | --- |
| Shotgun (shorty) | break-action, two shells as a pair |
| Grenade launcher (slot 4) | break-action, one round |
| **Hand cannon (new)** | **twist-and-swing screw breech** |

So the cannon must NOT become a third break-action. It gets its own pure timing module, not a shared
"single-shot engine" with a beat table: the actions are meant to differ, so a shared engine would mostly
be special cases.

## Architecture (follows the launcher's pattern)

| Unit | Role | Depends on |
| --- | --- | --- |
| `game-hand-cannon.ts` | Pure timing: state, `fire`/`reload`/`step`, beats, pose curves (plug twist, plug swing, hand path). No Three.js. | nothing |
| `game-hand-cannon.test.ts` | Beat order, refusals (fire while unloaded or mid-reload), slow-frame spill, pose endpoints. | the module |
| `game-hand-cannon-view.ts` | Loads the GLB and applies the timing to named nodes; places both hands on markers; eject/carry for the case and round; flash; fires the slug from `Muzzle` along `aimDir(ctx)`. | timing module, `game-arms`, `game-weapon-rig` |
| `public/assets/lab/hand-cannon.glb` | Our own model, made with Blender MCP. | — |

Wiring, the same seams the launcher uses: a `cannon` value in `WeaponSlot` on **key 9**; `game-main` loads it;
`game-tick` steps it on `reloadDt`; `game-player-input` sends R to it; the mouse-down router; the HUD line;
`ownsSlot` (always owned while it is a dev weapon); `aim-style` (`free`); the `__sdfGame` seams
`fireCannon` / `reloadCannon` / `cannon()`.

Player-side timers use `pdt`/`reloadDt`, not the world `dt` (the bullet-time rule). Any light hangs under
`aimRig` and fades by intensity, never under a group whose `.visible` toggles (the pipeline re-key trap).

## The reload, about 1.5 s, after every shot

The grip hand stays on the grip the whole time; the support hand does the work.

| Beat | What reads |
| --- | --- |
| fire | heavy kick, muzzle climbs, flash |
| unlock | gun turns slightly sideways and up; support hand takes the breech handle and twists it ~90° |
| withdraw + swing | plug pulls back out of the threads, then swings aside on its hinge; the chamber opens |
| eject | the fat spent case kicks out along the bore and tumbles clear of the camera |
| fetch | hand drops below frame and comes back with a round |
| insert | hand thumbs the round into the chamber (bore-aligned stage, as the shorty's load does) |
| close | plug swings in, pushes home, handle twists back to lock |
| settle | back to rest |

The breech sits at the back of the gun, closest to the camera, so the sideways turn in *unlock* is what
keeps the plug and chamber in view instead of behind the hands. Final timings are tuned by eye on the
owner's playtest.

**Ammo:** the cannon always reloads after a shot, also under the default unlimited ammo. For a
single-shot weapon "unlimited" means an unlimited reserve, not skipping the reload.

## Model contract (`hand-cannon.glb`)

Nodes the view needs (it throws, naming the missing one, if any is absent):
`Barrel`; `BreechCarrier` (origin on the hinge pin; it slides back along the bore to withdraw, then swings about
the pin); `BreechPlug` (child of the carrier, origin on the bore axis; it twists about the bore); `Handle`
(marker on the plug's knob, child of the plug); `Round` (its brass case and a `projectile` child, toggled when
spent); `Hammer`, `Trigger`; markers `Muzzle`, `Breech`, `Fore_Hand`, `Grip_Hand`. The model is a scripted
Blender build (`scripts/model_hand_cannon.py`), like the launcher's, so it can be regenerated; the Blender MCP is
for inspecting it.

Loading: the test arena (`?level=arena`, key 9) and `?cannon=1` (which also starts with it in hand), like the
launcher.

Style: chunky and a little cartoony, slab-sided with rounded edges, a shinier and less blacked-out finish
(the shorty's direction). Blender traps from the shorty blockout apply: no subsurf on uncreased boxes, loft
`round_frac` about 0.30, and keep the signed-area check on outlines.

## Verification

- `npx vitest run src/lab/sdf-zombie/webgpu/game-hand-cannon.test.ts`, `npm run typecheck`.
- A gate script (`scripts/sdf-game-cannon-gate.sh`) in the arena: select slot 9, set an **off-centre** aim point
  (`setAimPoint`), fire, check that a slug left along the reticle, then sample the beats and the plug's twist and
  swing through one reload, and that firing is refused until *settle*.
- Screenshots at unlock, swing, eject, insert and close for the owner's look call.

## Out of scope

- Making it the starting weapon (after the owner is happy with it).
- Firing real grenades from the launcher. Its `fire()` animates only, with no projectile.
