# Generated skins (2026-12-01)

The image model paints a character's skin ONCE; the enemy then wears it as an ordinary enemy at no cost a frame.
Record and results: [`docs/tasks/rendering.md`](../../tasks/rendering.md) ("Generated skins").

**An authoring tool, not a runtime one** (owner, 2026-12-01: "run it on my machine for dev purposes and have
predefined skins for now", "more interested in this as part of the character authoring flow"). The model runs on the
dev machine only; nothing is generated at level start and no model ships. Each stage ends in an ordinary asset the
character DECLARES, where the hand-made ones live; the console hooks are only the preview.

| Stage (the skill's default pipeline) | The author runs | Previews with | Commits |
| --- | --- | --- | --- |
| after step 2 (the flesh and head are fixed): **a face** | `skin-views.ts <name> <dir> head`, `skin_face.py` | `__sdfGame.setFaceImage(name, url, { mean: 0.5, matchSkin })` | `faces/<name>-<label>-face.png` (`install_skin.py face`), the `.blob` sheet's `image`, the registry `face` with `mean: 0.5` |
| step 3, after the `.detail` bake: **generated relief** | `skin-views.ts <name> <dir> body`, `skin_body.py --depth 30 --keep 1` | `__sdfGame.setBodyNormalImage(name, url)` | `<name>-<label>-body-n.png` + `.json` (`install_skin.py body`), the registry `bodyNormal` |
| step 3 again: **body colour** | the same `skin_body.py` run (its `-body-nc.png`: the atlas with a colour band below) | a game started with `?bodycolour`, then `setBodyNormalImage(name, url)` | the same atlas file (`install_skin.py body` takes either); drawn only while `?bodycolour` is on, so shipping one needs the flag made a default |
| step 2, as a suggestion: **shape** (owner: not worth it; a preview only, off by default) | `skin-shape.ts <name> <views> <height.npy> <out> [--proud 0.03]` (the relief's swellings as `.blob` lumps, each measured) | `__sdfGame.setCharacterSource(name, text)` then `__sdfGame.arena(0)` | the `.lines` the author keeps, pasted into the `.blob` |

A re-baked `.detail` does not need a repaint: `skin_body.py --paints <dir>` re-projects the saved paintings onto the
new atlas in seconds. Ship only pictures painted with SD 1.5 and its depth ControlNet (Hyper-SD has no stated
licence), and nothing derived from extracted Blood assets.

| File | What |
| --- | --- |
| `skin-views.ts` | Renders the REST body on the GPU (the body-normal bake's field): the head in face-sheet coordinates, four orthographic body views, and every body-normal atlas texel's skin point. |
| `skin_face.py` | A face for a multiply or luminance sheet (butcher, deadeye, flayer, tallow, zombie), painted over the head render. The soldier's pasted-on sheet stays with `../2026-11-30-dream-look-test/dream_face.py`. |
| `skin_body.py` | Body relief: the four views painted, high-passed to a height, carried onto the body normal atlas texel by texel. Also writes the painted colour in atlas layout (`-body-c.png`) for a later colour block. `--paints <dir>` re-projects saved paintings without the model. |
| `skin_common.py` | The model (SD 1.5 + depth ControlNet, offline), the looks, blur helpers. |
| `check-skin.mjs` | Arena stills: faces (near, side, far; `--match`), bodies (front, side, back, far), `--wear` a face during the body stands. |
| `contact.py` | Side-by-side sheet of a check's stills. |
| `skin-shape.ts` | Shape suggestion: the painted relief's swellings as `.blob` lumps, folded into a variant `.blob`, built and measured. |
| `install_skin.py` | A chosen candidate into `public/assets/lab/` under its own name, and the lines that declare it (it edits neither the `.blob` nor the registry). |

Run (model root and python are the dream worktree's; outputs under `.lab-tmp/`, gitignored):

```bash
npx tsx docs/dev-notes/2026-12-01-generated-skins/skin-views.ts butcher .lab-tmp/skins/views
```

```bash
D=/Users/donny/Projects/blud/.claude/worktrees/neural-rendering-dreams-d9ba36/.lab-tmp/dream; $D/venv/bin/python docs/dev-notes/2026-12-01-generated-skins/skin_face.py $D butcher .lab-tmp/skins/views .lab-tmp/skins/face --looks rot,flayed
```

```bash
D=/Users/donny/Projects/blud/.claude/worktrees/neural-rendering-dreams-d9ba36/.lab-tmp/dream; $D/venv/bin/python docs/dev-notes/2026-12-01-generated-skins/skin_body.py $D butcher .lab-tmp/skins/views .lab-tmp/skins/body --looks rot --depth 30
```

In the game (a dev server from this branch; the pictures are read from it), in the console:

```js
__sdfGame.setFaceImage('butcher', '/.lab-tmp/skins/try/butcher-rot-face.png', { mean: 0.5, matchSkin: true }); __sdfGame.setBodyNormalImage('butcher', '/.lab-tmp/skins/try/butcher-rot-body-n.png')
```

`null` in place of a url puts the character's own back. The zombie's 64 x 64 sheet is worn without `mean` (it keeps its own 0.406); every other generated sheet with `mean: 0.5`.
`__sdfGame.setCharacterSource(name, src | null)` previews a shape variant (then `__sdfGame.arena(0)` respawns the
enemy); check-skin.mjs `--source variant.blob` does both.
