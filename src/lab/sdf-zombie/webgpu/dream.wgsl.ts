// src/lab/sdf-zombie/webgpu/dream.wgsl.ts
//
// Reproject SD onto moving flesh and stationary surfaces using the camera and pose from capture.

import { MAX_REGIONS } from './dream-motion';

export const DREAM_W = 448;
export const DREAM_H = 336;

// Instantiate the same visibility test for each independently posed camera.
function lookup(name: string, pose: string, pixels: string, image: string) {
  return /* wgsl */ `
fn ${name}(worldPoint: vec3f, region: i32) -> vec4f {
  var point = worldPoint;
  var slot = 0u;
  if (region >= 0) {
    let part = ${pose}.regions[region];
    if (part.saved.w < 0.0) { return vec4f(0); }
    slot = u32(part.saved.w);
    let d = point - part.current.xyz;
    let q = part.rotation;
    point = part.saved.xyz + d + 2.0 * cross(q.xyz, cross(q.xyz,d) + q.w * d);
  }
  let old = ${pose}.savedVP * vec4f(point, 1);
  if (old.w <= 0.0 || old.z < 0.0 || old.z > old.w) { return vec4f(0); }
  let st = old.xy / old.w * vec2f(0.5,-0.5) + 0.5;
  let edge = min(st, 1.0-st);
  if (min(edge.x,edge.y) <= 0.0) { return vec4f(0); }
  let at = min(vec2u(st * vec2f(size)), size - 1u);
  let saved = ${pixels}[at.y * size.x + at.x];
  let tag = saved.rgba >> 24u;
  // Live history matches the actor. Reusable paint requires the same limb too.
  if (select(tag & 15u, tag, slot > 15u) != slot) { return vec4f(0); }
  let mismatch = abs(old.w * saved.inverseDistance - 1.0);
  let visibility = (1.0 - smoothstep(0.035, 0.12, mismatch)) *
                   smoothstep(0.0, 0.018, min(edge.x,edge.y));
  let c = textureSampleLevel(${image}, linearFilter, st, 0.0);
  if (slot > 15u) {
    // Undo filtering against transparent padding at the cutout edge.
    return vec4f(c.rgb / max(c.a, 0.001), visibility * c.a);
  }
  return vec4f(c.rgb, visibility);
}`;

}

const shared = /* wgsl */ `
struct Pixel { rgba: u32, inverseDistance: f32 }
struct Region { current: vec4f, saved: vec4f, rotation: vec4f }
struct Frame {
  worldFromClip: mat4x4f, savedVP: mat4x4f,
  amount: f32, count: f32, clip: vec2f,
  regions: array<Region, ${MAX_REGIONS}>
}
const size = vec2u(${DREAM_W}, ${DREAM_H});
@group(0) @binding(0) var depth: texture_depth_2d;
@group(0) @binding(3) var<uniform> frame: Frame;
@group(0) @binding(5) var flesh: texture_2d<f32>;
@group(0) @binding(6) var painted: texture_2d<f32>;
@group(0) @binding(7) var<storage, read> source: array<Pixel>;
@group(0) @binding(8) var<uniform> latest: Frame;
@group(0) @binding(4) var linearFilter: sampler;

${lookup('newest', 'latest', 'source', 'painted')}

fn positionAt(uv: vec2f, z: f32) -> vec3f {
  let h = frame.worldFromClip * vec4f(uv * vec2f(2,-2) + vec2f(-1,1), z, 1);
  return h.xyz / h.w;
}

// Only the SDF surface can borrow an actor's motion. The proximity test alone
// would move nearby walls, and the march can be lower resolution than the world.
fn regionAt(uv: vec2f, z: f32, worldPoint: vec3f) -> i32 {
  if (frame.count == 0.0) { return -1; }
  let at = vec2i(uv * vec2f(textureDimensions(flesh)));
  let hit = textureLoad(flesh, at, 0).a;
  if (hit >= 1.0 || abs(hit-z) > abs(z+frame.clip.x)*0.10) { return -1; }
  var best = 1.0;
  var chosen = -1;
  for (var i = 0; i < i32(frame.count); i++) {
    let sphere = frame.regions[i].current;
    let d = worldPoint - sphere.xyz;
    let cost = dot(d,d) / (sphere.w * sphere.w);
    if (cost < best) { best = cost; chosen = i; }
  }
  return chosen;
}
`;

