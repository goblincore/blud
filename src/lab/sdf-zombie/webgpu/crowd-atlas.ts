// src/lab/sdf-zombie/webgpu/crowd-atlas.ts
// The shared prim texture of a crowd type: `stride` prims wide (validate.ts
// primStride — BASE_PRIM_STRIDE for every body up to 128 prims), DATA_ROWS
// rows per band, one band per instance slot. A DataTexture cannot resize in
// place, so the width and band count are fixed at creation.
import * as THREE from 'three/webgpu';
import { DATA_ROWS, ROW_WOUND, ROW_WOUND_META, ROW_WOUND_CAP, ROW_WOUND_FLAGS, ROW_WOUND_CUT } from './march.wgsl';
import { BASE_PRIM_STRIDE } from '../validate';
import { MAX_WOUNDS } from '../damage';
import { WOUND_GRID } from './march/wound-grid-flag';
import { WG_MAX_WOUNDS, WG_ROW0 } from '../wound-grid';

export function bandRowOffset(band: number): number { return band * DATA_ROWS; }

/** One contiguous run of RGBA32F rows, with its destination row in the atlas. */
export type AtlasUploader = (rows: number, data: Float32Array, firstRow: number) => void;

/** What a view needs to pack into "its" texture, whether it owns it or not. */
export interface PrimSink {
  readonly band: number;
  /** Texture width in prims: the most flesh + bone rows this sink can hold. */
  readonly stride: number;
  readonly texels: Float32Array;
  /** Row inside the band; same contract as the legacy writeRow(row, src, count, col). */
  writeRow(row: number, src: Float32Array, count: number, col?: number): void;
  /** Layout for `writeWounds(texels, ..., layout)` so wound rows land in this band. */
  readonly woundLayout: { maxWounds: number; woundRow: number; metaRow: number; capRow: number; flagsRow: number; cutRow: number; stride: number; gridRow: number };
  markDirty(): void;
}

export interface CrowdPrimAtlas {
  readonly bands: number;
  /** Texture width in prims (see PrimSink.stride). */
  readonly stride: number;
  readonly texture: THREE.DataTexture;
  readonly texels: Float32Array;
  dirty: boolean;
  sink(band: number): PrimSink;
  /** With a visibility set, upload contiguous runs of changed visible slots.
   * Hidden changes remain pending, including for actors that stop stepping.
   * Without a set, keep the single prefix upload. Returns rows transferred. */
  flush(maxBand?: number, visible?: ReadonlySet<number>): number;
  readonly lastWrites: number;
}

export function createCrowdPrimAtlas(bands: number, upload?: AtlasUploader, stride = BASE_PRIM_STRIDE): CrowdPrimAtlas {
  const texels = new Float32Array(stride * DATA_ROWS * bands * 4);
  const texture = new THREE.DataTexture(texels, stride, DATA_ROWS * bands, THREE.RGBAFormat, THREE.FloatType);
  texture.minFilter = THREE.NearestFilter; texture.magFilter = THREE.NearestFilter;
  texture.generateMipmaps = false; texture.needsUpdate = true;
  const dirty = new Uint8Array(bands);
  let pending = 0, lastWrites = 0;
  const atlas: CrowdPrimAtlas = {
    bands, stride, texture, texels, dirty: false,
    get lastWrites() { return lastWrites; },
    sink(band) {
      const r0 = bandRowOffset(band);
      const mark = () => {
        if (dirty[band]) return;
        dirty[band] = 1;
        pending++;
        atlas.dirty = true;
      };
      return {
        band, stride, texels,
        writeRow(row, src, count, col = 0) {
          texels.set(src.subarray(0, count * 4), ((r0 + row) * stride + col) * 4);
          mark();
        },
        woundLayout: {
          maxWounds: WOUND_GRID ? WG_MAX_WOUNDS : MAX_WOUNDS, stride, gridRow: r0 + WG_ROW0,
          woundRow: r0 + ROW_WOUND, metaRow: r0 + ROW_WOUND_META,
          capRow: r0 + ROW_WOUND_CAP, flagsRow: r0 + ROW_WOUND_FLAGS, cutRow: r0 + ROW_WOUND_CUT,
        },
        markDirty: mark,
      };
    },
    flush(maxBand = bands - 1, visible) {
      lastWrites = 0;
      if (!pending) return 0;
      const end = Math.min(bands, maxBand + 1);
      let rows = 0;
      const send = (lo: number, hi: number) => {
        const first = bandRowOffset(lo), after = bandRowOffset(hi);
        if (upload) upload(after - first, texels.subarray(first * stride * 4, after * stride * 4), first);
        else texture.needsUpdate = true;
        rows += after - first;
        lastWrites++;
      };
      let start = -1, last = -1;
      for (let i = 0; i < end; i++) {
        if (dirty[i] && (!visible || visible.has(i))) {
          if (start < 0) start = visible ? i : 0;
          last = i;
          dirty[i] = 0;
          pending--;
        } else if (visible && start >= 0) {
          send(start, last + 1);
          start = -1;
        }
      }
      if (start >= 0) send(start, last + 1);
      atlas.dirty = pending > 0;
      return rows;
    },
  };
  return atlas;
}
