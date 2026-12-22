// src/lab/sdf-zombie/webgpu/dream.wgsl.ts
//
// Reproject SD onto moving flesh and stationary surfaces using the camera and pose from capture.

import { RELIGHT_NETWORK } from './dream-relight.wgsl';
import { MAX_ACTORS, MAX_DREAM_WOUNDS, MAX_REGIONS } from './dream-motion';

export const DREAM_W = 448;
export const DREAM_H = 336;

// Instantiate the same visibility test for each independently posed camera.
function lookup(name: string, pose: string, pixels: string, image: string, crowd = false) {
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
  ${crowd ? `
  if (slot == 0u) { return vec4f(0); }
  let layer = (slot & 15u) - 1u;
  let capture = projections[layer];
  let grid = vec2u(capture.grid.xy);
  let old = capture.vp * vec4f(point, 1);
  // Each restored look has local actor 1, regardless of array layer.
  slot = (slot & 240u) | 1u;` : `
  let grid = size;
  let old = ${pose}.savedVP * vec4f(point, 1);`}
  if (old.w <= 0.0 || old.z < 0.0 || old.z > old.w) { return vec4f(0); }
  let st = old.xy / old.w * vec2f(0.5,-0.5) + 0.5;
  let edge = min(st, 1.0-st);
  if (min(edge.x,edge.y) <= 0.0) { return vec4f(0); }
  let at = min(vec2u(st * vec2f(grid)), grid - 1u);
  let saved = ${pixels}[${crowd ? 'u32(capture.grid.z) + ' : ''}at.y * grid.x + at.x];
  let tag = saved.rgba >> 24u;
  // Articulated limbs and reusable paint also require a matching region.
  if (select(tag & 15u, tag, slot > 15u) != slot) { return vec4f(0); }
  let mismatch = abs(old.w * saved.inverseDistance - 1.0);
  // Relative depth tolerance alone lets a distant actor's front leak
  // through its back. Fade to the rest-space skin over a few centimetres.
  let onBody = region >= 0 && ${pose}.regions[region].axis.w > 0.0;
  let gap = abs(old.w - 1.0 / max(saved.inverseDistance, 1e-6));
  let visibility = (1.0 - select(smoothstep(0.035, 0.12, mismatch), smoothstep(0.018, 0.065, gap), onBody)) *
                   smoothstep(0.0, 0.018, min(edge.x,edge.y));
  ${crowd ? `
  let uv = st * capture.grid.xy * capture.grid.w / vec2f(textureDimensions(painted));
  let c = textureSampleLevel(painted, linearFilter, uv, layer, 0.0);` : `
  let c = textureSampleLevel(${image}, linearFilter, st, 0.0);`}
  if (slot > 15u) {
    // Undo filtering against transparent padding at the cutout edge.
    return vec4f(c.rgb / max(c.a, 0.001), visibility * c.a);
  }
  return vec4f(c.rgb, visibility);
}`;

}

const shared = (width: number, height: number, crowd = false) => /* wgsl */ `
struct Pixel { rgba: u32, inverseDistance: f32 }
struct Region { current: vec4f, saved: vec4f, rotation: vec4f, axis: vec4f }
struct DreamWound { centerRadius: vec4f, halfAxis: vec4f }
struct Frame {
  worldFromClip: mat4x4f, savedVP: mat4x4f,
  amount: f32, count: f32, clip: vec2f,
  regions: array<Region, ${MAX_REGIONS}>,
  woundRanges: array<vec4f, ${MAX_REGIONS}>,
  wounds: array<DreamWound, ${MAX_DREAM_WOUNDS}>,
  spotPos: vec3f, darkening: f32, spotAxis: vec3f, brightening: f32,
  spotColor: vec3f, contrast: f32, spotCfg: vec4f,
  curve: vec4f, // shadow gain, midpoint, highlight gain, edge contrast
  trim: vec4f,  // direct multiplier, room fill, wet shine, blood
  bloodGain: f32, // red response, independent of wet highlights
  hybrid: f32, // preserve the capture in the bright part of the live beam
  sourceEye: vec4f // camera at generation, neural enabled
}
const size = vec2u(${width}, ${height});
@group(0) @binding(0) var depth: texture_depth_2d;
@group(0) @binding(3) var<uniform> frame: Frame;
@group(0) @binding(5) var flesh: texture_2d<f32>;
@group(0) @binding(6) var painted: ${crowd ? 'texture_2d_array' : 'texture_2d'}<f32>;
${crowd ? `
struct Projection { vp: mat4x4f, eye: vec4f, grid: vec4f }
@group(0) @binding(12) var<uniform> projections: array<Projection, ${MAX_ACTORS}>;
` : ''}
@group(0) @binding(7) var<storage, read> source: array<Pixel>;
@group(0) @binding(8) var<uniform> latest: Frame;
@group(0) @binding(4) var linearFilter: sampler;

