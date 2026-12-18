// src/lab/sdf-zombie/webgpu/reprojection.wgsl.ts
//
// Maps the latest camera direction into the last shaded post-AA source before the final canvas blit.
export const LATE_UV_WGSL = /* wgsl */ `fn lateUv(
  coord: vec2<f32>,
  clipMap: mat4x4<f32>,
  lens: vec3<f32>,
  depth: texture_depth_2d,
  curve: vec4<f32>,
  guard: f32
) -> vec2<f32> {
  // A zero matrix denotes an ordinary draw. The input to the blit is bottom-up.
  if (clipMap[3].w == 0.0) { return coord; }
  let aspect = select(1.0, lens.z, lens.x > 0.0);
  let k = lens.x;
  let edge = 1.0 + k * lens.y * lens.y;
  let ndc = coord * 2.0 - 1.0;
  let radial = ndc * vec2<f32>(aspect, 1.0);
  let ray = ndc * ((1.0 + k * dot(radial, radial)) / edge);
  let old = clipMap * vec4<f32>(ray, 1.0, 1.0);
  if (old.w <= 0.0) { return coord; }
  // The lens already has overscan, so keep coordinates outside the displayed rectangle
  // when they still land on rendered texels. Ease out the shift only at the frustum
  // boundary to avoid dragging one edge texel across a whole strip on quick turns.
  let shift = old.xy / old.w - ray;
  let margin = 1.0 - sign(shift) * ray;
  let weight = min(vec2<f32>(1.0), margin / max(vec2<f32>(1e-6), 2.0 * abs(shift)));
  let xy = ray + shift * weight;
  // Keep near camera-attached geometry steady. Reject either side of a foreground crossing.
  let dims = vec2<i32>(textureDimensions(depth, 0));
  let scale = vec2<f32>(0.5, -0.5);
  let a = clamp(vec2<i32>((ray * scale + 0.5) * vec2<f32>(dims)), vec2<i32>(0), dims - vec2<i32>(1));
  let b = clamp(vec2<i32>((xy * scale + 0.5) * vec2<f32>(dims)), vec2<i32>(0), dims - vec2<i32>(1));
  let z = curve.y / (min(textureLoad(depth, a, 0), textureLoad(depth, b, 0)) + curve.x);
  var turn = smoothstep(0.44, 0.72, z);
  // The camera-attached model spans several depths. Within its usual lower
  // central footprint keep its far end as steady as its near end. Cover the
  // filtered outline at both endpoints so a pan cannot drag it onto the wall.
  if (guard > 0.5 && min(ray.y, xy.y) < 0.2 && min(abs(ray.x),abs(xy.x)) < 0.65) {
    let limit = dims - vec2<i32>(1);
    var front = z;
    for (var i = 0; i < 4; i++) {
      let offset = vec2<i32>(select(-2, 2, (i & 1) != 0), select(-2, 2, (i & 2) != 0));
      let da = textureLoad(depth, clamp(a + offset, vec2<i32>(0), limit), 0);
      let db = textureLoad(depth, clamp(b + offset, vec2<i32>(0), limit), 0);
      front = min(front, curve.y / (min(da, db) + curve.x));
    }
    let side = smoothstep(0.46, 0.65, min(abs(ray.x), abs(xy.x)));
    let top = smoothstep(0.02, 0.2, min(ray.y, xy.y));
    turn = mix(smoothstep(0.98, 1.18, front), turn, max(side, top));
  }
  // Invert the radial cubic. The normal blit will apply the forward lens to this UV.
  let r = length(xy * vec2<f32>(aspect, 1.0));
  var t = r;
  for (var i = 0; i < 3; i++) {
    t -= (t * (1.0 + k * t * t) - r * edge) / (1.0 + 3.0 * k * t * t);
  }
  let oldUV = 0.5 + 0.5 * xy * (edge / (1.0 + k * t * t));
  return mix(coord, oldUV, turn);
}`;
