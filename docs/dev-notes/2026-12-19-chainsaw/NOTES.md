# Chainsaw cuts and balance

Both changes reached `main` on 2026-12-19. [#147](https://github.com/goblincore/blud/pull/147)
(`d77ef6a69`) added the weapon and dismemberment. [#158](https://github.com/goblincore/blud/pull/158)
(`d6d76867b`) made crosscuts faster and lengthwise splits deliberate.

## Playtest

Run `npm run dev`, open `/sdf-game.html?level=arena&spawn=zombie` on the dev server and select **9**.
The normal game page keeps **Esc → Graphics** available.

1. Hold fire across the chest. The chain catches on bone, then pulls along the wound. Steer against
   that pull to keep the teeth on target. The saw, reticle and hit point move together.
2. Sweep sideways through the ribs. A long cut can span two wound records without losing penetration.
   When the zombie turns, the saw keeps the roll you chose.
3. Start a vertical cut, stop after a short drag and hold. The wound should stay open. Extend the
   stroke along the torso to finish it. An angled drag rolls the whole tool, including both hands.

## What releases a torso cut

| Blade roll from level | Contact time | Penetration | Extra travel |
| --- | ---: | ---: | --- |
| Level | 0.60 s | 11 cm | None |
| 45° | About 0.98 s | About 12.3 cm | None |
| Vertical | 1.60 s | 14.5 cm | 14 cm along the torso |

These are minimums for a valid plane through a zombie torso. Roll is measured around the bar, so
looking down at the waist still allows a level cut. Above 60° the stroke must cover 14 cm. The
game measures the largest up or down excursion since contact, counting only travel shared by
the player's aim and the contact on the body. Reversing a small motion repeatedly adds no distance.

- [Bite and roll](../../../src/lab/sdf-zombie/webgpu/saw-cut.ts) carry the cut across wound records.
  [Torso progress](../../../src/lab/sdf-zombie/saw-slice.ts) combines time, depth and travel.
- [Bone contact](../../../src/lab/sdf-zombie/saw-bone.ts) samples the posed bone shapes. The
  [first catch per bite](../../../src/lab/sdf-zombie/webgpu/saw-drift.ts) briefly reduces the
  chain and penetration rates to 26% of their loaded values. The released chain pulls the aim
  without turning the camera. Head and limb travel is capped at 3.3 cm.
- [The weapon](../../../src/lab/sdf-zombie/webgpu/game-chainsaw.ts) distinguishes limb, neck and
  skull hits. Cutting above the neck can open an attached zombie skull. A neck cut can take the head off.
- [Torso separation](../../../src/lab/sdf-zombie/webgpu/game-saw-slice.ts) uses the forward mesh
  skeleton path and needs enough chunk slots for both halves and any loose limbs. Both sides get
  torn tissue and clipped anatomy. A chest cut can cross ribs without meeting any gut geometry.

Append `&sawpull=0` to remove the catch and drift while retaining the short forward assist.
Use `&sawslice=0` to examine a sustained wound. The `saw=plain` shader comparison and the
deferred renderer also disable torso separation.

## Verification

All six GitHub jobs passed for [#147](https://github.com/goblincore/blud/actions/runs/50468291438)
and [#158](https://github.com/goblincore/blud/actions/runs/50471553464). The balance pass also
passed typecheck, 121 changed-file tests and 181 focused tests. Those suites overlap.

In the recorded fixed-aim chest approach, separation moved from frame 128 to frame 46 at 60 Hz.
That includes approach and any lost contact. The 0.60 s threshold counts only sustained contact.
A short vertical stroke held for 1.78 s stayed open until the player extended it.

Run the four WebGPU scenarios sequentially in Bash with the linked development assets. The default gate
disables torso separation so it can inspect the open wound.

```bash
(
  export LAB_VITE_PORT=5248 LAB_CDP_PORT=9248
  . scripts/lab-servers.sh
  trap lab_servers_down EXIT
  lab_servers_up || exit 1
  out=$(mktemp -d)
  echo "Captures in $out"
  for scenario in WALK SLICE SWEEP SKULL,PULL,ANGLE; do
    OUT="$out/$scenario" ONLY="$scenario" node scripts/chainsaw-gate.mjs "$LAB_VITE_PORT" "$LAB_CDP_PORT" || exit 1
  done
)
```

| Scenario | Checks passed | What to inspect |
| --- | ---: | --- |
| `WALK` | 30 | Three moving-target heights and a chest approach with no aim correction after contact |
| `SLICE` | 48 | Three angles, short vertical hold, cut surfaces and organ spill at the waist |
| `SWEEP` | 11 | Depth carried into the next slot, from 8.37 to 8.79 cm on the measured step |
| `SKULL,PULL,ANGLE` | 27 | Skull opening, countersteering and blade alignment |

Coverage focuses on zombies with scripted input. The original march hash pin differed on this
browser for both the weapon branch and its base. Direct default, repeat and wounded readbacks
matched. See [remaining work](../../tasks/combat-and-gore.md#the-chainsaw--designed-2026-12-06)
for wall detail, replay timing and other enemy types.
