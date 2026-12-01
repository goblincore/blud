# Generated skins (2026-12-01)

The image model paints a character's skin ONCE; the enemy then wears it as an ordinary enemy at no cost a frame.
Record and results: [`docs/tasks/rendering.md`](../../tasks/rendering.md) ("Generated skins").

| File | What |
| --- | --- |
| `skin-views.ts` | Renders the REST body on the GPU (the body-normal bake's field): the head in face-sheet coordinates, four orthographic body views, and every body-normal atlas texel's skin point. |
| `skin_face.py` | A face for a multiply or luminance sheet (butcher, deadeye, flayer, tallow, zombie), painted over the head render. The soldier's pasted-on sheet stays with `../2026-11-30-dream-look-test/dream_face.py`. |
| `skin_body.py` | Body relief: the four views painted, high-passed to a height, carried onto the body normal atlas texel by texel. Also writes the painted colour in atlas layout (`-body-c.png`) for a later colour block. `--paints <dir>` re-projects saved paintings without the model. |
| `skin_common.py` | The model (SD 1.5 + depth ControlNet, offline), the looks, blur helpers. |
| `check-skin.mjs` | Arena stills: faces (near, side, far; `--match`), bodies (front, side, back, far), `--wear` a face during the body stands. |
| `contact.py` | Side-by-side sheet of a check's stills. |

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
`__sdfGame.setCharacterSource(name, src | null)` (for the shape step, then `__sdfGame.arena(0)` to respawn) is in
but not yet exercised.
