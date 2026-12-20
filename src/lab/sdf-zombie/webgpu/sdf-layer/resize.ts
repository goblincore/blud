// src/lab/sdf-zombie/webgpu/sdf-layer/resize.ts
//
// Resize the layer and history targets together, then invalidate accumulated frames.

import type { LayerResources } from './resources';
import { fieldTargetHeight } from '../field-render';
import { CONE_TILE, depthPrepassSize } from './layers';

export function resizeLayer(layer: LayerResources) {
  const { frame, history, march, fields, depth } = layer;
  const { uOutHeight, refineOn } = frame;
  const { accumPrev, accumNext, ckPrev, ckNext } = history;
  const { target, refreshTarget, farTarget, detailScene, detailTarget, refineTarget, refineViewTarget } = march;
  const {
    fieldFull, fieldRing0, fieldRing1, fieldPrev, fieldMesh, fieldMeshRing0, fieldMeshRing1,
    fieldMeshPrev,
  } = fields;
  const { prev, lastTex, occluder, shellEntry, shellExit, coneCoarse, coneFine, depthPre } = depth;

  const w = Math.max(1, Math.round(frame.fullW * frame.scale));
  const hFull = Math.max(1, Math.round(frame.fullH * frame.scale));
  // In field mode EVERY screen-space target halves together, so the shell,
  // cone, occluder and depth pre-passes keep addressing the same pixels the
  // march does. Only the composite knows about full height.
  // 'sdf' halves the MARCH target (the composite weaves it). 'frame' leaves
  // the march at full height and halves the whole-frame buffer instead —
  // halving both would field twice and lose half the vertical detail.
  // `fieldCount` rides through so h/3 and h/4 actually land on a third or a
  // quarter of the rows. The DEFAULT is 2, so an untouched page takes exactly
  // the shipped path.
  const h = (frame.fieldStyle === 'sdf' || frame.fieldStyle === 'bodies') ? fieldTargetHeight(hFull, frame.fieldCount) : hFull;
  // The row count the weave interlaces on. 'sdf'/'bodies' weave the MARCH
  // target, whose grid is sdfScale'd; 'frame' weaves fieldFull, which is
  // output-sized. Using the scaled count for 'frame' at any scale but 1
  // reads only the top `scale` of the field and stretches it to fill.
  uOutHeight.value = frame.fieldStyle === 'frame' ? Math.max(1, frame.fullH) : hFull;
  // setSize reallocates the march target's backing memory — a hold frame
  // would composite garbage until the next fresh march.
  frame.forceFreshFrame = true;
  target.setSize(w, h);
  refreshTarget?.setSize(w, h);
  prev.setSize(w, h);
  lastTex.setSize(w, h);
  // The accumulation history is OUTPUT-sized, not march-sized: accumulating a
  // low-res march INTO its own grid would average the jittered sub-positions
  // into the same texels (a box blur, no new detail). At output resolution each
  // pixel reads a different low-res texel as the jitter advances, which is what
  // reconstructs. Reallocating it also invalidates its contents, so reset.
  accumPrev.setSize(frame.fullW, frame.fullH);
  accumNext.setSize(frame.fullW, frame.fullH);
  // Two phases use alternating squares on the full T16 input grid.
  const ratio = history.twoPhase || history.prepareSelective ? 1 : 2;
  ckPrev.setSize(ratio * w, ratio * h);
  farTarget.setSize(Math.max(1, 2 * w), Math.max(1, 2 * h));
  ckNext.setSize(ratio * w, ratio * h);
  // The upscale stage reads the march grid and writes the output grid.
  history.upscale?.setSize(history.upscaleStacked ? ckNext.width : w, history.upscaleStacked ? ckNext.height : h, frame.fullW, frame.fullH);
  if (detailScene) detailTarget.setSize(Math.max(1, frame.fullW), Math.max(1, frame.fullH));
  if (refineOn) {
    refineTarget!.setSize(Math.max(1, frame.fullW), Math.max(1, frame.fullH));
    refineViewTarget!.setSize(Math.max(1, frame.fullW), Math.max(1, frame.fullH));
  }
  history.resetAccum();
  // The whole-frame field buffers track the OUTPUT size, not sdfScale: the
  // polygonal pass has always rendered at full content resolution and must
  // keep doing so, halved only in the field axis.
  const fw = Math.max(1, frame.fullW);
  const fh = frame.fieldStyle === 'frame' ? fieldTargetHeight(frame.fullH, frame.fieldCount) : 1;
  fieldFull.setSize(fw, fh);
  // fieldPrev retains whichever buffer the style actually fields: the march
  // target in 'sdf', the whole-frame buffer in 'frame'. Sizing it to the
  // wrong one silently weaves mismatched texel grids.
  if (frame.fieldStyle === 'sdf' || frame.fieldStyle === 'bodies') fieldPrev.setSize(w, h);
  else fieldPrev.setSize(fw, fh);
  // The ring slots track fieldPrev exactly: they hold the SAME field, one and
  // two frames older, so a mismatched size would weave mismatched grids — the
  // defect class that produced "skeleton outside the body".
  fieldRing0.setSize(fieldPrev.width, fieldPrev.height);
  fieldRing1.setSize(fieldPrev.width, fieldPrev.height);
  // The mesh field follows the MARCH target's grid so bone and flesh weave
  // on identical texel rows.
  const mh = frame.fieldStyle === 'bodies' ? h : 1;
  fieldMesh.setSize(frame.fieldStyle === 'bodies' ? w : 1, mh);
  fieldMeshPrev.setSize(frame.fieldStyle === 'bodies' ? w : 1, mh);
  fieldMeshRing0.setSize(fieldMeshPrev.width, fieldMeshPrev.height);
  fieldMeshRing1.setSize(fieldMeshPrev.width, fieldMeshPrev.height);
  occluder.setSize(w, h);
  shellEntry.setSize(w, h);
  shellExit.setSize(w, h);
  // setSize reallocates the backing textures, so they are uninitialised
  // again and the lazy-init conflict would return on the next frame.
  depth.targetsNeedInit = true;
  coneCoarse.setSize(
    Math.max(1, Math.ceil(w / CONE_TILE)),
    Math.max(1, Math.ceil(h / CONE_TILE)),
  );
  const ft = depth.coneFineTile > 0 ? depth.coneFineTile : CONE_TILE;
  coneFine.setSize(
    Math.max(1, Math.ceil(w / ft)),
    Math.max(1, Math.ceil(h / ft)),
  );
  // A THREE RENDER TARGET resizes fine (unlike the DataTexture trap):
  // setSize reallocates the backing texture, and the shader reads its grid
  // from textureDimensions — never from a captured value. The block
  // footprint k follows separately via setConeGeometry, which the page
  // re-calls from sizeSdfLayer on EVERY resize/adaptive move.
  const dp = depthPrepassSize(w, h);
  depthPre.setSize(dp.width, dp.height);
}
