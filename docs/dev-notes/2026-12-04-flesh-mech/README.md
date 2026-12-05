# Flesh mech: concept art (2026-12-04)

Concept paintings for a NEW Blud enemy, made with plain SD 1.5 (offline, `~/.cache/blud-sd`). These are pictures to
choose a direction from, not assets. Images live in `.lab-tmp/flesh-mech/` (gitignored); the owner's picks are copied
to `.lab-tmp/flesh-mech/keep/`. The scripts here reproduce every one (seeded).

- [`concepts.py`](concepts.py): text-to-image rounds (`--round N`), img2img passes over a picture (`--over <png|dir>
  --prompt <name>`), and a labelled contact sheet (`--sheet out.jpg <dir> ...`). Every prompt's CLIP token count is
  printed; anything past 77 is flagged.
- [`blockout.py`](blockout.py): draws a flat colour block-out of the walker's layout (pod, legs, cannon, launcher)
  for `concepts.py --over` to paint over. `--milky` gives the translucent pod.

## The brief and where it landed

Owner's brief: "a completely open ended new enemy type, like ... a western mecha but it's made out of fleshy masses,
though of course some metal bits". It sharpened during the session to:

- **The classic heavy walker** (shown as a reference picture): an elongated cockpit pod on two reverse-jointed (bird)
  legs, a box launcher on top, an arm cannon. In Blud's version **the pod is a swollen fleshy egg**, the **legs are
  mechanical/biomechanical**, and the **weapons biomechanical**.
- **Body horror, strongly** ("they aren't fleshy enough").
- **Late-80s Japanese cyberpunk body horror** (the iron-man film): scrap metal *invading* flesh — pipes, wires and
  cables bursting out through skin, bolts grown into wet meat — rather than clean plates bolted on.
- **The pod translucent**: "you can kind of make out what's in it but not really ... a dark shadow thing inside the
  sac". Kin to the Night Train ending's egg ([spec](../../superpowers/specs/2026-09-30-night-train-egg-ending-design.md)),
  but "not the same egg per se": tweaked, its own look.
- **Finish**: the owner prefers a glossy, wet, *rendered* look over a sketchy or painterly one.

## The owner's picks (`.lab-tmp/flesh-mech/keep/`)

| Pick | What it is | Reproduce |
| --- | --- | --- |
| `r8-egg-walker-egg265` | **"The most interesting one yet."** A veined red egg sac on heavily muscled pale legs with knotted, gear-like knee hubs; skeletal claws reach up off the top; the cannon arm ends in a gnarled tangle. Surreal-painting finish. | `blockout.py <png>` (seed 0), then `concepts.py <out> --over <png> --prompt egg2 --far 0.65 --seeds 0` |
| `r4-strider-0` | A shiny, wet, skinned red-muscle walker (no machine). Kept for its **finish** ("the look of that is quite ideal in terms of the shininess and fleshiness") and as a possible separate enemy. | `concepts.py <out> --round 4 --looks strider --seeds 0` |
| `r5-strider-0-over70` | "A disturbing horse thing": a skinned horned horse-beast. A possible separate enemy. | round 2 strider seed 0, then `--over` it `--prompt flesh --far 0.7` |
| `r3-juggernaut-0` | A massive skinned torso on little stub legs with a huge cut-off right arm. Liked as a **design**, not its sketchy rendering. | `concepts.py <out> --round 3 --looks juggernaut --seeds 0` |

Also worth a look on the sheets: r8 `egg-walker-flesh-egg255` (a human torso half sunk into the top of the sac, like
a pilot fused into its cockpit), r6 `attach55-s1` (glowing red seams between plate-like muscle), r5
`strider-0-over55` (a flesh body on segmented mech legs with little lit indicators at each joint).

## What worked, what didn't

1. **SD 1.5 will not hold "war machine" and "raw flesh" in one text prompt.** The stronger side wins outright:
   flesh words first gave a creature (r1, r3, r4); machine words first gave an all-rust robot (r2). Moving words
   around, adding "body horror", or naming more hardware never balanced it.
2. **Vehicle words give the silhouette; humanoid words give a man.** "Hull, cockpit, walker" gave war machines
   (r2); "torso, arms" gave a skinned hulk with a face (r3).
3. **Two passes work.** img2img over a picture keeps its shape and repaints its material: round 2's mechs repainted
   as flesh (r5) kept their legs and joints at 0.55; at 0.7 they became animals.
4. **To put flesh and metal in DIFFERENT places, draw it.** A flat colour block-out (`blockout.py`) fixes where the
   pod, legs and guns go; SD paints the surfaces (r8). But a **smooth** shaded pod comes back as glossy red painted
   metal (a rocket nose on a tripod): the pod has to be drawn lumpy, folded and veined before SD reads it as meat.
5. **Negatives cut glossiness.** The early negative `shiny, glossy` (to keep the metal off clean anime mecha)
   also flattened the flesh. For the wet look, drop those and ask for "wet glistening".
6. **Rust makes everything one colour.** "Rusted" turned flesh and metal the same orange-brown; dark steel or
   gunmetal lets red flesh contrast.
