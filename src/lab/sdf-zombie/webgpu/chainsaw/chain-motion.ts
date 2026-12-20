// src/lab/sdf-zombie/webgpu/chainsaw/chain-motion.ts
//
// Moves the chainsaw's exaggerated tooth silhouette with its scrolling link texture.
// Each link is rigid, including the sharpened face normals. All links share a draw.
import { DynamicDrawUsage, type Mesh, type Object3D } from 'three/webgpu';

export interface SawChainMotion {
  pitch: number;
  move(links: number): void;
}

/** GLB extras give the guide's heel, nose, height, radius and link count in Blender space.
 * The mesh is in Three space (+Y up, -Z forward), where a positive turn around the nose
 * is a negative X rotation. A cached older ribbon without the track keeps texture scroll. */
export function makeSawChainMotion(root: Object3D): SawChainMotion | null {
  const track: unknown = root.userData.track;
  if (!Array.isArray(track) || track.length !== 5 || !track.every(Number.isFinite)) return null;
  const [heel, nose, height, radius, count] = track as [number, number, number, number, number];
  const geometry = (root as Mesh).geometry;
  const position = geometry?.getAttribute('position'), normal = geometry?.getAttribute('normal');
  const uv = geometry?.getAttribute('uv');
  if (!position || !normal || !uv || nose <= heel || radius <= 0 || !Number.isInteger(count) || count <= 0) return null;

  const run = nose - heel, turn = Math.PI * radius, length = 2 * (run + turn);
  const pitch = length / count;
  // One frame per link, reused to avoid allocations or trigonometry per vertex.
  const y = new Float32Array(count), z = new Float32Array(count);
  const sin = new Float32Array(count), cos = new Float32Array(count);
  function frames(travel: number) {
    for (let k = 0; k < count; k++) {
      const d = ((k + 0.5 + travel) % count) * pitch;
      if (d < run) {
        y[k] = height + radius; z[k] = -heel - d;
        sin[k] = 0; cos[k] = 1;
      } else if (d >= run + turn && d < length - turn) {
        y[k] = height - radius; z[k] = -nose + d - run - turn;
        sin[k] = 0; cos[k] = -1;
      } else {
        const front = d < run + turn;
        const angle = front ? (d - run) / radius : (d - length) / radius;
        sin[k] = Math.sin(angle); cos[k] = Math.cos(angle);
        y[k] = height + radius * cos[k]!;
        z[k] = -(front ? nose : heel) - radius * sin[k]!;
      }
    }
  }

  // Store position and normal in the rest frame of each shoe. Its UV and the
  // blood per link follow the vertices, so neither needs a second scroll.
  frames(0);
  const rest = new Float32Array(position.count * 4), index = new Uint16Array(position.count);
  for (let i = 0; i < position.count; i++) {
    const k = Math.floor(uv.getX(i));
    if (k < 0 || k >= count) return null;
    index[i] = k;
    const c = cos[k]!, s = sin[k]!;
    const dy = position.getY(i) - y[k]!, dz = position.getZ(i) - z[k]!;
    const ny = normal.getY(i), nz = normal.getZ(i);
    rest[4*i] = c * dy - s * dz;
    rest[4*i+1] = s * dy + c * dz;
    rest[4*i+2] = c * ny - s * nz;
    rest[4*i+3] = s * ny + c * nz;
  }
  if ('setUsage' in position) position.setUsage(DynamicDrawUsage);
  if ('setUsage' in normal) normal.setUsage(DynamicDrawUsage);
  let previous = 0;
  return {
    pitch,
    move(links) {
      if (links === previous) return;
      previous = links;
      frames((links % count + count) % count);
      for (let i = 0; i < index.length; i++) {
        const k = index[i]!, c = cos[k]!, s = sin[k]!;
        const dy = rest[4*i]!, dz = rest[4*i+1]!, ny = rest[4*i+2]!, nz = rest[4*i+3]!;
        position.setY(i, y[k]! + c * dy + s * dz);
        position.setZ(i, z[k]! - s * dy + c * dz);
        normal.setY(i, c * ny + s * nz);
        normal.setZ(i, -s * ny + c * nz);
      }
      position.needsUpdate = normal.needsUpdate = true;
    },
  };
}
