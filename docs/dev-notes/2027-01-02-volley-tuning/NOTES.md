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

## Captures

`bash scripts/bullet-time-volley-capture.sh`, `ONLY=volley,close,normal,enemy,body,own,bays,cost,spikes,boot` (PNGs stay local). `boot` takes minutes on a busy machine.