7. **Count the negative too.** A 91-token negative lost its last words (the anti-humanoid ones) to the 77 cut.
8. **The pull to four legs.** Almost every animal-ish result stood on 3 or 4 legs; "two legs" plus quadruped
   negatives helped, a block-out fixes it.

## Round 10: the translucent pod (2026-12-05)

`blockout.py --milky`, then `--prompt milky --far 0.55,0.65,0.75 --seeds 0,1` (sheet: `.lab-tmp/flesh-mech/sheet-r10.jpg`).

- **`milky55-s1` is the closest to the brief so far**: a glassy, see-through membrane with a pale lobed mass inside
  that does not resolve, red sinew cables laced over it, a dangling segmented spine with glowing threads, on two
  heavy black reverse-jointed legs. It kept the walker and has the most rendered finish.
- `milky55` (seed 0): a pale milky egg in vivid red veins with a warm glow at one point, a wire-mesh cage where the
  cannon was, dark sinew legs sprouting wire hooks. Strong, but the membrane came out opaque.
- At 0.65 and 0.75 the walker is lost: the legs became one twisted stalk of cables and scrap (`milky65`), a scrap
  cage cradling a glossy pearl egg (`milky75`, the glossiest shell), a skeletal humanoid in glowing sinew
  (`milky65-s1`), and a dark cocoon of tangled cords with a pale head rising out (`milky75-s1`).
- **Owner's picks (2026-12-05), all in `keep/`:** `milky55` is "a good base" for the walker. Three more stand as
  SEPARATE enemy concepts, each with its own way of moving:
  - `milky65`, the sac on one twisted stalk of cables and scrap: it could **float slightly above the ground**.
  - `milky75-s1`, the dark cocoon of tangled cords with a pale head rising out: it could move by **hopping**.
  - `milky75`, the glossy pearl egg held in a scrap cage.
  (`milky55-s1`, the see-through sac on black legs, is kept beside `milky55` as the other walker candidate.)
- **More milky55 seeds** (`--far 0.55 --seeds 2,3,4,5,6,7` into `r11/`, sheet `sheet-milky55.jpg`). All six kept the
  walker. **`s7` is the owner's lead pick for the flesh mech (2026-12-05; `keep/r11-milky55-s7.png`)**, the fullest egg walker yet: a glowing translucent egg with a tangle of red organs and cables just
  visible inside, gripped by a black frame of scrap and roots that runs down into scrap-and-root legs, a ribbed
  cannon at the nose, the launcher a red flesh pod on a wire arm. `s2` is the most see-through (a hazy glass bubble
  with organs and a dark curled shape inside, whip tendrils). The others pull the pod elsewhere: `s3` a glowing ring
  of intestine-like flesh with an eye on top, `s4` a thin veil like a caul, `s5` an X-ray ribcage, `s6` a glowing
  jellyfish disc whose launcher became a dark sphere of lit cells on a wire arm.
- So: **0.55 is the ceiling** for keeping the walker over this block-out. More seeds at 0.5-0.55 are the next cheap
  step, and the scrap wording in MILKY carries the late-80s scrap-in-flesh look into the legs without round 9.

## Next

Run these one at a time when the machine is free; each image is about 2 minutes on MPS.

```
P=~/.cache/blud-sd/venv/bin/python; D=docs/dev-notes/2026-12-04-flesh-mech; O=.lab-tmp/flesh-mech
# more round 10 seeds at the strength that keeps the walker (seeds 2-7 done 2026-12-05)
$P $D/concepts.py $O/r10 --over $O/blockout/egg-walker-milky.png --prompt milky --far 0.55 --seeds 8,9,10,11
# round 9: the scrap-invading-flesh egg walker, colour and grainy black-and-white film
$P $D/concepts.py $O/r9 --over $O/blockout/egg-walker-flesh.png --prompt scrap --far 0.65,0.75 --seeds 0,1
$P $D/concepts.py $O/r9 --over $O/blockout/egg-walker-flesh.png --prompt scrapfilm --far 0.65,0.75 --seeds 0,1
# round 7: the juggernaut design re-rendered glossy
$P $D/concepts.py $O/r7 --over $O/keep/r3-juggernaut-0.png --prompt render --far 0.45,0.6 --seeds 0,1,2
```

After that, the owner suggested building the egg walker as a real enemy, perhaps in Blender, or rendering more
concepts first. The `authoring-sdf-characters` skill's default pipeline (SDF flesh plus a sculpted Blender kit mesh)
maps well onto it: the egg sac as SDF flesh with a translucent shader idea borrowed from the train egg, and the legs
and weapons as kit meshes.

Owner on the new seeds: "less egg-like and more jellyfish-like, which is cool of course". The cause is MILKY's words:
"translucent", "glowing from within" and "sac" together are SD's jellyfish (a soft thin bell, tendrils). To pull back
to a firm egg while keeping the half-seen shape inside: "a huge oval egg with a thick leathery semi-translucent
shell", drop "glowing", negatives `jellyfish, tendrils, bell`, strength 0.5. Not run yet.
