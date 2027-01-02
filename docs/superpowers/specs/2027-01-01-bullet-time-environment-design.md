# Bullet-time environment effects: air trails, wall debris, deeper holes

2027-01-01. Owner's direction: bullet time should feel like F.E.A.R. and The Matrix. Bullets leave streaks that have
real perspective, and rounds tear chunks, dust and sparks out of the walls. The owner accepted the choices below on
2027-01-01. Every number here is a starting value to tune by eye; none has been measured.

## Decisions

| Question | Decision |
| --- | --- |
| When do trails show? | Bullet time only. Normal speed keeps today's tracer. |
| What are they? | Clear, rippling air. The glow stays at the bullet. |
| How much destruction? | Exaggerated: fist-sized chunks from slugs, heavy dust that may briefly hide enemies. |
| Does rubble stay? | Yes, on the floor, until the cap replaces the oldest. |
| What comes first? | Trails, then debris. |

Out of scope: explosions throwing debris, melee hits on walls, sound, cutting real holes in level geometry, and trails
for rockets, bile and fireballs (rockets and bile keep today's ring).

## Why today's distortion has no perspective

Found by reading the code, not by a capture. `pickWakes` (`bullet-time.ts`) feeds `pushBurnDistort`, which draws a
circle in the final blit (`post-processing/blit.wgsl.ts`, `postAaBlastWarp`):

- It is always face-on, at the round's current position only. It has no direction, length or trail.
- Its slot has no depth gate (`shellR` 0), so the gun and nearer walls bend too.
- It skips the lens correction, so away from mid-screen it is not centred on the round.
- Four slots are shared with blasts and burning bodies. A shotgun volley is up to 20 pellets.

## What F.E.A.R. does

Its [SDK source](https://github.com/xfw5/Fear-SDK-1.08) (a third-party mirror) draws tracers as one camera-facing quad,
picks impact effects by surface type, and gives debris friction and bounce.
[Game Watch](https://game.watch.impress.co.jp/docs/20051228/3dfear.htm) reports parallax-mapped bullet holes.
[bit-tech](https://bit-tech.net/reviews/gaming/ten-years-on-fear/2/) describes watery trails and very large chunks. We
found no source for how the shipped slow-motion trail was built, so the tube below is our design, not a copy.

## 1. Air trails

**Logic: `bullet-trails.ts` (pure, tested).** A trail is a list of up to 16 nodes, each a position and the world
(sim-clock) time the round passed it.

- While bullet time's intensity is above 0, each player and enemy round adds a node every 1 m. When a list is full,
  every other interior node is dropped: paths are nearly straight, so the shape survives.
- Nodes store times, rather than deriving them from the round's age, because player rounds run at 0.5x and the world
  at 0.2x, and both change during the ramp.
- A round that hits or expires ends its trail there. The trail then fades in place.
- A point on the trail fades over 0.6 s of world time: 3 real seconds at 0.2x. All trails are also scaled by the eased
  intensity, so they are gone when bullet time ends.
- Cap: 48 trails. When full, the oldest player trail goes first, then the oldest enemy trail.
- Player trails bend 0.35 as much as enemy ones and start 1.2 m from the eye. Any trail fades out within 0.6 m of the
  eye, so a round passing the head never fills the screen.

**Drawing: `webgpu/bullet-trails.wgsl.ts` and `webgpu/bullet-trails-view.ts`.** One instanced open tube (16 sides, 24
rings) placed along the nodes by the vertex shader.

- Radius grows from 2.5 cm at the round to 11 cm at the end of its life. Ripples about 10 cm apart run along it, with
  a little seeded irregularity so they do not look machined.
- The fragment shader samples a copy of the frame, shifted along the tube's view-space normal. The shift is a
  distance in metres (10 cm at peak; 4 cm was invisible in the arena) divided by view depth, so it shrinks with distance as a real object would.
- It is depth-tested, so walls and the gun hide it. If the shifted sample is nearer than the trail, the unshifted
  pixel is used, so a foreground edge never smears.
- Ripple crests also catch a faint light, because on a dark wall there is nothing to bend.
- It draws last in the world draw, after the SD skins and the held weapon, so it bends bodies and blood too.
  (`sdfLayer.lateScene`, the first plan, is painted over by the skins.) Overlapping trails all
  bend the same copy; a trail is not seen through another.

**The one technical risk** is the frame copy (three's `viewportSharedTexture`) inside the trail draw. Step 1 starts by
proving it: correct image, correct orientation, no errors, and acceptable cost. If it fails, the trails draw their shift
into a small depth-tested target that the blit adds to its lookup. The copy only happens while a trail is visible. The
focus lens draws the world twice, so it also copies twice; measure that case.

With trails on, rounds no longer feed `pickWakes`. With `?bullettrails=0` they do, exactly as today.

## 2. Surface hits

`webgpu/game-damage-marks.ts` currently owns the level's surfaces and the search for where a round lands. Debris needs
the same answer, including when marks are off.

- Move the surfaces, their door and lift tracking, and the round lookup into `webgpu/game-surface-hits.ts`.
- It reports `{ surface, pos, normal, dir, kind }` once per round (`wall` comes with step 3). Marks and debris both subscribe.
- Marks must look and behave as they do now; their existing tests stay green.

**Wall class: `wall-class.ts` (pure, tested).** Each surface gets `stone | metal | wood | soft` once, when it is built:

- sector levels: from the `SurfaceKind` already on the mesh (`userData.sectorKind`, `game-sector-mesh.ts`);
- art levels: from a table of material names (`train.steel`, `door_oak`, `dress.velvet`);
- room levels and anything unknown: `stone`.

The table also gives chunk and dust colours, with overrides for strongly coloured materials such as red rock and
marble. A test lists every material name in the tracked level GLBs, so a new one that is unclassified is noticed.

## 3. Wall debris

**Particle approach: launch once.** The CPU writes each piece once, at the hit. The shader works out its position at the
current world time. There is no per-frame simulation or upload, and motion stays smooth at any time scale.

| Option considered | Why not |
| --- | --- |
| CPU-simulated instances | Work and uploads every frame, for collisions small rubble does not need |
| GPU compute | More machinery than about a thousand pieces justify |
| Baked flipbooks | Flat, and slow motion exposes the frame steps |
| Casing, gib or blood pools | Built for few costly objects, or for liquid |

**Logic: `wall-debris.ts` (pure, tested).** A hit becomes a list of pieces. Directions fan around a blend of the wall
normal and the round's reflection, never into the wall. Variation is seeded like the marks (`markHash`), so replays and
the game's random streams are unaffected.

| Per hit | Chunks | Sparks (stone / metal) | Dust puffs |
| --- | --- | --- | --- |
| Pellet | 5, 1.5 to 5 cm | 1 / 8 | 1 |
| Enemy round | 6, 2 to 6 cm | 1 / 7 | 1, larger |
| Slug | 18, including 3 of 10 to 14 cm | 3 / 26 | 4 |

| Wall | Chunks | Dust | Sparks |
| --- | --- | --- | --- |
| Stone | Angular, full count | Full, pale | Few |
| Metal | Small flakes, a third of the count | Thin, grey, a third | Many |
| Wood | Long splinters | Half, brown | None |
| Soft | Scraps, half the count | Under a third | None |

- **Chunks** fly in an arc, bounce once, then rest. Landing time and height are solved at the hit, using
  `DebrisGround.floorAt` on sector levels and the floor plane on room levels. Chunks of 4 cm or more also check their
  first arc against the level and drop straight down if it is blocked, at most 24 checks a step.
- **Sparks** live 0.12 to 0.4 s of world time and are drawn as short streaks along their velocity.
- **Dust** swells, drifts out from the wall, slows and fades over 1.2 s of world time: 6 real seconds in full bullet
  time. Opacity of one puff peaks at 0.7. Puffs thin out from 2 m to nothing 0.4 m from the eye, so a close blast does not blind.
- **A volley** breaks the wall as one blow: every fourth pellet of a step throws a 7 to 11 cm piece, and each dust puff after
  the first is wider and comes further out. At most 8 puffs a step; later hits in it enlarge the nearest puff instead.
- Caps: 1024 chunks (about ten double blasts), 512 sparks, 128 puffs, oldest replaced first.

Debris appears at normal speed too, with the same counts. Everything runs on the world clock, so bullet time slows it
with no special case.

**Drawing: `webgpu/wall-debris.wgsl.ts` and `webgpu/wall-debris-view.ts`.** Lit chunks are one instanced
draw in the main scene: one generated low-poly stone, stretched per piece (so flakes and splinters need no new mesh).
Dust is drawn last, just under the trails, with the shared soft depth fade: the SD skins paint over `lateScene`. Sparks
(step 3) go there too. All shapes and textures are generated.

**Light.** Chunks, dust and hole relief share one small feed: ambient, the torch, and the four strongest nearby lights
from the shared light list, written once a frame. Very strong light is eased off, or a stone near the torch burns out to flat white. Debris does not
receive shadows.

## 4. Deeper holes

Extends the damage marks. It stays one mesh and one draw that multiplies the frame, so the wall's own light, shadow and
fog still apply.

- A generated atlas, made at boot, holds height, normal and fresh-material tint: four small holes and two slug craters
  for each wall class, 128 px each. It replaces the per-pixel noise for holes. Soot is unchanged.
- Relief is the light on the bent normal divided by the light on the flat wall, from the shared feed's real directions,
  clamped to 0.35 to 2. This replaces the fixed lamp direction used now.
- Parallax: 8 steps through the height map, faded out between 3 and 5 m. What is seen through the hole's mouth is darkened:
  without that, a hole turned into a pale smudge from a steep angle.
- The tiles are baked 16 rows a frame, about half a millisecond's work, and are ready some 3.5 s after the level starts. Holes are
  flat until then.
- Stone breaks pale and ragged, metal dents with a bright rim, wood splits along one axis, soft materials tear dark.

Limit: the wall is not cut, so a hole seen edge-on is flat.

## Switches and seams

| Part | URL (off) | Live |
| --- | --- | --- |
| Trails | `?bullettrails=0` | `__sdfGame.setBulletTrails(bool \| {...})`, `bulletTrails()` |
| Debris | `?walldebris=0` | `__sdfGame.setWallDebris(bool \| {...})`, `wallDebris()`, `clearWallDebris()` |
| Relief | `?markrelief=0` | `__sdfGame.setMarkRelief(bool)` |

Setters validate like `applyBulletTimeTuning`: a bad value is refused and reported. The getters return live counts,
caps, drops and last-hit CPU time. All three are on by default since 2027-01-02, when the
owner accepted the look. Forward renderer only.

## Performance rules

- No `DynamicDrawUsage`: three r188 uploads such a buffer whole every frame. Debris uses update ranges. Trails rewrite
  one 14 KB table a step, because every node's age changes, and only while trails live.
- Empty effects draw nothing after warm-up. Pipelines are built at boot, not on the first shot (trails: in the
  background when switched on, and they wait for it).
- Leave the existing effects' buffer code alone: another session is auditing it.
- Targets on the arena at 1200 x 800, paired on/off in one page: trails at most 1 ms with 48 visible, debris at most
  1 ms with caps full, relief at most 0.5 ms, and at most 2 ms of CPU for a 20-pellet wall hit. Missing a target means
  lowering caps or asking the owner, not quietly shipping it.
- Report cold boot against the base branch for each step.

The main risk is dust overdraw near the camera. Test a full volley into a wall 1.5 m away.

## Testing

Unit tests (no renderer):

- trails: node spacing and thinning, fade times at both clocks, the ramp, eviction order, rounds that hit, expire or
  are hitscan (the whole path is laid in one step);
- debris: counts per wall and round, no piece launched into the wall, landing on floors and ledges, blocked arcs,
  caps, volley dust merging, same seed gives same pieces;
- wall class: the table, the fallback, the GLB material list;
- WGSL position and fade maths mirrored by the TypeScript versions.

Captures: headless, from the damage-marks capture script's pattern, one page at a time. Test rooms only (Night Train is
being removed): `level=arena` for trails and stone, `level=fixtures/materials` for stone, metal, wood and flesh side by side. Trails need side, three-quarter and head-on views of the
same shot, which is the proof of perspective. Enemy rounds need the player strafing, or they all hit the player.

Run `npm run typecheck` and `npm run test:changed`.

## Build order

Each step ends with screenshots and a measured cost for the owner to judge before the next begins.

1. **Trails.** Prove the frame copy, then trails for player and enemy rounds in the arena.
2. **Stone.** The surface-hits split, then chunks and dust.
3. **Other walls.** Wall classes, sparks, metal, wood and soft.
4. **Deeper holes.** The atlas, real light directions and parallax.
5. **Tuning.** A full volley in bullet time, all parts together, caps and defaults.

## Accepted limits

- Small chunks can pass through furniture, and chunks ignore bodies.
- Chunks that settled on a lift stay at the height where they landed.
- Debris is lit but not shadowed.
- A trail is not refracted through another trail.