${lookup('newest', 'latest', 'source', 'painted', crowd)}

fn positionAt(uv: vec2f, z: f32) -> vec3f {
  let h = frame.worldFromClip * vec4f(uv * vec2f(2,-2) + vec2f(-1,1), z, 1);
  return h.xyz / h.w;
}

// Only the SDF surface can borrow an actor's motion. The proximity test alone
// would move nearby walls, and the march can be lower resolution than the world.
fn visibleBody(uv: vec2f, z: f32) -> bool {
  let at = vec2i(uv * vec2f(textureDimensions(flesh)));
  let hit = textureLoad(flesh, at, 0).a;
  return hit < 1.0 && abs(hit-z) <= abs(z+frame.clip.x)*0.10;
}

fn nearestRegion(worldPoint: vec3f) -> i32 {
  var best = 1.0;
  var chosen = -1;
  for (var i = 0; i < i32(frame.count); i++) {
    let sphere = frame.regions[i].current;
    let axis = frame.regions[i].axis.xyz;
    let offset = worldPoint - sphere.xyz;
    let d = offset - axis * clamp(dot(offset,axis) / max(dot(axis,axis),1e-8), -1.0, 1.0);
    let cost = dot(d,d) / (sphere.w * sphere.w);
    if (cost < best) { best = cost; chosen = i; }
  }
  return chosen;
}

fn regionAt(uv: vec2f, z: f32, worldPoint: vec3f) -> i32 {
  if (frame.count == 0.0 || !visibleBody(uv, z)) { return -1; }
  return nearestRegion(worldPoint);
}
`;

export const dreamCapture = (w: number, h: number) => shared(w, h) + /* wgsl */ `
@group(0) @binding(1) var world: texture_2d<f32>;
@group(0) @binding(2) var<storage, read_write> pixels: array<Pixel>;

@compute @workgroup_size(8,8)
fn capture(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
  // All live capture sizes are multiples of eight. An extra dispatch can
  // sample more of this same frame without changing the history lookup.
  let captureSize = groups.xy * 8u;
  let uv = (vec2f(id.xy) + 0.5) / vec2f(captureSize);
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
  pixels[id.y * captureSize.x + id.x] = Pixel(tagged, inverseDistance);
}`;

export const dreamWarp = (w: number, h: number, subjectOnly: boolean, crowd = false) => shared(w, h, crowd) + /* wgsl */ `
@group(0) @binding(1) var olderPaint: texture_2d<f32>;
@group(0) @binding(2) var<storage, read> olderSource: array<Pixel>;

${lookup('older', 'frame', 'olderSource', 'olderPaint')}

@vertex fn triangle(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0, 0, 1);
}

// Depth rejection misses shallow craters and the roots of raised lips.
// Reveal the live material there, feathering into paint on intact skin.
fn skinCoverage(point: vec3f, region: i32) -> f32 {
  if (region < 0) { return 1.0; }
  let span = vec2u(frame.woundRanges[region].xy);
  var weight = 1.0;
  for (var i = span.x; i < span.y; i++) {
    let wound = frame.wounds[i];
    let axis = wound.halfAxis.xyz;
    let delta = point - wound.centerRadius.xyz;
    let d = delta - axis * clamp(dot(delta, axis) / max(dot(axis, axis), 1e-8), -1.0, 1.0);
    let r = wound.centerRadius.w;
    let d2 = dot(d, d);
    if (d2 <= r*r) { return 0.0; }
    weight = min(weight, smoothstep(r*r, 1.96*r*r, d2));
  }
  return weight;
}

