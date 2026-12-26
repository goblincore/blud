// src/lab/sdf-zombie/webgpu/post-processing/focus.ts
//
// Combine concentric wide and detail renders under the same fisheye before temporal effects.

import * as THREE from 'three/webgpu';
import { texture, uniform, uv, vec4, wgslFn } from 'three/tsl';
import { FISHEYE_WGSL, type Lens } from '../fisheye';
import type { Fullscreen, Swizzled } from './fullscreen';
import type { PostTargets } from './targets';

// Keep the same on-screen coverage at every setting. At half extra detail the
// focal length is halfway between wide and full detail. The same rays then
// occupy a smaller rectangle, so the outer pixels need never be shaded.
export function focusProjection({ k, rmax }: Lens, pct = 100) {
  const fullZoom = 1 + k * rmax * rmax;
  const zoom = 1 + (fullZoom - 1) * (pct / 100);
  return { zoom, scale: zoom / fullZoom };
}

// Reuse existing attachments without resizing them twice per frame. Scissor
// leaves screen-space UVs, depth lookups and tile indices in their native grid.
// Pad beyond the feather for neighboring AA, reconstruction and shadow taps.
export function withFocusScissor(targets: THREE.RenderTarget[], scale: number, draw: () => void) {
  if (scale >= 1) return draw();
  const restore = targets.map(t => {
    const rect = t.scissor.clone(), enabled = t.scissorTest;
    const inset = (n: number) => Math.max(0, Math.floor(n * (1 - scale) / 2) - 8);
    const x = inset(t.width), y = inset(t.height);
    t.scissor.set(x, y, t.width - 2 * x, t.height - 2 * y);
    t.scissorTest = true;
    return () => { t.scissor.copy(rect); t.scissorTest = enabled; };
  });
  try { draw(); }
  finally { for (const reset of restore) reset(); }
}

// Both cameras share an origin. A wide UV maps to the exact same ray in the
// narrow image by scaling its offset from center by the focal length ratio.
// Feather inside the narrow frustum, leaving the outer image entirely wide.
const FOCUS_WGSL = /* wgsl */ `fn focusResolve(
  wide: texture_2d<f32>, detail: texture_2d<f32>, texCoord: vec2<f32>, lens: vec3<f32>, scale: f32
) -> vec4<f32> {
  let st = vec2<f32>(texCoord.x, 1.0 - texCoord.y);
  let dims = vec2<f32>(textureDimensions(wide, 0));
  let hi = vec2<i32>(dims) - vec2<i32>(1);
  let zoom = 1.0 + lens.x * lens.y * lens.y;
  var offs = array<vec2<f32>, 4>(
    vec2<f32>( 0.125,  0.375), vec2<f32>( 0.375, -0.125),
    vec2<f32>(-0.125, -0.375), vec2<f32>(-0.375,  0.125));
  var acc = vec3<f32>(0.0);
  for (var i = 0; i < 4; i++) {
    let p = fisheyeWarp(st + offs[i] / dims, lens);
    let d = (p - 0.5) * zoom;
    let w = smoothstep(0.32, 0.49, max(abs(d.x), abs(d.y)));
    if (w > 0.0) {
      acc += w * textureLoad(wide, clamp(vec2<i32>(p * dims), vec2<i32>(0), hi), 0).rgb;
    }
    if (w < 1.0) {
      acc += (1.0 - w) * textureLoad(detail, vec2<i32>((d * scale + 0.5) * dims), 0).rgb;
    }
  }
  return vec4<f32>(acc * 0.25, 1.0);
}
${FISHEYE_WGSL}`;

export function createFocus(screen: Fullscreen, { fxaaTarget }: PostTargets) {
  const center = fxaaTarget.clone();
  const result = fxaaTarget.clone();
  const lens = uniform(new THREE.Vector3());
  const scale = uniform(1);
  const out = wgslFn(FOCUS_WGSL)({
    wide: texture(fxaaTarget.texture), detail: texture(center.texture), texCoord: uv(), lens, scale,
  }) as unknown as Swizzled;
  const mat = new THREE.MeshBasicNodeMaterial();
  mat.colorNode = vec4(out.xyz as never, 1);
  mat.name = 'post:focus';
  mat.depthWrite = mat.depthTest = mat.fog = false;
  const scene = screen.quadScene(mat);
  return {
    center,
    resize(detailScale: number) {
      scale.value = detailScale;
      center.setSize(fxaaTarget.width, fxaaTarget.height);
      result.setSize(fxaaTarget.width, fxaaTarget.height);
    },
    resolve(l: Lens) {
      lens.value.set(l.k, l.rmax, l.aspect);
      screen.draw('post:focus', scene, result);
      return result;
    },
    dispose() { center.dispose(); result.dispose(); },
  };
}
