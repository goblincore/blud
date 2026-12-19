// src/lab/sdf-zombie/webgpu/game-tile-setup.ts
//
// Bind actor tile culling to the render camera, developer controls and diagnostics.

import { createGameTilePlaytest } from './game-tile-playtest';
import { createComputeTileBinding } from './tile-bin-compute';
import type { GameContext } from './game-context';

function updateTilesButton(ctx: GameContext) {
  if (!ctx.boot.tilesButton) return;
  const d = ctx.boot.gameTiles.diagnostics();
  const fallback = Object.values(d.fallbacks).reduce((n, v) => n + v, 0);
  const label = `Tile culling: ${d.enabled ? 'ON' : 'OFF'} [F6]${fallback ? ` · ${fallback} fallback` : ''}`;
  if (ctx.boot.tilesButton.textContent !== label) ctx.boot.tilesButton.textContent = label;
}

export function setGameTiles(ctx: GameContext, on: boolean): void {
  ctx.boot.gameTiles.setEnabled(on);
  ctx.telemetry.telemetry.event('tile-culling', ctx.boot.gameTiles.diagnostics() as unknown as Record<string, unknown>);
  updateTilesButton(ctx);
}

export function setupActorTiles(ctx: GameContext): () => void {
  const { camera } = ctx.boot.handle;
  ctx.boot.tilesPlaytest = import.meta.env.DEV && new URLSearchParams(location.search).has('tiles-playtest');
  ctx.boot.gameTiles = createGameTilePlaytest({
    allowed: ctx.boot.tilesPlaytest,
    capacity: () => ({ widthPx: Math.max(960, ctx.render.postAa.contentSize.width), heightPx: Math.max(600, ctx.render.postAa.contentSize.height) }),
    createBinding: (w, h) => createComputeTileBinding(ctx.boot.handle.renderer, w, h),
  });
  ctx.boot.tilesButton = ctx.boot.tilesPlaytest ? document.createElement('button') : null;
  if (ctx.boot.tilesButton) {
    ctx.boot.tilesButton.style.cssText = 'position:fixed;right:12px;top:52px;z-index:10001;padding:8px;background:#171b20;color:#eee;border:1px solid #687079';
    ctx.boot.tilesButton.onclick = () => setGameTiles(ctx, !ctx.boot.gameTiles.diagnostics().enabled);
    document.body.appendChild(ctx.boot.tilesButton);
    updateTilesButton(ctx);
  }
  const tilesKey = (e: KeyboardEvent) => {
    if (ctx.boot.tilesPlaytest && e.code === 'F6' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault(); setGameTiles(ctx, !ctx.boot.gameTiles.diagnostics().enabled);
    }
  };
  window.addEventListener('keydown', tilesKey);
  let disposed = false;
  import.meta.hot?.dispose(() => {
    disposed = true; ctx.boot.gameTiles.dispose(); ctx.boot.tilesButton?.remove();
    window.removeEventListener('keydown', tilesKey);
  });
  return () => {
    if (disposed || !ctx.boot.tilesPlaytest) return;
    const timing = ctx.telemetry.telemetry.begin();
    camera.updateMatrixWorld(); camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    const size = ctx.render.sdfLayer.targetSize;
    ctx.boot.gameTiles.refresh(camera, { widthPx: size.width, heightPx: size.height }, ctx.world.actors.map(a => a.view));
    ctx.telemetry.telemetry.end('tile-binning-submit', timing);
    updateTilesButton(ctx);
  };
}