fn surfacePaint(point: vec3f, region: i32) -> vec4f {
  let amount = skinCoverage(point, region);
  if (amount <= 0.0) { return vec4f(0); }
  let b = newest(point, region);
  ${crowd ? 'return vec4f(b.rgb, b.a * amount);' : `
  let t = latest.amount;
  if (t >= 1.0) { return vec4f(b.rgb, b.a * amount); }
  let a = older(point, region);
  // Premultiply by confidence before interpolating. A missing projection
  // contributes native shading, never a stale face or an opaque black pixel.
  let weights = vec2f((1.0-t) * a.a, t * b.a);
  let coverage = weights.x + weights.y;
  let c = (weights.x * a.rgb + weights.y * b.rgb) / max(coverage, 0.00001);
  return vec4f(c, coverage * amount);`}
}

fn reproject(p: vec4f, skinOnly: bool) -> vec4f {
  let uv = p.xy / vec2f(textureDimensions(depth));
  let z = textureLoad(depth, vec2i(p.xy), 0);
  let point = positionAt(uv, z);
  let region = regionAt(uv, z, point);
  ${subjectOnly ? 'if (region < 0) { return vec4f(0); }' : ''}
  if (skinOnly && region < 0) { return vec4f(0); }
  let paint = surfacePaint(point, region);
  return vec4f(paint.rgb, paint.a * frame.amount);
}

@fragment fn warp(@builtin(position) p: vec4f) -> @location(0) vec4f {
  return reproject(p, false);
}

@group(0) @binding(9) var live: texture_2d<f32>;
@group(0) @binding(10) var liveDepth: texture_depth_2d;
@group(0) @binding(11) var empty: texture_2d<f32>;

@fragment fn spriteWarp(@builtin(position) p: vec4f) -> @location(0) vec4f {
  return reproject(p, true);
}

// Pick the shorter depth difference on each axis. A silhouette must not
// borrow a tangent from the wall behind it. Two pixels span the upscale grid.
fn lightPoint(pixel: vec2i) -> vec3f {
  let dims = textureDimensions(depth);
  let at = clamp(pixel, vec2i(0), vec2i(dims)-1);
  return positionAt((vec2f(at)+0.5)/vec2f(dims), textureLoad(depth, at, 0));
}
fn tangentAt(at: vec2i, step: vec2i, point: vec3f) -> vec3f {
  let a = point - lightPoint(at-step);
  let b = lightPoint(at+step) - point;
  return select(b, a, dot(a,a) < dot(b,b));
}

// Estimate blood from the captured pigment, before the beam or room tint.
// Require both saturation and enough red signal to reject dark socket noise.
fn bloodMask(rgb: vec3f) -> f32 {
  let other = max(rgb.g, rgb.b);
  return smoothstep(0.025, 0.125, rgb.r) * smoothstep(0.46, 0.84, (rgb.r-other)/max(rgb.r, 0.001));
}

fn bloodHeight(rgb: vec3f) -> f32 {
  return bloodMask(rgb) * (0.42 + 0.58*sqrt(rgb.r));
}

fn nearbyHeight(point: vec3f, region: i32, center: f32) -> f32 {
  // Reproject in the same body segment. Do not make a ridge where a
  // neighboring sample belongs to another limb or is outside the take.
  let tap = newest(point, region);
  return mix(center, bloodHeight(tap.rgb), tap.a);
}

${RELIGHT_NETWORK}

// Rotate the original camera back into the current pose with the inverse
// of the paint lookup. Do this per limb so the source light travels with it.
fn sourceRay(point: vec3f, region: i32) -> vec3f {
  let part = latest.regions[region];
  let d = ${crowd ? 'projections[(u32(part.saved.w) & 15u) - 1u].eye' : 'frame.sourceEye'}.xyz - part.saved.xyz;
  let q = vec4f(-part.rotation.xyz, part.rotation.w);
  return part.current.xyz - point + d + 2.0 * cross(q.xyz, cross(q.xyz,d) + q.w*d);
}

