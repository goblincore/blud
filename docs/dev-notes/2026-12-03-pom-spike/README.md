# POM spike: can parallax make the enemy bodies look more detailed, at the outline especially?

2026-12-03. A spike: findings and a flagged prototype, not a feature. Flag off, the shader text is byte-identical and the
march golden is unchanged (`march-golden.test.ts` passes untouched).

## The answer, short

(Sections 1 to 3 are the body relief question. [Section 4](#4-crater-walls-pomwound-where-pom-does-pay) is POM inside crater wounds,
which does pay, [section 5](#5-the-other-way-round-wounds-that-stand-out) is about wounds standing out of the body, and
[section 6](#6-crown-wounds-spike-crown-crownall) is the crown wound spike: on a head shot it projects.)


**Not for the outline.** Post-hit POM works in the atlas's cylinder parametrisation and costs about the march pass
over again on a close body (+1 to +3.5 ms of march for one zombie at 0.7 to 1.6 m on the M3). Flat POM gives the
*interior* real depth up close, and that is visible only when the relief is bold (the painted skins, about ±10 mm). It cannot touch the outline. The outline-aware variant does cut
the outline with the relief, but a post-hit trace can only remove pixels, never add them, and every removal is a
binary hole with no coverage. Up close the outline comes out ragged and speckled, not detailed; at 4 m the whole
effect is under one march texel. Outline detail has to come from the walk (true displacement in a near-surface band,
the silhouette-noise shell's mechanism) or from geometry.

**Recommendation:**

1. **Do not ship POM for the outline.** Leave `?pom` as a spike flag.
2. **Keep the height bake.** `bake-height.ts` gets the TRUE detail displacement (the plain and detailed skins along
   the bake's own rays) in about 4 s, and it fits the atlas's unused alpha byte. The baked detail height could drive a
   cavity/AO darkening term with no trace at all, which may buy more "detail" per millisecond than parallax does.
   Not tried here.
3. **If interior depth is wanted**, flat POM on the painted skins at close range only (a distance fade to nothing by
   about 2.5 m, where it stops reading), with the cost cut as in [Cost](#cost).
4. **If outline detail is wanted**, it is a walk change: the atlas height in the silhouette-noise shell's band,
   distance-limited. See [True displacement](#3-against-true-displacement-in-the-march) for its costs. That needs
   the owner's call on a march golden re-record when it ships.

## What was built

| Piece | Where |
| --- | --- |
| The flag (compile-time, URL) | [`march/pom-flag.ts`](../../../src/lab/sdf-zombie/webgpu/march/pom-flag.ts): `?pom` (carve, the outline-aware variant), `?pom=flat` (classic POM), `?pomatlas=<url>` (a painted skin; honoured with the flag off too, as the no-parallax baseline) |
| The trace (WGSL) | [`body-pom.wgsl.ts`](../../../src/lab/sdf-zombie/webgpu/march/body/blocks/post/body-pom.wgsl.ts), spliced into the body normal block ([`body-normal.wgsl.ts`](../../../src/lab/sdf-zombie/webgpu/march/body/blocks/post/body-normal.wgsl.ts) `bodyNormalBlock`) right after the region is chosen |
| Loader | [`body-normal-load.ts`](../../../src/lab/sdf-zombie/webgpu/body-normal-load.ts): under the flag, `pom-spike/<character>-body-nh.png` when it exists, else the shipped atlas |
| Text tests | [`body-pom.wgsl.test.ts`](../../../src/lab/sdf-zombie/webgpu/march/body/blocks/post/body-pom.wgsl.test.ts): off is the shipped block exactly; on is the shipped block plus the trace and nothing else |
| Height bake | [`bake-height.ts`](bake-height.ts) (GPU, Dawn) then [`pack-height.py`](pack-height.py) into [`public/assets/lab/pom-spike/zombie-body-nh.png`](../../../public/assets/lab/pom-spike/zombie-body-nh.png) (the shipped rgb byte for byte but the one header texel, the carve depth in alpha) |
| Stills and cost | [`pom-stills.mjs`](pom-stills.mjs) (arena, `?frozen=1`, one boot per variant), [`sheets.py`](sheets.py) (the contact sheets in `stills/`) |

**The stills are not in git** (`.gitignore`: dev-note captures are local evidence; attach them to the PR). The sheets
named below are in this worktree's `stills/` and in the session notes folder. Regenerate them with `pom-stills.mjs`
then `python3 sheets.py <run dir> baked off,pom-flat,pom` (`native upscale-0,pom-upscale-0`; `painted
painted,pom-flat-painted,pom-painted` for a `pomatlas` run).

Reproduce:

```bash
npx tsx docs/dev-notes/2026-12-03-pom-spike/bake-height.ts zombie && python3 docs/dev-notes/2026-12-03-pom-spike/pack-height.py zombie
export LAB_VITE_PORT=5431 LAB_CDP_PORT=9431 LAB_TMP=.lab-tmp; . scripts/lab-servers.sh; trap lab_servers_down EXIT; lab_servers_up
node docs/dev-notes/2026-12-03-pom-spike/pom-stills.mjs 5431 9431 .lab-tmp/pom-spike/run zombie ';pom;pom=flat'
```

Play it: `npm run dev:arena`, then add `&pom` (or `&pom=flat`) to the URL. The painted skin: pack one from the
generated-skins worktree (`pack-height.py zombie --rgb <...>-k1-body-n.png --add-npy <...>-height.npy --out
.lab-tmp/pom-spike/zombie-rot-body-nh.png`) and add `&pomatlas=/.lab-tmp/pom-spike/zombie-rot-body-nh.png`.

## 1. Can a height field be traced in the atlas's cylinder parametrisation? Yes.

**The height.** Not integrated back out of the normals: the normal bake already finds, per texel, the plain skin and the
detailed skin along one ray from the region's axis (`cpu-bake.ts texelNormals`). `bake-height.ts` runs the same GPU
kernel with the entry swapped to write both distances, so `h = |pd - P| - |pb - P|` is exactly the displacement the
`.detail` lines would have made if they had been marched. The region layout is rebuilt from the bake command and
checked against the shipped sidecar. Zombie ([`zombie-height-stats.json`](zombie-height-stats.json)): 19 % of covered
texels proud, p99 5.5 mm, p99.9 9.6 mm, almost nothing sunk (the relief is welts and stitches standing out). The
painted rot skin (the generated-skins `zombie-rot-0-height.npy` added on top,
[`zombie-rot-height-stats.json`](zombie-rot-height-stats.json)): p0.1 -8.9 mm to p99.9 +12 mm.

**The encoding.** The alpha of every shipped atlas is 255 everywhere: unused. The copy keeps the rgb byte for byte and
puts `carve = hMax - h` in alpha (255 = flush with the march surface, 0 = cRange below it), with cRange in a header
texel at `(W - 1, 0)` (`'P', 'H'`, 0.01 mm). The region table never reaches that texel. An atlas without the header
skips the trace. A real feature would want this as a band or a version byte, as the body colour band did.

**The trace** ([`body-pom.wgsl.ts`](../../../src/lab/sdf-zombie/webgpu/march/body/blocks/post/body-pom.wgsl.ts)).
In rest space, where the atlas lives. The view ray and the shading normal are rotated world to rest with the hit prim's
own rotation (the same rows and quaternion the block already rebuilds for its tangent frame) and walked from the rest
hit point. Each step's point goes to the region's cylinder coordinates (along, round, out), so the height is read at
exactly the u and band row the normal map uses. There are 32 linear steps, then the crossing is interpolated between
the last two. At the hit the block moves its region point (`nmapBRad`, `nmapBestD`, `nmapBT`), so the four normal taps
(and, on the generated-skins branch, the colour band's) read the parallaxed texel. `t` is pushed by the same
distance, so the depth the march writes (the colour's w) is the relief's. `p`, the lighting's position, is not.

The base the depth is measured from is a **cone**, not a plane: the region's cylinder through the hit, its radius
sloped along the axis by the rest normal's tilt. This is what lets a grazing ray climb back out (the chord is
`2 sqrt(2 R c)`). The trace fades out where the rest normal is not mostly radial (shoulder tops, limb ends), where the
bake's radial rays graze too.

## 2. At grazing angles and the outline

Three variants, each against the flag off. Stills are at 960 x 720 with the shipped default upscaler (the march runs
at 800 x 600 and the upscaler fills in; `native-*` sheets turn it off).

| Stand | What it shows | Sheets |
| --- | --- | --- |
| front, 1.6 m | interior parallax on the chest | [baked](stills/baked-front.jpg), [painted](stills/painted-front.jpg), [native](stills/native-front.jpg) |
| side, 1.6 m (90 degrees) | the back and belly as outline | [baked](stills/baked-side.jpg), [painted](stills/painted-side.jpg), [native](stills/native-side.jpg) |
| grazing, 1.2 m (70 degrees) | the chest seen at a graze, its flank the outline | [baked](stills/baked-grazing.jpg), [painted](stills/painted-grazing.jpg), [native](stills/native-grazing.jpg) |
| edge, 0.7 m (90 degrees) | the outline large | [baked](stills/baked-edge.jpg), [painted](stills/painted-edge.jpg), [native](stills/native-edge.jpg) |
| far, 4 m | game range | [baked](stills/baked-far.jpg), [painted](stills/painted-far.jpg), [native](stills/native-far.jpg) |

**Plain POM (`?pom=flat`, depth from the tangent plane).** The interior moves; the outline cannot (the ray never leaves
a plane). On the zombie's baked sutures it hardly reads anywhere: the welts are a few millimetres and the arena light
drives the torso near white. On the painted rot skin at 0.7 m it is the clearest win of the spike: the torso's
crumpled relief gains real depth ([painted-edge](stills/painted-edge.jpg), middle). At 1.6 m it is subtle, and at 4 m
it is nothing.

**Outline-aware POM (`?pom`, carve).** Depth from the cone; a ray that climbs out of the shell before it meets the
relief is dropped. Four things came out of it:

- **It can only remove.** A post-hit trace starts at the march's hit, so the relief has to be carved *in* from the
  march surface: the detail's proudest point flush with it, the plain skin `hMax` below it. The outline shrinks by
  `hMax` (9.6 mm baked, 12 mm painted) wherever there is no relief. On the painted skin from the front the torso's
  flanks visibly thin and the arms lose their edges ([painted-front](stills/painted-front.jpg), right). Keeping the
  body's size means inflating the WALK by `hMax` (accept the hit at `d < hMax`), which is a march change, not POM.
- **A drop cannot show what is behind.** The first version discarded on every shell exit and punched black holes
  wherever an arm's edge lay over the torso, showing the floor through the chest
  ([noprobe-side](stills/noprobe-side.jpg)). The fix probes on from the exit with the walk's own field (16 sphere
  steps, 0.6 m, only on exit pixels). A ray that meets flesh again keeps its un-displaced hit, so only the OUTER
  outline is cut. That fixes the holes, but inner outlines (arm over torso) get no relief at all.
- **The drop is binary.** The off outline has the upscaler's soft edge; the carved one is a hard stair, with single
  dropped pixels and dark specks where the relief's normals at a grazing outline face away from the light
  ([native-edge](stills/native-edge.jpg), [baked-grazing](stills/baked-grazing.jpg)). At 0.7 m the welts do stand
  proud of the back's outline ([baked-edge](stills/baked-edge.jpg)), but as ragged pixels, not as shapes.
- **It is small at game range.** At 58 degrees vertical over a 600-row march a texel is about 1.85 mm a metre: the
  baked carve range is 7 texels at 0.7 m, 3 at 1.6 m and 1.3 at 4 m ([baked-far](stills/baked-far.jpg) shows no
  difference).

**Thin displacement shell traced only near the hit.** That is what the carve variant is: the shell is the band between
the march surface and `hMax` below it, traced only from the hit. A real shell (march surface outside the relief, not
on it) needs the walk inflated as above. **Pushing the hit point in along the normal** is also done, along the ray
rather than the normal, so the depth agrees with the drawn relief (`t += s`). Nothing it was compared against moved
visibly with it. It would matter where a body touches level geometry or another body (the depth test), and for the
upscaler's depth input.

## Cost

The march pass's GPU ms (pass timestamps, `__sdfGame.passTimings()` `sdf:march`, median), one zombie in the arena,
960 x 720 page, the march at 800 x 600, dev M3. First three columns: one boot per variant on a quiet machine
(`results.jsonl` of run 1, 3 reps). *Carve there is the first version, which discarded without the probe. Last
column: three rounds interleaved with the probe in (9 samples each) while another session loaded the GPU. Its ranges
overlap heavily, and its carve-front figure (same as off) is not believable next to flat. On Apple's GPU the pass
timestamps measure residency more than cost (`gpu-pass-timing.ts`), so read these as the size of the effect, not
its exact value.

| Stand | off | `?pom=flat` | `?pom` (carve) | 3 boots interleaved: off / flat / carve |
| --- | --- | --- | --- | --- |
| front (1.6 m) | 1.65 | 3.73 (+2.08) | 4.05* (+2.39) | 2.43 / 4.16 / 2.44 |
| side (1.6 m, 90°) | 2.44 | 3.50 (+1.07) | 3.70* (+1.26) | 1.88 / 4.32 / 4.14 |
| grazing (1.2 m, 70°) | 2.04 | 5.48 (+3.44) | 5.43* (+3.40) | 2.43 / 5.47 / 3.52 |
| edge (0.7 m, 90°) | 4.81 | 7.56 (+2.75) | 7.30* (+2.49) | 4.82 / 7.88 / 7.13 |
| far (4 m) | 0.83 | 1.58 (+0.75) | 1.68* (+0.84) | 1.09 / 1.82 / 1.75 |

**About +1 to +3.5 ms of march for one close body, 1.4 to 2.7 times the pass**, and +0.75 ms even at 4 m, where it
shows nothing. For a crowd it would scale with body pixels.

Per lit body pixel with a region: one header tap, the four prim rows of the rest rotation, then up to 33 bilinear alpha
reads (4 textureLoads each, an atan2, about 30 ALU) until the ray meets the relief. **Almost every pixel pays nearly
every step.** The plain skin is the deepest part of a carve-from-the-top shell, and most of the body is plain skin, so
the ray walks to the bottom. Carve adds the probe (up to 16 `mapBody` calls) on exit pixels only.

Ways to cut it, untried: a max-height mip per region (cone or relaxed-cone stepping) to skip flat skin in one step; a
nearest-texel search with a single bilinear refine; steps scaled by `cos` and by distance; turning the trace off past
about 2.5 m, where it no longer reads. The first two together would likely take it to a fraction.

## 3. Against true displacement in the march

The walk already has one: the **silhouette-noise shell** (`trace.wgsl.ts`, `woundCfg2.z`). Inside a band of the smooth
surface it adds `fbm(restPoint(p))` to the field and steps conservatively. The game ships it at 0 (only the lab sets
16 mm). The atlas height would go in the same place:

| | Post-hit POM (this spike) | Height in the walk's shell band |
| --- | --- | --- |
| Outline | carve inward only; hard binary drop; no relief on inner outlines | right both ways (relief grows the outline as well as notching it); the walk's own accept, AA and near-miss edge apply |
| Self-occlusion | probe hack; an inner outline gets no relief | correct: a ray that misses a welt walks on to the torso behind |
| Per-step cost | once per pixel: 33 bilinear steps | per IN-BAND walk step: the restPoint rows (as the noise shell pays already), the region choice (up to 16 x 5 header taps: needs caching per ray after the first band sample), 4 taps |
| Lipschitz | n/a | `1 + |grad h|`: welts have slopes near 1, so steps of about 0.5 inside the band (the noise shell's `conservative`), only the band's last few millimetres |
| Recompiles | one per flag value (as here) | the same |
| Golden | unchanged while flagged | unchanged while flagged; a re-record when on by default (the owner's call) |
| Release port | WGSL as is | WGSL as is |

The earlier rejection was right about the per-step taps. But the band is thin (`hMax` about 1 to 2 cm), and only
samples inside it pay, which is mostly the last few steps of a hit ray plus the grazing crawl at the outline: the pixels
that matter. Its price is that cost in the walk, the region lookup cached per ray, and a golden re-record. If the owner
wants detail at the outline, that is where it would come from. POM was the cheaper experiment and showed the limits.

## 4. Crater walls (`?pom=wound`): where POM does pay

The follow-up question: could POM fake gaping crater wounds? On a mesh body that is the usual way to do it. On the
SDF body the craters are already real geometry (`applyWounds`: the carve, the lips, the outline), so POM is not
needed for the crater itself. What it can add is the fine relief INSIDE the crater, which is POM's best case from the
body spike: relief cut into a surface (all a post-hit trace can do), no outline involved (the real crater owns it), seen
up close, and only on wound pixels.

**Built:** [`wound-pom.wgsl.ts`](../../../src/lab/sdf-zombie/webgpu/march/body/blocks/post/wound-pom.wgsl.ts), spliced
right after the cut-face block, gated by the wound mask the shading already has, by "not a cut face", and by depth
below the skin the body had before it was hit (`hitField.w`, 3 to 12 mm, so the lip and the stained skin round the
crater keep their look). It runs a flat POM trace in rest space (16 steps; the crater wall is concave, so no outline
test) into a **procedural** height: solid noise over the rest point, with no texture, no new binding and no UVs. Then
it bends the normal by the height's gradient, darkens the gaps and pushes `t`. The look is a preset table,
[`wound-relief.ts`](../../../src/lab/sdf-zombie/webgpu/march/wound-relief.ts), picked with `?wpom=`:

| Preset | What it is |
| --- | --- |
| `layered` (default) | fat globules in the top 1.5 cm below the old skin, torn muscle fibres below that |
| `fibre` | fibres along the hit prim's axis with chunks torn out |
| `pulp` | no direction, fine and shallow: mush |
| `shred` | long strands with deep dark gaps between |

Stills: [`wound-*.jpg`](stills/) (off, then the four presets; `wound-stills.mjs` stamps the same three craters every
boot with `__sdfGame.stampWoundAt`), and `wound-spill-angled.jpg`, the first version without the skin-depth gate,
where the relief smeared the stained skin round the crater.

**What came out:** the smooth plastic crater walls become torn meat at close range, and the presets read as clearly
different wounds (pulp and shred most of all; `layered`'s fat band is thin on this deep cavity). The ribs, sternum
and intestines (organ prims) stay clean. At 3 m it is barely visible. Fibres shimmer a little at 1.2 m at the
800 x 600 march; a distance fade would fix that.

**Cost** (march pass, the same noisy machine as above): about +0.3 ms at 1.2 m and 3 m, and +2 to +4 ms when the crater
fills a large part of the screen (0.55 to 0.8 m). Only wound pixels pay: up to 19 height reads of two `noise3` each.

**Recommendation:** worth keeping as a direction. Next steps would be a distance fade, a preset per wound kind (the
wound's flags already say pellet, slug, torn or burn), and the owner's eye on the presets. This one is cheap enough
to consider shipping, because it is bounded by the wound's own pixels.

## 5. The other way round: wounds that stand OUT

Mesh can fake an inward crater convincingly (POM, cutouts, decals). It cannot cheaply grow flesh outward at runtime:
that needs displacement with tessellation, or spawned geometry. The SDF body can: the outline, the shadows and the
depth all follow a raised shape for free. A crown wound (the slow-motion liquid-drop crown, in flesh) plays to that
strength. Notes for whoever builds it, from `applyWounds`:

- The lip today is a gaussian ring subtracted from the field (`amp = depth x rimSplay x META.z`); META.z is already a
  per-wound lip scale, and torn wounds already have petal lobes. A taller version of that ring is the cheap try.
  But the owner already rejected a 3 cm, 11 cm wide torus ("a red BALL from the side", 2026-08-23,
  `zombie-gpu.ts` rimWidth note), so a crown wants to be thin and flared: a cone-shell wall round the crater's
  axis (`ROW_WOUND_CAP` holds the inward axis), leaning out, its top edge jagged by the petal lobes. It would be
  unioned in, not subtracted as a bump.
- Everything that bounds the march must grow with it. The per-wound reach (`radius x max(2, 2 rimOffset + 3
  rimWidth) + ...`, `zombie-gpu.ts` woundReachBound) and the outer shell hull's pad (`shell-hull-outer.ts`: blend +
  shell noise + margin, no wound term today) would both clip a crown standing a few centimetres proud. A hull sphere
  per crown wound is cheaper than a fatter pad for everyone.
- A taller, steeper lip understates distance more, so near-wound stepping may need to be shorter there. That costs
  walk steps only near those wounds.
- It could animate: rise in the first fraction of a second after the hit and settle into an everted rim (META.z over
  the wound's age).

## 6. Crown wounds spike (`?crown`, `?crown=all`)

The owner's follow-up: a crater whose flesh is thrown up and out round its mouth, like a drop's crown in slow motion,
much exaggerated. The use case is a headshot whose splash distorts the face and the head's shape. Built in
[`crown-flag.ts`](../../../src/lab/sdf-zombie/webgpu/march/crown-flag.ts), spliced into `applyWounds` after the carve
and the lip. Off, the shader text is byte-identical (golden unchanged). `?crown` crowns blast wounds (the slug's);
`?crown=all` crowns every crater except burns, cuts and cloth decals.

**The shape:** a revolved wall round the crater's axis (the cap's inward axis, reversed). It rises from the existing lip
ring to a height above the skin the body had before the hit (`dIn`), leans out (`flare`) and curls further out at the
top. It is thick at its root and breaks into nine finger spikes at the top, with the thickness going to nothing
between them. It is a 2-D distance in (out from the axis, up from the skin), revolved, scaled by 0.6 to stay a bound,
and smin'd into the body. The constants are the `CROWN` table.

**What it took to read as projecting, three shots:**

1. First shot: walls grew on the zombie's BACK and flanks too, and on the chest the slug's crown wrapped the whole torso
   (`stills/crown-chest-noclip-*`). The height follows the nearest skin, so any skin lying at the lip ring's
   distance from the axis grew a wall, and a 16 cm slug crater's ring is about 30 cm across. Fix: clip to the entry
   side along the crater's axis (no deeper than 0.35 depths behind the anchor).
2. It still read as a pale swelling, not thrown flesh, because the crown wore the skin's colour. Fix: the crown hit
   wears the wound's deep colour (`crownColour`, placed after the face layer so a face sheet cannot paint skin back
   over it). It was also given the finger spikes, more height (0.7 depths) and more curl.
3. **Head shot** (`TARGET=head wound-stills.mjs`, three pellets on face, brow and cheek, `?crown=all`): it projects.
   Red flesh sheets stand out past the skull, and the head's outline changes from the front and in profile
   (`stills/crown-head-*`). They read more as torn flaps than thin spikes. That is the shape table's to tune, and a
   real feature would want the owner's eye on it, likely with animation (rise over the first fraction of a second
   after the hit, then settle).
   The chest slugs re-shot with the clip (`stills/crown-chest-*`): the back is clean, and the flaps project forward
   past the chest's outline. But at 0.7 depths a 16 cm slug crater's crown is far too big: from the angled stand it
   hides the cavity. Size per weapon is part of the design pass.

**What it needed besides the field:**

- **The shading normal.** The game's normal is analytic (`ngBody`), and it has its own copy of the wound carve, which
  knows nothing of crowns. Without a fix the crown would be lit as if it were not there. The walk clears a cue
  (`gCrownTouch`) before each sample and the crown term sets it, so after the walk it says whether the hit is on a
  crown. There the analytic normal gives way to the finite-difference taps, which read the real field (the same
  escape the baked wound volume uses).
- **Bounds.** The crown reaches 2.92 depths from the anchor; the game's per-wound reach (in `applyWounds` and the
  CPU `woundReachBound`) is 3.05, so neither had to grow. A test pins that margin, so a taller crown fails it first.
  The crown term marks its own reach as near-wound (plain steps). The outer shell hull's pad has no wound term, but
  no clipping showed on the head or chest shots; a crown standing further proud would want a hull sphere per crown
  wound.
- **The re-fold pre-scan** (`gWoundAmp`, how far a wound can lower the field) gains the crown's height.

**Cost** (march pass, noisy machine): about +2 ms at 0.9 m, about +7.5 ms with the head filling the screen
(0.45 m), nothing at 3 m. It comes from more near-wound plain steps, the crown term per wound per step in reach, and
four finite-difference taps on crown pixels.

**Verdict:** this is the thing a mesh cannot do cheaply, and on the head it reads. Worth a real design pass: the shape
(flaps or spikes, size per weapon), the colour (wet, gloss), the animation, and the cost (fewer finger terms, or the
crown only within its own smaller reach).

### The splash round (owner, 2026-12-03: "smaller than the slug, bigger than a pellet")

The owner liked the head splashes and judged the slug's chest crown too big. So `?crown` now crowns only wounds that
carry the new **crown flag** (`Wound.crown`, flags bit 6), and with the flag on, the shotgun's slug (E) fires the
**splash round**: `game-weapon.ts` `SPLASH`/`woundFromSplash`, a 9 cm crater (pellet 5.5, slug 16), sever 0.07, no
body cavity. The HUD says SPLASH. `__sdfGame.stampWoundAt(..., 'splash')` stamps one for captures. `?crown=blast` and
`?crown=all` keep the earlier comparisons.

- **Chest** (`stills/splash-chest-*`, two splash rounds): it reads as a splash. Red petal rings stand round each crater,
  walls rise from the angled stand, and flaps stick out of the chest's outline in profile. In profile the flaps shade
  pale rather than red: either the edge lighting blows them out or the crown colour misses at a graze. Not traced yet.
- **Head** (`stills/splash-head-*`, one splash round in the face): too big for a head. The 9 cm crater takes the whole
  face to the skull, and its crown ring is wider than the face, so petals survive only at the head's sides and chin
  (horn-like flaps). The three pellet-sized crowned craters of the `?crown=all` head shots read far better. The head
  wants a smaller crowned crater, for example the splash round stamping at pellet size on the head (the head damage
  rules already special-case gun craters there: `headLip`).
- **Cost** (march pass, noisy): chest about +1 to +2.7 ms near, head about +0.8 to +3.3 ms, +0.25 to +0.55 ms at 3 m.

**Head-sized (owner: yes).** On a head prim the splash round now stamps a pellet-sized crater (`SPLASH.headRadius`,
5.5 cm). With `?crown` on, the head-shot rules (`game-head-shot.ts`: split, opening, pop) leave the slug alone, so a
splash headshot craters the head and throws its flesh out instead of cleaving it. One round
(`stills/splash-head1-*`) gives a small crater with red flaps at the mouth and brow: a modest projection. Three rounds
(`stills/splash-head3-*`) give the look the owner liked from the pellet crowns: red flaps thrown out, the face distorted
past its outline. The flaps still shade pale in profile.

### Refinement pass (owner, 2026-12-03: "the pale square, wet look, the animation, optimisation")

The crown is now one WGSL function, `crownWall` in [`crown-flag.ts`](../../../src/lab/sdf-zombie/webgpu/march/crown-flag.ts),
used by the field (in `applyWounds`) and by a post-hit test (`crownAtHit`). Sheets: `stills/crown-refined-*`
(off | crown | crown + `?fleshshader` | the shading normal), `stills/crown-rise-*`, `stills/crown-debug-*`.

**The pale square: the zombie's skull.** With the crown off, the same tan shape shows through the three head craters:
it is the skull (a polygon mesh, drawn under the head's flesh on every gore body), not a crown fault. Framed in red
crown, its flat front read as a pale square. Anything within 4 cm inside or below a crown wall is now stained with
its blood, so the bone reads as part of the wound.

**The pale and tan flaps: back-facing normals on a thin sheet.** Three causes, found in order:

1. The hit-on-crown cue was set by the walk's last sample, and it missed crown pixels. Those then took the face sheet's
   and the fat's colours. It is now read off the walls themselves at the hit point (`crownAtHit`, with the pre-wound
   field the hit carries), within the march's own accept footprint (`max(4 mm, 3 t aaCfg.x)`). `?crowndebug` returns
   the verdict unlit (green crown, blue stained, magenta the rest), and it showed every crown correctly classified
   (`stills/crown-debug-verdict.jpg`).
2. The wet look (`gWoundTear`) turns on the torn-lip meat shading, which repaints in its own goo-red family, tan on
   the zombie. The crown colour now runs after it (the glints are kept).
3. **The real cause.** The tips are a few millimetres thick and thin to nothing between the fingers, so the
   finite-difference normal's taps straddle the sheet and the normal comes out on the FAR side. `?crowndebug=n`
   paints a crown hit with a back-facing normal red, and those were exactly the cream flaps
   (`stills/crown-debug-normals-before.jpg`). The crown is now lit two-sided (a back-facing normal is flipped to the
   camera), and the tips are a little thicker (0.07 depths). After the fix the normal view shows no red, and the flaps
   are dark wet red in every view. The albedo is also kept darker (0.3 to 0.6 of the deep colour, root to tip), so a
   flap facing the arena's warm key stays red.

**Wet look.** A crown hit IS wound: the masks go to 1 (the wet boost and the fresnel fade) and it takes the torn-lip
glints. With `?fleshshader` (on main, off by default: the hand-written flesh shader with a blood layer, a bruise
ring, a dark cavity and a wet highlight) the crowns go darker and gorier at no march cost (the census counts are
identical). It adds a few black specks.

**The animation** (`CROWN_MOTION`, on the wound's age, ROW_WOUND_META.y). First version: up in 0.09 s to 1.3x its rest
height, then a 0.25 s decay (`stills/crown-rise-*`). Too subtle, so (owner: "make the overshoot harder") it is now a
**damped spring**: up in 0.07 s to **1.8x**, then it rings, below rest at 0.23 s (0.53x), back above at 0.39 s (1.28x),
and settled by about 1 s (time constant 0.3 s, period 0.32 s). The petals start nearly upright (0.35 of the rest
flare) and fold out by 0.14 s. `stills/crown-spring-*` shows 0.03, 0.07, 0.15, 0.23, 0.39 and 2 s. The tall peak flaps
catch the light and go gold at their edges. Under the flag the per-wound reach is sized for the peak, now 4.03 depths
for every wound (it was 3.05): every wound's rows are read a little further out while `?crown` is on. A crowned-only,
age-aware reach would take that back. The wound reach is now grown to the crown at its peak under the flag: `crownReachK` in `applyWounds`'
early-out and in the CPU `woundReachBound` (the peak crown reached 3.23 depths, past the game's 3.05). `?crownage=<s>`
pins every crown's age for stills. **The capture rig's frozen enemy does not age its wounds** (ages stay 0), so a
frozen still of a live-age crown shows nothing; the stills pin the age.

**Optimisation, measured with the cost census** (debug modes 13 and 14, machine-independent counts; `CENSUS=1
wound-stills.mjs`, three splash rounds on the head):

| Stand | Walk steps, off | Crown, first version | Crown, exact early-out (0.6 scale) | Crown, 0.8 scale |
| --- | --- | --- | --- | --- |
| front 0.9 m | 177,270 | 223,148 | 223,005 | 205,581 |
| close 0.45 m | 287,693 | 391,775 | 391,614 | 352,291 |
| angled 0.7 m | 186,912 | 240,048 | 239,504 | 221,665 |
| profile 0.8 m | 197,509 | 234,754 | 234,299 | 222,613 |
| far 3 m | 34,581 | 37,481 | 37,465 | 36,282 |

- The exact early-out (a cheap bound on distance from the crater's axis and height above the skin skips the wall's
  atan2, noise and cosine when it cannot change the field) and the narrower near zone **did not change the step
  counts** (within 0.2%). The ALU they save per step is not something the census counts, and the timings are too
  noisy to show it.
- **What the crown costs is walk steps**: +26% at 0.9 m and +36% at 0.45 m with the first version. Part of that is
  real new surface. Part is the 0.6 scale on the crown's distance (every step near it 40% shorter). **At 0.8 the
  crown's extra steps fall by 35 to 40%** (+16% front, +22% close), with no holes or banding in the stills (the
  normal view is clean). 0.8 is now the setting. A tighter bound proven from the shape (the petal and finger terms'
  real slope) could go further.
- The census readback (`installDebugProbe` + `readMarchTarget`) stops the flesh layer drawing for the rest of the
  boot, so stills and census are separate runs.

### After the owner's playthrough (2026-12-03)

**Three rounds, not two.** With `?crown`, E cycles **pellet -> slug -> splash**. The slug is the plain slug again (its
16 cm cavity, its head-splitting rules). The splash round is a slug whose shot carries `splash: true`
(`ShotProvenance`; `ctx.weapon.splashMode`), and `hitSlug` and the head-shot rules read that mark instead of the flag.
Without `?crown`, E toggles pellet/slug as before.

**Sometimes a crown, sometimes not** ([`crown-rule.ts`](../../../src/lab/sdf-zombie/webgpu/crown-rule.ts), `?crownrule=`):
- `always` (the default);
- `chance` with `?crownchance=0..1`, decided by a hash of the round's shot id: replays the same, draws on no game
  random stream;
- `logic`: the round throws a crown only when it has the energy and the flesh to. It must strike square (path against
  the skin normal, cosine of at least 0.6; a glancing round gouges), fly from within 8 m, and land in fresh flesh (no
  earlier crater within 0.8 of that crater's radius; a second round into a hole has nothing left to throw).
A declined round leaves the plain 9 cm crater. `?crown=all` still crowns every crater.

**Flaps glitching where they overlap other parts.** I could not see the owner's glitch (nothing was captured with
F9), so this fixes the likeliest cause, unconfirmed. The wall's height was the distance to the nearest skin of ANY part,
so beside an arm or under a jaw it read low and the wall bent to hug that part. The height is now floored by the
height along the crater's own axis (above the hit's tangent plane, which no other part can shrink), with a slack of
0.35 depths. Taken plain, that floor shortened every crown on a curved part (the shoulder's nearly vanished: its wall
stands higher above the tangent plane than above the skin curving away under it). With the slack the crowns keep
their size (`stills/crown-pom-chest-*`, first column).

**POM on the flaps** (`?crown&pom=wound&wpom=fibre|shred|pulp|layered`). The crater-wall relief now also runs on crown
pixels, at half depth (a flap is a few mm thick) and with no fat layer. Its gap darkening is carried through the crown
colour, which repaints after it. The flaps go from smooth plastic sheets to torn meat (`stills/crown-pom-chest-*`,
`stills/crown-pom-head-*`: crown alone, fibre, shred, pulp); shred and pulp read strongest.

**Flaps over the arm, second pass (owner: "still glitch when they overlap the arm").** Reproduced with two splash
rounds into the flank where the upper arm meets it, shot close from four sides (`STANDS` env in `wound-stills.mjs`;
`stills/crown-arm-before-*`, `stills/crown-arm-after-*`). Three faults showed:
- **Flat sliced flaps.** A wall wrapping round the curving flank was cut by the entry-side clip plane into flat-faced
  pieces with hard edges. The wall's height now fades to nothing from 0.05 to 0.6 depths behind the anchor
  (`CROWN.entryFade`), so it tapers away; the plane (now 0.7 depths) is only a backstop. The cheap early-out keeps
  the unfaded height, so it stays a true bound.
- **The blood stain on the arm.** The stain reached 4 cm from any crown wall, whatever part lay there. It now stains
  only the crowned wound's own part (the hit prim inside the wound's owner span, `crownAtHit`'s z).
- **Gold glare** on dark flaps in the crevice from the torn-lip glints: halved (`gWoundTear` 0.5). Some gold remains
  where a flap faces the arena's warm key.
If it still glitches in play, an F9 capture of the moment would pin down whatever is left.

**Owner's verdict (2026-12-06):** "looks good enough"; some flap-over-arm glitching still shows in play and the look
still wants polish, but the spike is merged to main as it stands, all of it behind its flags (off by default, the
shipped shader byte-identical).

**On by default (owner, 2026-12-06):** the crater-wall relief (`?pom=wound`, `layered` preset) is now on without a
flag; `?pom=off` turns it off and gives back the old shader text to the byte (the march golden's `?pom=off` test
holds the old snapshot; the shipped one was re-recorded on the owner's call: only `MARCH_BODY`, `MARCH_BODY_TRACE`,
`MARCH_TRACE_POST` and `REFINE_BODY` moved). The crown rule defaults to `logic` (`?crownrule=always` for every splash
round); crowns themselves still need `?crown`. Cost of the default: about +0.3 ms of march at 1.2 m from one wounded
zombie, +2 to +4 ms with a crater filling much of the screen (no distance fade yet).

**Crowns on by default too (owner, 2026-12-06: "we should make it default"):** with no flag the crown mode is
`splash` (what `?crown` meant): E cycles pellet -> slug -> splash, and the splash round crowns under the `logic` rule.
`?crown=off` gives back the old shader text to the byte (the golden's `crown=off` test) and E toggles pellet/slug.
Making it the default showed **two reach gaps that cut crowns off**, both fixed:
- **The crater grid** (on by default) listed each wound in the cells within its LIP's reach, not its crown's. A flap
  in a cell its wound was not listed in was cut off at the cell's face: the likeliest cause of the flaps glitching
  where they overlap the arm. `woundGridReach` takes a per-wound floor now (`zombie-gpu.ts crownGridFloors`:
  `crownReachK` on the wounds that can wear a crown, 0 on the rest, so uncrowned wounds keep their tight cells).
  `wound-grid.test.ts` fails without it.
- **The per-ray wound list's preload** used the lip's reach while the fold used the crown's: a ray that met only a
  crown could drop its wound. Both now read one text, `crown-flag.ts woundReachFactorWgsl`.

## Learned, for later

What this spike taught that is worth keeping, whatever happens to the flags.

**Where parallax belongs on an SDF body**
- A post-hit trace can only take pixels away, never add them. Outline detail on a marched body has to come from the
  walk (true displacement in a near-surface band) or from geometry. Do not spend more time on POM for the outline.
- POM pays where relief is cut INTO a surface the walk has already shaped, seen close, on few pixels: the inside of a
  crater. Procedural relief over the rest point needs no texture, binding or UVs and sticks to the flesh.
- The baked TRUE detail height (`bake-height.ts`, the plain and detailed skins along one ray) is cheap (about 4 s)
  and fits the atlas's unused alpha. Using it for a cavity/AO term with no trace is the untried cheap idea.

**What the SDF can do that a mesh cannot**
- Geometry that leaves the body's outline on the fly: a crown unioned into `applyWounds` changes the head's
  silhouette, which a mesh with POM cannot fake. That is the case for keeping crater wounds in the field.
- The price is walk steps, not shading: the crown's extra steps scale with its distance bound. Raising the
  Lipschitz scale from 0.6 to 0.8 cut those steps by 35 to 40% with no holes. An exact early-out on the shape's
  maximum height changed nothing measurable.

**Traps, and what fixed them** (each cost a round or more)
- **Thin sheets in the field come out with back-facing normals.** The finite-difference taps straddle a sheet a few
  mm thick. Light it two-sided (flip `n` when it faces away from the eye) and keep the tips thick enough for the taps.
  The analytic normal (`ngBody`) knows nothing of added terms; turn it off on those pixels.
- **Recognise new geometry's pixels after the hit, not with a flag set during the walk.** A global set inside
  `mapBody` (gCrownTouch) missed pixels: the last evaluation is not always the hit's. A post-hit test on the shape
  itself (`crownAtHit`) is exact and costs one evaluation per wound.
- **"Height above the skin" bends near other parts.** The distance to any skin reads low beside an arm or under a
  jaw. Floor it with the height along the wound's own axis, with slack (0.35 depths) or crowns on curved parts shrink.
- **Hard clip planes leave flat, sliced faces** where a wall wraps round a curve. Fade the height to nothing instead
  (`CROWN.entryFade`); keep the plane only as a backstop, and keep the early-out on the UNFADED height so it stays a
  true bound.
- **Shading round a wound must stay on the wound's own part.** A stain by distance alone painted the arm beside a
  flank crater. Gate it on the hit prim lying inside the wound's owner span (`ROW_WOUND_FLAGS` .z/.w).
- **Anything that grows a wound must grow its reach EVERYWHERE a reach is used:** the fold's early-out, the per-ray
  wound list's preload, the crater grid's cells and the CPU's `woundReachBound`. Missing one cuts the new shape off
  at that cull's edge (the grid's miss looked like flaps glitching against the arm).
- **Colour order matters.** The soldier-meat block repaints albedo from `gWoundTear`; a wound colour that has to win
  goes after it, and anything darkening before it (the relief's `wpomShade`) has to be carried through.
- **Gold glare on dark wet flaps** comes from the torn-lip glints; halve them on dark sheets.
- **Per-round decisions use a hash of the shot id** (`crown-rule.ts` `shotHash01`), never the game's random
  streams, so demo replays stay deterministic.
- **A new wound flag bit breaks two pins:** the torn-lips flag test and any test that reads `setWounds` arguments by
  position. Update both in the same change.

**Capture tooling**
- `wound-stills.mjs` takes `SHOTS`, `STANDS`, `TARGET=head`, `CENSUS=1`, `ROUNDS`, `REPS`; one boot per variant
  (the flags are compile-time).
- Frozen boots (`?frozen=1`) stamp wounds at age 0: pin an age with `?crownage=<s>` for stills.
- The census readback (`installDebugProbe` + `readMarchTarget`) stops the flesh layer drawing for the rest of the
  boot: stills and census in separate boots.
- `?crowndebug` (verdict colours) and `?crowndebug=n` (normals) found the back-facing sheets in minutes after
  several rounds of guessing at albedo.

**If crowns are ever promoted from a flag**
- Size per weapon (the 9 cm splash is the only size; pellet-sized on the head).
- A reach that grows only for crowned wounds, and only while they are young.
- A tighter Lipschitz bound proven from the petal and finger terms' real slope.
- A distance fade for the crater-wall relief, and a preset per wound kind.
- The remaining flap-over-arm glitch (F9 capture first) and the gold highlights facing warm lights.
- The march golden is unchanged today; turning any of this on by default is the owner's call on a re-record.

## Not done

- No self-shadowing of the relief and no lighting at the parallaxed point (`p` stays on the march surface).
- Only the zombie has a `-body-nh.png`; the butcher's bake arguments are in `bake-height.ts` but it was not baked or shot.
- Regions are bands round seams only (the zombie's mid upper arm and mid shin have none), so neither the normal map
  nor POM can put relief there ([painted-edge](stills/painted-edge.jpg): the bare rectangle on the arm).
- Crowds: the atlas is per draw, so a crowd of one type shares it, as now. Not shot in a crowd.
- The body colour band (generated-skins branch) is not merged here; it would read the parallaxed texel for free (it
  shares the four taps' coordinates).