export const DREAM_CAPTURE = shared + /* wgsl */ `
@group(0) @binding(1) var world: texture_2d<f32>;
@group(0) @binding(2) var<storage, read_write> pixels: array<Pixel>;

@compute @workgroup_size(8,8)
fn capture(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= size)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(size);
  let at = vec2i(uv * vec2f(textureDimensions(world)));
  var c = clamp(textureLoad(world, at, 0).rgb, vec3f(0), vec3f(1));
  let z = textureLoad(depth, at, 0);
  let inverseDistance = (z + frame.clip.x) / frame.clip.y;
  let point = positionAt(uv, z);
  let region = regionAt(uv, z, point);
  // Keep geometry, actor tags and lighting cues from this capture. Echo borrows
  // a little color only where the last painting actually saw this surface.
  if (latest.amount > 0.0) {
    let history = newest(point, region);
    c = mix(c, history.rgb, latest.amount * history.a);
  }
  let srgb = select(1.055 * pow(c, vec3f(1.0/2.4)) - 0.055, 12.92 * c, c < vec3f(0.0031308));
  var slot = 0u;
  if (region >= 0) { slot = u32(frame.regions[region].saved.w); }
  // The worker consumes only RGB. Use the remaining byte for a capture-local actor ID.
  let tagged = pack4x8unorm(vec4f(srgb,0)) | (slot << 24u);
  pixels[id.y * size.x + id.x] = Pixel(tagged, inverseDistance);
}`;

export const DREAM_WARP = shared + /* wgsl */ `
@group(0) @binding(1) var olderPaint: texture_2d<f32>;
@group(0) @binding(2) var<storage, read> olderSource: array<Pixel>;

${lookup('older', 'frame', 'olderSource', 'olderPaint')}

@vertex fn triangle(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0, 0, 1);
}

fn reproject(p: vec4f) -> vec4f {
  let uv = p.xy / vec2f(textureDimensions(depth));
  let z = textureLoad(depth, vec2i(p.xy), 0);
  let point = positionAt(uv, z);
  let region = regionAt(uv, z, point);
  let b = newest(point, region);
  let t = latest.amount;
  if (t >= 1.0) { return vec4f(b.rgb, b.a * frame.amount); }
  let a = older(point, region);
  // Premultiply by confidence before interpolating. A missing projection
  // contributes native shading, never a stale face or an opaque black pixel.
  let weights = vec2f((1.0-t) * a.a, t * b.a);
  let coverage = weights.x + weights.y;
  let c = (weights.x * a.rgb + weights.y * b.rgb) / max(coverage, 0.00001);
  return vec4f(c, coverage * frame.amount);
}

@fragment fn warp(@builtin(position) p: vec4f) -> @location(0) vec4f {
  return reproject(p);
}

@group(0) @binding(9) var liveDepth: texture_depth_2d;
@group(0) @binding(10) var empty: texture_2d<f32>;
@group(0) @binding(11) var live: texture_2d<f32>;

@fragment fn roomWarp(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let at = vec2i(p.xy);
  let wall = textureLoad(depth, at, 0);
  let front = textureLoad(liveDepth, at, 0);
  // Keep the actual foreground, including mesh gear and exposed bone.
  if (front < wall - max(0.000001, abs(wall + frame.clip.x) * 0.001)) {
    return vec4f(0);
  }
  let paint = reproject(p);
  // Compare identical wall pixels in linear light. Transfer current shadow
  // attenuation to the painting only. Native fallback already has the shadow.
  let luma = vec3f(0.2126, 0.7152, 0.0722);
  let lit = dot(textureLoad(empty, at, 0).rgb, luma);
  let shaded = dot(textureLoad(live, at, 0).rgb, luma);
  let transmission = clamp((shaded + 0.001) / (lit + 0.001), 0.0, 1.0);
  return vec4f(paint.rgb * transmission, paint.a);
}`;

// Upsample each completed painting once, before the warp's fractional lookups.
// Cubic reconstruction in display space, with a small limit on ringing at rims.
export const DREAM_UPSCALE = /* wgsl */ `
@group(0) @binding(0) var image: texture_2d<f32>;
@group(0) @binding(1) var outputImage: texture_storage_2d<rgba8unorm, write>;

fn cubic(t: f32) -> vec4f {
  let u = 1.0 - t;
  let a = -0.85;
  return vec4f(a*t*u*u, 1.0-(a+3.0)*t*t+(a+2.0)*t*t*t,
               1.0-(a+3.0)*u*u+(a+2.0)*u*u*u, a*u*t*t);
}

@compute @workgroup_size(8,8)
fn upscale(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= textureDimensions(outputImage))) { return; }
  let pos = (vec2f(id.xy) + 0.5) * 0.5 - 0.5;
  let base = vec2i(floor(pos));
  let last = vec2i(textureDimensions(image)) - 1;
  let wx = cubic(fract(pos.x));
  let wy = cubic(fract(pos.y));
  var lo = vec3f(1);
  var hi = vec3f(0);
  var sum = vec3f(0);
  for (var y = 0; y < 4; y++) {
    for (var x = 0; x < 4; x++) {
      let at = clamp(base + vec2i(x,y) - 1, vec2i(0), last);
      let c = textureLoad(image, at, 0).rgb;
      sum += wx[x] * wy[y] * c;
      if (x > 0 && x < 3 && y > 0 && y < 3) {
        lo = min(lo, c);
        hi = max(hi, c);
      }
    }
  }
  textureStore(outputImage, id.xy, vec4f(clamp(sum, lo - 0.025, hi + 0.025), 1));
}`;
