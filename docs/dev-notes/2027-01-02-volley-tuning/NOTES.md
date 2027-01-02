# Full-volley tuning (2027-01-02)

Step 5 of the [bullet-time environment](../../superpowers/specs/2027-01-01-bullet-time-environment-design.md): trails, debris and deep
holes on together, both barrels (20 pellets), in the test rooms. On by default since 2027-01-02, by the owner's word;
`?bullettrails=0&walldebris=0&markrelief=0` turns them off.

| Seen | Changed |
| --- | --- |
| A volley looked like twenty small hits | Pellets landing in one step act as one blow: every fourth throws a 7 to 11 cm piece, later puffs are wider and come further out (`VOLLEY` in `wall-debris.ts`) |
| At 1.5 m the dust was a flat white blot, still opaque after 2.3 s | It thins from 2 m to nothing at 0.4 m from the eye, is eased off sooner in strong light, and has more contrast |
| Several trails side by side looked like ribbed hoses | The ripples lean and are less even |
| Costs were well under target | 1024 chunks kept instead of 512: about ten double blasts of rubble |

Tried and dropped: stronger trails for the player's own rounds (0.35, 0.7, 1). The player looks along them, so they stay faint at any
strength. They show from the side.

## Cost

All three on against off, alternated in one page (60 rounds), 1200 x 800. Extra ms a frame, median (middle half).

| View | Before tuning, load 5 | Tuned, load 12 to 15 (two runs) |
| --- | --- | --- |
| Two double blasts and an enemy burst, wall 3.5 m away | 0.5 (0 to 1.2) | 1.2 (0.6 to 2.1), 0.9 (0.4 to 1.7) |
| The same, wall 1.5 m away | 0.4 (0.2 to 0.7) | 0.7 (0.3 to 1.8), 1.0 (0.1 to 1.4) |
| Caps full (1024 chunks in the second run only) | 0.3 (0 to 0.6) | 0.7 (0.2 to 1.4), 0.7 (0.3 to 1.5) |

The machine was busier for the tuned runs (the frame without any effect rose from about 6 to 10 ms), so the two columns do not show
what the tuning itself costs. The separate targets add up to 2.5 ms.

- CPU for a 20-pellet hit: 0.5 to 1.6 ms, except the first volley after a boot, 2.9 to 3.9 ms on the busy machine (target 2).
- Worst frame of a volley, median of six: 26.6 ms on, 25.7 ms off.
- First frame (`drawOnce`), alternated boots, another job running: on 1.7, 1.9, 2.6 s; off 2.2, 2.4, 3.9 s. No sign of a cost.

## Performance pass

Measured the same day on a quiet machine (load 3 to 5), after merging main. This is the table to trust; the one above is rough.

| All three on against off | Result |
| --- | --- |
| Extra a frame: volley, close, caps full (1024 chunks, 128 puffs, 512 sparks, 48 trails) | 0.4, 0.5, 0.4 ms, unchanged by this pass |
| Worst frame of a volley, median of six | 11.0 on, 10.3 ms off |
| First frame (`drawOnce`), three boots each | 547 to 549 on, 541 to 555 ms off |
| Idle, all three on, by sampling profile | about 0.02 ms a step |

| Changed | Before | After |
| --- | --- | --- |
| Hole tiles are baked 16 rows a frame, not a whole tile. Same bytes | 4.3 ms a frame typical, 17 worst, for 24 frames | 0.45 typical, 3.4 worst, for 216 frames |
| The launch code runs on throwaway pieces at boot | first volley's hits 0.6 to 0.8 ms of CPU | 0.2 to 0.5 ms |
| Dust and trail passes draw once, empty, as soon as they can | their GPU resources were made on the first shot | no difference seen in the worst frame |
| Empty dust pixels return early | | too small to measure |

Looked at and left: merging the dust and trail passes (each costs 0.2 to 0.7 ms with nothing in it on a busy machine, within the
noise), and the light feed's small allocations.

## Towards F.E.A.R. (owner, after playing it)

"Make my own air trails stronger", "in F.E.A.R. the chunks are quite large", then "as much like F.E.A.R. as you can, and then we tweak".
Judged with the VHS filter on (`VHS=1`), which hides small and faint things.

| What | Before | Now | Knob |
| --- | --- | --- | --- |
| Own trails | bend 0.35 of an enemy's, as wide | bend 0.3, a fifth as wide: thin streaks of vapour | `setBulletTrails({ ownMul, ownSize })` |
| All trails | bent air only, 0.6 s | a pale vapour core, 0.45 s (3 real seconds); bend 0.12 m, shade 0.5 | `haze`, `lifeSec`, `bendM`, `shade` |
| World speed in bullet time | 0.2x | 0.15x | `bulletTime({ worldScale })` |
| Big pieces of a 20-pellet volley | 5 stones of 7 to 11 cm | 6 slabs of 24 to 46 cm, 7 lumps of 9 to 17 cm | `setWallDebris({ big })` |
| Slug; enemy round | 3 of 10 to 14 cm; none | 6 of 16 to 40 cm; 1 of 8 to 14 cm | `big` |
| Volley on stone or wood | small holes | 3 of them are 30 cm bites | `MARKS.bite`, `biteEvery` |
| Dust | 1.2 s, 34 cm a pellet | 1.3 s (8.5 real seconds), 42 cm | `dustLifeSec`, `dustSize` |
| Sparks off stone, a pellet | 1 | 2 | `sparks` |

- Tried for the own trails and dropped: more strength alone (end on, the ripples are finer than the picture can hold), then wide
  trails with wide ripples (the owner: "too big", "more opaque"), then wide ones with vapour (20 pellets merge into one blob).
- Each trail used to paint its own bent copy of the frame over the last, so crossing trails looked like stacked scales. A trail is
  now blended by how thick it is, 0 at its outline, so crossing ones build up like smoke.
- F.E.A.R.'s slow motion: its SDK reads the scale from a database record that is not in the source. PC Gamer puts it at
  [about five times](https://www.pcgamer.com/great-moments-in-pc-gaming-slow-motion-in-fear), which is what 0.2x was; 0.15x is by feel.
- A slab is drawn with the stone's own 20 triangles set out as a broken plate. It starts flat in the wall, old face out, and its
  one turn is chosen so that it also comes to rest flat.
- Cost of all effects on against off: 0.3 ms (volley), 0.3 (close), 0.5 (caps full). Worst frame of a volley 18.7 on, 17.9 ms off.
  The machine was busier than for the table above, so compare on with off only.

## Captures

`bash scripts/bullet-time-volley-capture.sh`, `ONLY=volley,close,normal,enemy,body,own,bays,cost,parts,spikes,first,profile,boot` (PNGs stay local). `boot` takes minutes on a busy machine.
