# The kiln and the imps' fireball (2027-01-01)

The stills are kept out of git (`.gitignore`); they are only in the worktree that made them.

A second imp, `kiln`, next to the thin one, and a new look for the fireball both throw. Play it at
`/sdf-game.html?level=arena&spawn=kiln` (or `spawn=imp`). Status and open items: [characters](../../tasks/characters.md).

![Both imps, near](both-near.jpg)
![Both imps, 8 m](both-8m.jpg)

## What was dull about the old attack

Filmed in the arena at 5.4 m before anything changed ([frames](before.jpg)).

1. **The wind-up showed nothing building.** The coal in the fist was small, still and lit nothing.
2. **The ball had no shape.** A soft orange smudge: no spin, no trail, no light on the floor or walls.
3. **It was lost in flight**, slipping down behind the player's gun.
4. **Hitting the player looked like a bomb.** The dynamite's white ring filled the screen and hid the imp.
5. **It left nothing behind.** No mark on a wall, and the hand went dead.

## What it does now

| Beat | What you see |
| --- | --- |
| Wind-up | Motes of fire are drawn in to the open palm and a lump of slag grows there, lighting him. The kiln takes it from his burning belly first. |
| Flight | A tumbling lump, dark crust over glowing cracks, in a shell of flame. It sheds sparks and smoke and lights the floor it crosses. |
| Wall or floor | A splat on the surface, sparks thrown off it, a flash of orange light. It cools to black over about 2 s and is gone in 7. |
| Player | Fire and sparks burst past the edges of the view with a small shake. The middle stays clear, so you still see him. |

![Throw](throw.jpg)
![Flight](flight.jpg)
![Wall hit](wall-hit.jpg)
![Floor hit](floor-hit.jpg)

If he is stopped mid-throw the fire goes out in smoke. The imp's damage, timing and movement are as they were.

The thin imp's new hands, mid-throw:

![Imp hands](imp-hands.jpg)

## Wounds and death

![Arm off, then a blast](arm-off-and-gib.jpg)
![Dead](dead.jpg)

## The thin imp on walls and ceilings (2027-01-02)

Filmed on toxic-gestation, in a room 2.5 m high, from where the player stands.

![On the wall](crawl-wall.jpg)
![Across the ceiling](crawl-ceiling.jpg)
![The tell before the drop](crawl-tell.jpg)
![Knocked loose by one barrel](crawl-knocked-loose.jpg)
![Killed up there](crawl-killed.jpg)

Found by running his whole body against the real level (`webgpu/crawl-world.test.ts`), none of it visible from the path
alone:

- **The elbow and knee stops read "forward" from the body's yaw.** On a wall that is the wrong way, and they stretched his
  wrists to three times their length. The stops in `rig.ts` now take `RigState.tilt` too.
- **Limbs went up to 31 cm into a second wall**, one he was beside but not holding. `Cling.near` lists everything close and no
  limb goes through it.
- **A foot stepping up beside his hip folded the leg to 10 cm**, and a leg that short has no steady knee. It swings wide instead.
