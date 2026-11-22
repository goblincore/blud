# Hand cannon (slot 9) — 2026-11-22

Spec: [2026-11-22-hand-cannon-design.md](../../superpowers/specs/2026-11-22-hand-cannon-design.md) ·
plan: [2026-11-22-hand-cannon.md](../../superpowers/plans/2026-11-22-hand-cannon.md)

## What was built

- `game-hand-cannon.ts` — pure timing (13 unit tests): fire → 0.30 s recoil → 1.55 s reload. The breech's three
  motions (twist 90°, back out 18 mm, swing 100°) never overlap, opening or closing (tested).
- `scripts/model_hand_cannon.py` → `public/assets/lab/hand-cannon.glb` (14.7k triangles, 333 KB) and
  `assets-source/weapons/hand-cannon.blend`. Previews: `model-threequarter.png`, `model-profile.png`, `model-open.png`.
- `game-hand-cannon-view.ts` — poses the carrier, plug, round, both cloned goblin arms, the ejected case and the
  carried round; each accepted shot pushes a `spawnSlug` from the `Muzzle` node along `convergedDir`, aim `aimDir`.
- Slot 9 wiring; loads in `?level=arena` (key 9) and `?cannon=1` (starts in hand). Console: `__sdfGame.fireCannon()`,
  `reloadCannon()`, `cannon()`.

## Gate

`scripts/sdf-game-cannon-gate.sh` →
`PASS: 13 images; shot/aim/breech/reload/switch gates green; drawOnce 264.8 ms` (first run 300.2 ms; boot noise).

With the reticle off-centre (`setAimPoint(0.35, -0.25)`), exactly one slug spawns and leaves within the dot > 0.98
cone of the aim ray. The twist, back-out and swing reach their full values at their beats; the support hand is
within 5 mm of the live handle at twist, swing and shut. Firing is refused mid-reload; holster and raise work.

Contact sheet of one cycle (idle, fire, reach, twist / withdraw, swing, eject, carry / insert, shut, lock, settled):
`cycle-sheet.png`.

## Tuning done

- **The present pose was wrong on the first run and is retuned.** A muzzle-UP present (copied in spirit from the
  launcher) dropped the breech below the frame: at twist and swing the plug was off-screen and only the support hand
  showed. The breech is the end nearest the eye, so the open pose now dips the muzzle (pitch −14°), lifts the gun
  7 cm, moves it toward the centre and 9 cm away. The plug, the chamber and the round are now in frame from swing to
  insert.
- No sign flips were needed: the carrier swings rearward and out toward the support hand as scripted.

## Open look calls for the owner

1. **The support hand covers the plug while it twists**, and the left forearm crosses much of the frame during the
   reload. Options: a smaller hand offset off the knob, a lower shoulder for the support arm, or a longer handle so the
   hand works further from the plug.
2. **The finish** is very chrome and the walnut reads orange in Cycles previews (in game it is darker under the arena
   rig). `MATS` in the model script.
3. **Timing** — 1.55 s per reload, every shot. Feel it in the arena.
4. **Flash size** (0.24 m sprite) and the recoil (14° climb, 8.5 cm shove).
5. The carried round passes near the top-left at `carry` in one capture: the fetch point may want to come lower.