@fragment fn litWarp(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let at = vec2i(p.xy);
  let uv = p.xy / vec2f(textureDimensions(depth));
  let z = textureLoad(depth, at, 0);
  if (frame.count == 0.0 || !visibleBody(uv, z)) { return vec4f(0); }
  let point = positionAt(uv, z);
  let cfg = frame.spotCfg;
  let ray = point - frame.spotPos.xyz;
  let dist = max(length(ray), 1e-4);
  let incoming = ray / dist;
  // Same inner/outer cosines and squared falloff as the forward body pass.
  // The 1e-4 dungeon sentinel means the flashlight is actually switched off.
  let cone = saturate((dot(incoming, frame.spotAxis.xyz) - cfg.z) / max(cfg.y-cfg.z, 1e-4));
  let reach = saturate(1.0 - dist / max(cfg.w, 1e-4));
  let beam = cone*cone * reach*reach * max(cfg.x - 1e-4, 0.0);
  let luma = vec3f(0.2126,0.7152,0.0722);
  let native = max(textureLoad(live, at, 0).rgb, vec3f(0));
  let energy = dot(native, luma);
  // Keep a dim, tinted bounce from the room. Avoid copying the base
  // zombie's face into the roll or giving white paint a self-lit floor.
  let ambient = select(1.0, frame.trim.y, frame.contrast > 0.5);
  let fill = ambient * (energy * vec3f(0.085,0.095,0.115) + 0.065*native) / (1.0 + 1.5*energy);
  // Exposed sides and wound interiors use the live material. Match its
  // exposure to the darkened paint without overwriting its color or detail.
  let fallback = native * mix(0.092 * ambient, 1.0, smoothstep(0.0, 0.52, beam));
  // Toes can extend past the shin region and still be visible SDF flesh.
  let region = nearestRegion(point);
  if (region < 0) { return vec4f(fallback, frame.amount); }
  let paint = surfacePaint(point, region);
  if (paint.a <= 0.0) { return vec4f(fallback, frame.amount); }
  let dx = tangentAt(at, vec2i(2,0), point);
  let dy = tangentAt(at, vec2i(0,2), point);
  let n = cross(dy, dx);
  let facing = saturate(abs(dot(n, incoming)) / max(length(n), 1e-10));
  // Broad diffuse shape from the posed surface, with the game's own
  // normal-mapped shading breaking up a tighter wet highlight.
  let detail = smoothstep(0.025, 0.65, energy);
  let diffuse = (0.36 + 0.64*facing) * (0.85 + 0.48*detail);
  let brightness = dot(paint.rgb, luma);
  var gain = 0.91 + 0.19 / (0.19 + brightness);
  var gloss = smoothstep(0.02, 0.42, brightness);
  if (frame.contrast > 0.5) {
    // Shape one luminance gain, keeping the hue of the original roll.
    // In the penumbra pale ridges catch light before the darker tissue.
    // A saturated red cheek reads darker than neutral skin at equal peak
    // intensity. Include the strongest channel so reds keep their texture.
    let peak = max(paint.r, max(paint.g, paint.b));
    let tone = sqrt(saturate(mix(brightness, peak, 0.40)));
    let pale = smoothstep(frame.curve.y - 0.245, frame.curve.y + 0.245, tone);
    let shoulder = smoothstep(0.79, 1.0, tone);
    let fringe = 1.0 - smoothstep(0.0, 0.72, beam);
    gain = (mix(frame.curve.x, frame.curve.z, pale) - 0.22*shoulder)
         * mix(1.0, mix(0.72, 1.16, pale), fringe * frame.curve.w);
    gloss = frame.trim.z * smoothstep(0.12, 0.54, brightness) * (1.0 - 0.75*shoulder);
  }
  let wet = pow(facing, 18.0) * detail * gloss;
  let exposure = select(1.0, frame.trim.x, frame.contrast > 0.5);
  var base = paint.rgb * gain * diffuse;
  let neural = frame.sourceEye.w > 0.5;
  let activeGain = max(frame.darkening, frame.brightening);
  if (neural && activeGain == 0.0) {
    // Neutral paint keeps the flashlight, grade and wet reflections.
    base = mix(base, paint.rgb * gain, latest.amount);
  }
  if (neural && activeGain > 0.0 && beam > 0.001 && dot(n,n) > 1e-18 && latest.regions[region].saved.w > 0.0) {
    let original = sourceRay(point, region);
    let distance = max(length(original), 1e-4);
    let view = positionAt(uv, 0.0) - point;
    let outward = normalize(select(-n, n, dot(n, view) > 0.0));
    let front = saturate(1.0 - distance / max(cfg.w, 1e-4));
    let power = min(beam / max(front*front, 0.001), 1.5);
    let predicted = relightGain(paint.rgb, outward, original/distance, -incoming, power);
    // The prediction includes relative beam power. Exaggerate only its
    // residual in stops, so the shared flashlight falloff is applied once.
    let reference = max(power, 0.12);
    // Split by direction of the learned change, independent of skin tone.
    let strength = select(frame.darkening, frame.brightening, predicted >= reference);
    var boosted = predicted;
    if (strength > 1.0) {
      let stops = log2(predicted / reference) * (strength - 1.0);
      boosted *= exp2(clamp(stops, -3.0, 2.0));
    }
    let adapted = saturate(paint.rgb * boosted) * (gain / reference);
    let response = mix(paint.rgb * gain, adapted, min(strength, 1.0));
    base = mix(base, response, latest.amount);
  }
  var baked = paint.rgb;
  if (frame.contrast > 0.5 && frame.bloodGain != 1.0) {
    // Select pigment before relighting. Use a lower floor than the bump mask
    // so dark dried blood responds too. Roll off smoothly toward peak red.
    let saturation = (paint.r - max(paint.g, paint.b)) / max(paint.r, 0.001);
    let red = smoothstep(0.46, 0.84, saturation) * smoothstep(0.004, 0.05, paint.r);
    let r = saturate(vec2f(base.r, baked.r));
    let lifted = r * frame.bloodGain / (1.0 + r * (frame.bloodGain - 1.0));
    let adjustment = (lifted - r) * red * latest.amount;
    base.r += adjustment.x;
    baked.r += adjustment.y;
  }
  var material = base + 0.075*wet;
  var reflection = vec3f(0);
  let blood = frame.trim.w * bloodMask(paint.rgb) * latest.amount;
  if (frame.contrast > 0.5 && beam > 0.0 && blood > 0.001 && dot(n,n) > 1e-18) {
    // Derive a shallow bump in the posed tangent plane from the baked red
    // pattern. Sample a fixed distance on the surface, independent of zoom.
    let tx = normalize(dx);
    let normal = normalize(n);
    let ty = normalize(cross(tx, normal));
    let center = bloodHeight(paint.rgb);
    let stepX = tx * 0.008;
    let stepY = ty * 0.008;
    let dhx = nearbyHeight(point+stepX, region, center) - nearbyHeight(point-stepX, region, center);
    let dhy = nearbyHeight(point+stepY, region, center) - nearbyHeight(point-stepY, region, center);
    let view = normalize(positionAt(uv, 0.0) - point);
    let outward = select(-normal, normal, dot(normal, view) > 0.0);
    let bumped = normalize(outward - 0.38*(tx*dhx + ty*dhy));
    let facingWet = saturate(dot(bumped, -incoming));
    let halfDir = normalize(view - incoming);
    let nh = saturate(dot(bumped, halfDir));
    let glint = 0.075*pow(nh, 16.0) + 0.45*pow(nh, 76.0);
    let film = min(blood, 1.0);
    material *= 1.0 + film*(0.52*(facingWet-facing) - 0.10);
    reflection = vec3f(1.0,0.88,0.83) * (blood * glint * facingWet);
    material += reflection;
  }
  let light = exposure * frame.spotColor * min(beam, 1.6);
  var relit = paint.rgb * fill + light * material;
  if (frame.hybrid > 0.5) {
    // A front-lit roll already contains diffuse light. Keep that photograph
    // in the beam core and add only the moving reflection on wet pigment.
    // Screen the glint into available headroom to preserve bright detail.
    let highlight = saturate(light * reflection) * (1.0 - baked);
    relit = mix(relit, baked + highlight, smoothstep(0.12, 0.64, beam));
  }
  return vec4f(mix(fallback, relit, paint.a), frame.amount);
}

@fragment fn roomWarp(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let at = vec2i(p.xy);
  let wall = textureLoad(depth, at, 0);
  let front = textureLoad(liveDepth, at, 0);
  // Keep the actual foreground, including mesh gear and exposed bone.
  if (front < wall - max(0.000001, abs(wall + frame.clip.x) * 0.001)) {
    return vec4f(0);
  }
  let paint = reproject(p, false);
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
