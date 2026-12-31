// src/lab/sdf-zombie/webgpu/corpse-mesh-state.ts
//
// Which dead bodies a mesh stands in for this frame, and the hooks the forward draw calls for them.
//
// Filled by corpse-mesh.ts. Empty and inert under ?corpsemesh=0.

export const corpseMeshes: {
  /** Actor ids whose march is skipped. They stay in drawnActors: the SD skin pass paints from that list. */
  hidden: Set<number>;
  /** Before the crowd syncs: hand a body that changed back to the march. */
  check: (() => void) | null;
  /** After the crowd synced: upload the rows the mesh reads. A crowd uploads only what it draws. */
  beforeDraw: (() => void) | null;
} = { hidden: new Set(), check: null, beforeDraw: null };
