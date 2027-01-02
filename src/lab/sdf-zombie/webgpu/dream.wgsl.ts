// src/lab/sdf-zombie/webgpu/dream.wgsl.ts
//
// Reproject SD onto moving flesh and stationary surfaces using the camera and pose from capture.

import { SOLDIER_ARMS } from './dream-arm.wgsl';
import { HUSK_HIDE, HUSK_SURFACE } from './dream-husk.wgsl';
import { RELIGHT_NETWORK } from './dream-relight.wgsl';
import { IRON_NECK_KIND, MAX_ACTORS, MAX_DREAM_WOUNDS, MAX_REGIONS } from './dream-motion';

export const DREAM_W = 448;
export const DREAM_H = 336;

// Instantiate the same visibility test for each independently posed camera.
function lookup(name: string, pose: string, pixels: string, image: string, crowd = false) {
  return /* wgsl */ `
fn ${name}(worldPoint: vec3f, region: i32, edgeGuard: f32) -> vec4f {
  var point = worldPoint;
  var slot = 0u;
  var collar = false;
  var ironNeck = false;
  var shoulder = false;
  if (region >= 0) {
    let part = ${pose}.regions[region];
    if (part.saved.w < 0.0) { return vec4f(0); }
    slot = u32(part.saved.w);
    // A Mauler's brow and neck can cross each other's capture tags.
    let limb = slot >> 4u;
    ironNeck = part.axis.w == ${IRON_NECK_KIND};
    collar = (ironNeck || part.axis.w == 1.5) && (limb == 1u || limb == 2u);
    shoulder = part.axis.w == 1.5 && (limb == 3u || limb == 5u);
    ${crowd ? 'if (collar) { point = maulerSurface(worldPoint,region).rest; } else' : ''} {
      let d = point - part.current.xyz;
      let q = part.rotation;
      point = part.saved.xyz + d + 2.0 * cross(q.xyz, cross(q.xyz,d) + q.w * d);
    }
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
  ${name === 'newest' ? `
  var sampleUV = st;
  if (region >= 0 && latest.regions[region].axis.w == 3.0 && rig.mouth.w > 0.0) {
    let rect = rig.eyeRect;
    let uv = (st-rect.xy)/rect.zw;
    sampleUV += (expressionUV(uv)-uv)*rect.zw;
  } else if (region >= 0 && latest.woundRanges[region].z >= 2.0) {
    let jaw = latest.jaws[u32(latest.woundRanges[region].z)-2u];
    let uv = (st-jaw.rect.xy)/jaw.rect.zw;
    sampleUV += zombieOffset(uv,jaw.motion.xyz)*jaw.rect.zw;
  }` : 'let sampleUV = st;'}
  let at = min(vec2u(st * vec2f(grid)), grid - 1u);
  let saved = ${pixels}[${crowd ? 'u32(capture.grid.z) + ' : ''}at.y * grid.x + at.x];
  let tag = saved.rgba >> 24u;
  // Articulated limbs and reusable paint also require a matching region.
  // The saved tag changes abruptly at Husk's shoulder caps. Let the two
  // projections overlap there, still depth-tested. Never borrow a fist.
  let sourcePart = tag >> 4u;
  let onCollar = sourcePart == 1u || sourcePart == 2u;
  let onShoulder = sourcePart == 3u || sourcePart == 5u;
  let overlap = (slot & 15u) == (tag & 15u) &&
    ((collar && (onCollar || (!ironNeck && onShoulder))) || (shoulder && onCollar));
  if (select(tag & 15u, tag, slot > 15u) != slot && !overlap) { return vec4f(0); }
  let mismatch = abs(old.w * saved.inverseDistance - 1.0);
  // Relative depth tolerance alone lets a distant actor's front leak
  // through its back. Fade to the rest-space skin over a few centimetres.
  let onBody = region >= 0 && ${pose}.regions[region].axis.w > 0.0;
  let gap = abs(old.w - 1.0 / max(saved.inverseDistance, 1e-6));
  // At a large portrait wound's edge only the original outer skin may keep its paint.
  let intact = 1.0 - edgeGuard * smoothstep(.003, .011, gap);
  // Husk's sunken orbit and recessed jaw differ from the capture by up to
  // seven cm. Use the same tolerance on either side of the moving
  // head/chest boundary. Wounds and the back still fail the depth test.
  let fade = select(vec2f(0.018, 0.065), vec2f(0.073, 0.118), collar);
  let visibility = intact * (1.0 - select(smoothstep(0.035, 0.12, mismatch), smoothstep(fade.x, fade.y, gap), onBody)) *
                   smoothstep(0.0, 0.018, min(edge.x,edge.y));
  ${crowd ? `
  let uv = sampleUV * capture.grid.xy * capture.grid.w / vec2f(textureDimensions(painted));
  let c = textureSampleLevel(painted, linearFilter, uv, layer, 0.0);` : `
  let c = textureSampleLevel(${image}, linearFilter, sampleUV, 0.0);`}
  if (slot > 15u) {
    // Undo filtering against transparent padding at the cutout edge.
    var pigment = c.rgb / max(c.a, 0.001);
    ${name === 'newest' ? `
    // The portrait uses the same projected point, depth, head tag and
    // wound coverage as the body. Keep its own full-resolution color.
    let rect = ${crowd ? 'capture' : 'latest'}.faceRect;
    if (region >= 0 && rect.z > 0.0 && latest.woundRanges[region].z > 0.0) {
      let faceUV = (sampleUV - rect.xy) / rect.zw;
      // Same vertical FOV at capture and replay. Pick a footprint from the
      // ratio of distances rather than discontinuous screen-space derivatives.
      let eye = frame.worldFromClip[2];
      let distanceRatio = distance(worldPoint, eye.xyz / eye.w) / old.w;
      let footprint = f32(textureDimensions(faceDetail).y) * distanceRatio /
                      (rect.w * f32(textureDimensions(depth).y));
      let lod = max(0.0, log2(max(1.0, footprint))-0.45);
      // Reduce aliasing and light leaking through clenched teeth when
      // several rows of the original portrait fold into a single lip.
      let lip = abs(faceUV-rig.mouth.xy);
      let fold = (1.0-rig.soldierSkin.y)*smoothstep(.014,.048,rig.mouth.z)
        * (1.0-smoothstep(rig.mouth.z-.008,rig.mouth.z+.008,lip.y))
        * (1.0-smoothstep(.72,1.23,lip.x/max(.001,rig.mouth.w)))
        * (1.0-.78*rig.expression.x-rig.expression.y);
      let face = textureSampleLevel(faceDetail, linearFilter, faceUV, ${crowd ? 'layer, ' : ''}lod+1.55*fold);
      var color = face.rgb;
      if (rig.soldierSkin.y > 0.0 && rig.soldierSkin.z > 0.0) {
        color = decayedPigment(color,faceUV);
      }
      pigment = mix(pigment, color*(1.0-.86*fold), face.a);
    }
    if (region >= 0 && latest.regions[region].axis.w == 3.0 && rig.mouth.w > 0.0) {
      let uv = (st-rig.eyeRect.xy)/rig.eyeRect.zw;
      pigment = restingLips(pigment,uv);
      if (rig.expression.x > 0.0) { pigment = snarlPigment(pigment,uv); }
    }` : ''}
    return vec4f(pigment, visibility * c.a);
  }
  return vec4f(c.rgb, visibility);
}`;

}

const shared = (width: number, height: number, crowd = false) => /* wgsl */ `
struct Pixel { rgba: u32, inverseDistance: f32 }
struct Region { current: vec4f, saved: vec4f, rotation: vec4f, axis: vec4f }
struct DreamWound { centerRadius: vec4f, halfAxis: vec4f }
struct Pupil { centerRegion: vec4f, inverse: vec4f }
struct Jaw { rect: vec4f, motion: vec4f }
struct HeadSplit { hinge: vec4f, plane: vec4f, up: vec4f, positive: vec4f, negative: vec4f }
struct SoldierPortrait {
  eyeRect: vec4f,
  expression: vec4f, // firing snarl, pain, eyelid closure, eye emission enabled
  mouth: vec4f, // center and half extents in portrait space (zero disables)
  eyeCenters: vec4f,
  soldierSkin: vec4f, // corpse palette, exposed teeth, preserve face tone
}
var<private> rig: SoldierPortrait;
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
  sourceEye: vec4f, // camera at generation, neural enabled
  faceRect: vec4f, // normalized crop on the source camera, zero when disabled
  soldiers: array<SoldierPortrait, ${MAX_ACTORS}>,
  jaws: array<Jaw, ${MAX_ACTORS}>,
  splits: array<HeadSplit, ${MAX_ACTORS}>,
  pupils: array<Pupil, ${MAX_ACTORS}>,
}
const size = vec2u(${width}, ${height});
@group(0) @binding(0) var depth: texture_depth_2d;
@group(0) @binding(3) var<uniform> frame: Frame;
@group(0) @binding(5) var flesh: texture_2d<f32>;
@group(0) @binding(6) var painted: ${crowd ? 'texture_2d_array' : 'texture_2d'}<f32>;
${crowd ? `
struct Projection { vp: mat4x4f, eye: vec4f, grid: vec4f, faceRect: vec4f }
@group(0) @binding(12) var<uniform> projections: array<Projection, ${MAX_ACTORS}>;
` : ''}
@group(0) @binding(7) var<storage, read> source: array<Pixel>;
@group(0) @binding(8) var<uniform> latest: Frame;
@group(0) @binding(4) var linearFilter: sampler;
@group(0) @binding(13) var faceDetail: ${crowd ? 'texture_2d_array' : 'texture_2d'}<f32>;

// Per invocation. The low nibble is the one-based saved layer, even
// when another soldier enters the view before this one.
fn selectPortrait(region: i32) {
  if (region < 0) { return; }
  let part = latest.regions[region];
  if (part.axis.w >= 2.0 && part.saved.w > 0.0) {
    rig = latest.soldiers[(u32(part.saved.w) & 15u)-1u];
  }
}

// Signed distance in portrait UVs, negative in the nasal cavity.
// Taper toward the bridge and keep the two lobes uneven at the base.
fn nasalEdge(uv: vec2f) -> f32 {
  let p = uv - vec2f(.502,.522);
  let width = .029 + .012*smoothstep(-.031,.014,p.y);
  let notch = .014*(1.0-smoothstep(.001,.016,abs(p.x))) * smoothstep(.01,.04,p.y);
  let torn = .0022*sin(147.0*p.x+49.0*p.y)*sin(171.0*p.y);
  return (length(vec2f((p.x-.06*p.y)/width,(p.y+notch)/.043))-1.0)*.037 + torn;
}

fn decayedPigment(rgb: vec3f, uv: vec2f) -> vec3f {
  let d = nasalEdge(uv);
  let rim = 1.0-smoothstep(.001,.013,abs(d-.006));
  let septum = (1.0-smoothstep(.001,.006,abs(uv.x-.501-.09*(uv.y-.52)))) *
               smoothstep(.51,.555,uv.y);
  let inside = vec3f(.019,.003,.002) + .35*rgb + vec3f(.48,.24,.14)*septum;
  var skin = mix(rgb,inside,1.0-smoothstep(-.012,.001,d));
  let lipColor = mix(vec3f(.45,.16,.09),vec3f(.91,.72,.46),smoothstep(.49,.546,uv.y));
  skin = mix(skin,lipColor+.12*rgb,.81*rim);

  // Keep the intact enamel in the photograph and bring out the roots.
  let lip = uv-rig.mouth.xy;
  let row = 1.0-smoothstep(.79,1.08,length(lip/vec2f(.057,.031)));
  skin += row * smoothstep(.027,.24,rgb.g) * vec3f(.32,.28,.19) * (1.0-skin);
  // Uneven, shorter lower incisors. Expose dentine between the five
  // surviving upper crowns, leaving a sliver of gum between the rows.
  let lower = lip.y > .003;
  let x = lip.x * select(54.0,68.0,lower) + select(.08,.46,lower);
  let tooth = floor(x);
  let side = abs(fract(x)-.5);
  let y = lip.y + .0025*sin(4.2*tooth) + .002*tooth*tooth;
  let crown = select((y+.009)/.011,(y-.012)/.009,lower);
  let enamel = (1.0-smoothstep(.68,1.15,length(vec2f(side*2.12,crown)))) * row;
  let shade = select(.41,.62,lower) * (.85+.15*cos(tooth*3.4));
  skin = max(skin,enamel*shade*vec3f(1.0,.83,.55));

  // Puckered edge of the torn cheek, with four irregular cross stitches.
  let p = uv-vec2f(.586,.586);
  let t = p.x*.53-p.y*.85;
  let across = p.x*.85+p.y*.53 + .002*sin(142.0*t);
  let track = 1.0-smoothstep(.036,.054,abs(t));
  let welt = 1.0-smoothstep(.001,.009,abs(abs(across)-.007));
  skin = mix(skin,skin*vec3f(.58,.21,.18),track*(1.0-smoothstep(.0,.006,abs(across))));
  skin += vec3f(.13,.054,.034)*track*welt;
  let seam = abs(fract((t+.23*across)/.022)-.5)*.022;
  let thread = (1.0-smoothstep(.0015,.0055,seam))*(1.0-smoothstep(.011,.018,abs(across)));
  let knot = 1.0-smoothstep(.002,.007,length(vec2f(seam,abs(across)-.012)));
  skin += vec3f(.33,.18,.11)*welt*track;
  return mix(skin,vec3f(.023,.009,.006),track*max(thread,knot));
}

// Preserve the zombie's painted gape. The lower lip trails each step
// and the upper lip curls back as the reaching arm comes forward.
fn zombieOffset(uv: vec2f, motion: vec3f) -> vec2f {
  let p = uv-vec2f(.5,.645);
  let sides = 1.0-smoothstep(.061,.138,abs(p.x));
  let jaw = smoothstep(-.035,.057,p.y)*(1.0-smoothstep(.06,.135,p.y));
  let snarl = (1.0-smoothstep(.0,.049,abs(p.y+.039)))*motion.z;
  return sides*vec2f(-jaw*motion.y-p.x*.09*snarl, .011*snarl-jaw*motion.x);
}

// Give the compressed lips volume on both sides of the crease. Use the
// existing skin pigment so the bruises, grain and lighting stay continuous.
fn restingLips(rgb: vec3f, uv: vec2f) -> vec3f {
  if (rig.soldierSkin.y > 0.0) { return rgb; }
  let mouth = rig.mouth;
  let side = abs(uv.x-mouth.x)/mouth.w;
  let strength = (1.0-smoothstep(.62,1.16,side))*(1.0-rig.expression.x-rig.expression.y);
  if (strength <= 0.0) { return rgb; }
  let y = uv.y-mouth.y+.18*(mouth.z-.003)-.006*side*side;
  let ridge = y / max(.45,1.0-.62*side*side);
  let upper = 1.0-smoothstep(.003,.016,abs(ridge+.008-.003*exp(-45.0*side*side)));
  let lower = 1.0-smoothstep(.004,.019,abs(ridge-.012));
  let hollow = 1.0-smoothstep(.0,.014,abs(ridge-.030));
  let sheen = (1.0-smoothstep(.0,.009,abs(ridge-.014)))*(1.0-smoothstep(.2,.82,side));
  let tint = vec3f(.10,.36,.31)*lower + vec3f(.37,.58,.54)*upper;
  return rgb*(1.0-strength*(tint+.29*hollow)) + strength*sheen*(rgb*.22+vec3f(.012,.004,.005));
}

// Both the painted eyelids and emission use the same portrait landmarks.
// Mirror the horizontal offset so positive x points toward either temple.
fn portraitEye(uv: vec2f) -> vec2f {
  let left = uv.x < .5;
  let center = select(rig.eyeCenters.zw, rig.eyeCenters.xy, left);
  return (uv-center)*vec2f(select(1.0,-1.0,left),1.0);
}

// Slope the inner brow down towards the nose. Use the same upper lid
// for the shadow on the portrait and the red light behind it.
fn browLine(eye: vec2f) -> f32 {
  return eye.y + .012 + .44 * clamp(eye.x,-.045,.064);
}

fn snarlPigment(rgb: vec3f, uv: vec2f) -> vec3f {
  let fire = rig.expression.x;
  let eye = portraitEye(uv);
  let line = browLine(eye);
  let socket = (1.0-smoothstep(.047,.091,abs(eye.x))) * (1.0-smoothstep(.006,.032,abs(line)));
  let crease = (1.0-smoothstep(.002,.012,abs(abs(uv.x-.5)-.015+.18*eye.y)))
             * (1.0-smoothstep(.008,.052,abs(eye.y+.052)));
  let shadow = max(.51*socket,.38*crease);
  let skin = rgb*(1.0-fire*shadow);

  // Let the portrait supply any visible teeth. A tight lip seam has
  // nothing to uncover, so expose a short row of shaded enamel instead.
  let mouth = rig.mouth;
  if (rig.soldierSkin.y > 0.0) { return skin; }
  let reveal = smoothstep(.18,.92,fire)*(1.0-smoothstep(.021,.046,mouth.z));
  let x = (uv.x-mouth.x)/mouth.w;
  if (reveal <= 0.0 || abs(x) > 1.05) { return skin; }
  let y = uv.y-mouth.y + fire*(.009-.010*x*x+.005*x);
  let height = .018*reveal*(1.0-smoothstep(.42,1.04,abs(x))) * (1.0+.23*x);
  if (abs(y) >= height+.005) { return skin; }
  let opening = 1.0-smoothstep(height,height+.005,abs(y));
  let tooth = abs(fract(x*3.1+.12*sin(5.0*x)-.08)-.5)*2.0;
  let edge = smoothstep(.48,.99,tooth);
  let enamel = (1.0-smoothstep(.002,.009,y+.007*edge)) * smoothstep(-height,-height+.011,y);
  let value = (.81-.24*abs(x)-.42*edge)*(.68+.46*rgb.r);
  let bite = mix(vec3f(.13,.035,.028),vec3f(1.0,.85,.67)*value,enamel);
  return mix(skin,bite,opening*reveal);
}

// Inverse deformation within a frontal portrait. Fade displacements out
// before the silhouette. Depth, ownership and wound masks stay on the SDF.
fn expressionUV(uv: vec2f) -> vec2f {
  let mouth = rig.mouth;
  if (mouth.w <= 0.0) { return uv; }
  let fire = rig.expression.x;
  let pain = rig.expression.y;
  let blink = rig.expression.z;
  var result = uv;
  let eye = portraitEye(uv);
  let socket = (1.0-smoothstep(.04,.095,abs(eye.x))) * (1.0-smoothstep(.029,.102,abs(eye.y)));
  // Pull the brows down and together without dragging the pupils.
  let brow = (1.0-smoothstep(-.05,.045,eye.x))*(1.0-smoothstep(-.043,-.018,eye.y));
  result.y += socket*(blink*.022*clamp(eye.y/.016,-1.0,1.0) - brow*(.019*fire-.014*pain));

  let knit = fire * socket * (1.0-smoothstep(-.026,.012,browLine(eye)));
  result.x += sign(uv.x-.5)*.012*knit;
  result.y -= .015*knit*(1.0-smoothstep(-.04,.045,eye.x));

  let lip = uv-mouth.xy;
  let side = abs(lip.x)/mouth.w;
  let mask = 1.0-smoothstep(1.0+.15*fire,1.54+.42*fire,side);
  // With no lips the two rows of teeth are already in the texture.
  // Move the mandible as one unit, keeping the upper teeth on the skull.
  if (rig.soldierSkin.y > 0.0) {
    if (rig.soldierSkin.z > 0.0) {
      // Lift the corners of the missing lips while leaving the jaw free.
      let grin = (1.0-smoothstep(.033,.075,abs(lip.y))) * (1.0-smoothstep(.076,.13,abs(lip.x)));
      result.x -= .29*lip.x*grin;
      result.y += grin*(.032*smoothstep(.013,.084,abs(lip.x))-.22*lip.y);
    }
    let lower = smoothstep(-.009,.017,lip.y) * (1.0-smoothstep(.033,.094,lip.y));
    result.y += mask*lower*(.006*fire-.020*pain);
    result.x -= mask*lower*(.005*fire+.012*pain);
    return result;
  }
  let corner = min(1.0,side*side);
  let asym = clamp(lip.x/mouth.w,-1.0,1.0);
  // Keep a narrow crease at rest. The jaw releases on impact, with one
  // corner lifted. When firing, lift the upper lip over the incisors
  // and keep the jaw clenched with both corners pulled down.
  let rest = min(mouth.z,.003);
  let gap = rest + fire*(.016+.37*mouth.z) + pain*(.006+1.01*mouth.z);
  let snarl = .011-.008*corner+.005*asym;
  let cupid = .004*exp(-45.0*side*side) - .002*exp(-32.0*(side-.33)*(side-.33));
  let shift = .006*corner-.18*(mouth.z-gap) + (1.0-fire-pain)*cupid
            + pain*(.006+.009*asym) - fire*snarl;
  let dy = lip.y-shift;
  let interior = clamp(dy/gap,-1.0,1.0);
  // Return to the original mapping by the nose and underside of the
  // chin. A linear shoulder keeps even the largest stretch monotonic.
  let reach = select(.112,.145,dy > 0.0) + .52*mouth.z;
  let fade = 1.0-saturate((abs(dy)-gap)/(reach-gap));
  result.y += mask*fade*(interior*(mouth.z-gap)-shift);
  result.x -= mask*fade*(lip.x*(.12*fire+.06*pain)+.008*pain);
  return result;
}

fn turned(q: vec4f, v: vec3f) -> vec3f {
  return v + 2.0*cross(q.xyz, cross(q.xyz,v) + q.w*v);
}

${crowd ? HUSK_SURFACE : ''}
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

// Armor and gun can be millimeters from the SDF. Apply the tight depth
// match only to the soldier we actually hit, independent of draw order.
fn exactSkin(uv: vec2f, z: f32) -> bool {
  let hit = textureLoad(flesh, vec2i(uv * vec2f(textureDimensions(flesh))), 0).a;
  return hit < 1.0 && abs(hit-z) < 0.000003;
}

fn regionCost(worldPoint: vec3f, part: Region) -> f32 {
  let axis = part.axis.xyz;
  let offset = worldPoint - part.current.xyz;
  let d = offset - axis * clamp(dot(offset,axis) / max(dot(axis,axis),1e-8), -1.0, 1.0);
  return dot(d,d) / (part.current.w * part.current.w);
}

// A skull-local ellipsoid follows the slit even when the head tilts.
// Other skull kits and soldier equipment retain their tight depth guard.
fn preserveKit(region: i32, point: vec3f, uv: vec2f, z: f32) -> bool {
  if (region < 0) { return false; }
  let kind = frame.regions[region].axis.w;
  if (kind != 1.25) {
    // Windlass skull kits and soldier equipment. Husk only protects its limbs.
    let huskLimb = kind == 1.5 && (u32(frame.regions[region].saved.w) >> 4u) >= 3u;
    return (kind >= 1.75 || huskLimb) && !exactSkin(uv,z);
  }
  for (var i = 0; i < ${MAX_ACTORS}; i++) {
    let pupil = frame.pupils[i];
    if (pupil.centerRegion.w == 0.0) { break; }
    if (i32(pupil.centerRegion.w) != region+1) { continue; }
    let d = point - pupil.centerRegion.xyz;
    let q = pupil.inverse;
    let p = (d + 2.0*cross(q.xyz, cross(q.xyz,d) + q.w*d)) / vec3f(.016,.035,.018);
    return dot(p,p) <= 1.0;
  }
  return false;
}

fn nearestRegion(worldPoint: vec3f) -> i32 {
  // Husk fills the entire solo body, including the buttocks, outer elbow
  // and toes that reach beyond the original capture capsules. The caller
  // still requires a visible body and an exact skin hit for infill.
  var best = select(1.0, 4.0, frame.regions[0].axis.w == 1.5);
  var chosen = -1;
  for (var i = 0; i < i32(frame.count); i++) {
    let cost = regionCost(worldPoint, frame.regions[i]);
    if (cost < best) { best = cost; chosen = i; }
  }
  return chosen;
}

fn regionAt(uv: vec2f, z: f32, worldPoint: vec3f) -> i32 {
  if (frame.count == 0.0 || !visibleBody(uv, z)) { return -1; }
  let region = nearestRegion(worldPoint);
  if (region >= 0 && frame.regions[region].axis.w >= 2.0 && !exactSkin(uv,z)) { return -1; }
  return region;
}
`;

export const dreamCapture = (w: number, h: number, overlap = false) => shared(w, h, overlap) + /* wgsl */ `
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
  var inverseDistance = (z + frame.clip.x) / frame.clip.y;
  let point = positionAt(uv, z);
  let region = regionAt(uv, z, point);
  // Keep geometry, actor tags and lighting cues from this capture. Echo borrows
  // a little color only where the last painting actually saw this surface.
  if (latest.amount > 0.0) {
    selectPortrait(region);
    let history = newest(point, region, 0.0);
    ${overlap ? `
    // Borrow only solid overlaps. The sign carries the lock through GPU
    // readback. Restore positive distance before sending depth to SD.
    if (region >= 0 && history.a > .90) {
      c = history.rgb;
      inverseDistance = -inverseDistance;
    }` : 'c = mix(c, history.rgb, latest.amount * history.a);'}
  }
  ${overlap ? '' : `
  // Mark live kit pixels for the matching thumbnail, before the worker
  // sees the input. Projection still checks the live depth every frame.
  if (preserveKit(region,point,uv,z)) {
    inverseDistance = -inverseDistance;
  }`}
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

// How near the edge of a plain hole the last skinCoverage point lies, 0..1.
var<private> holeRim: f32 = 0.0;

// Depth rejection misses shallow craters and the roots of raised lips.
// Reveal the live material there, feathering into paint on intact skin.
// Return coverage and how strongly to enforce the captured skin depth.
fn skinCoverage(point: vec3f, region: i32) -> vec2f {
  holeRim = 0.0;
  if (region < 0) { return vec2f(1,0); }
  let span = vec2u(frame.woundRanges[region].xy);
  var weight = 1.0;
  var guard = 0.0;
  for (var i = span.x; i < span.y; i++) {
    let wound = frame.wounds[i];
    let axis = wound.halfAxis.xyz;
    let delta = point - wound.centerRadius.xyz;
    let d = delta - axis * clamp(dot(delta, axis) / max(dot(axis, axis), 1e-8), -1.0, 1.0);
    // A plain hole (negative, dream-motion.ts packMotion) has whole skin up to its edge. So has a face. Clearing the
    // paint wider shows the pale body below as a white ring.
    let plain = wound.halfAxis.w < 0.0;
    let portrait = frame.regions[region].axis.w == 3.0 && wound.halfAxis.w != 0.0;
    let r = select(wound.centerRadius.w, abs(wound.halfAxis.w) + .002, plain || portrait);
    let d2 = dot(d, d);
    // A slug's bounding sphere reaches past the carved bowl, often across
    // the whole mouth on a neck hit. Recover only the shallow outer annulus.
    if (portrait && r > .10) {
      guard = max(guard, 1.0 - smoothstep(r*r, 1.21*r*r, d2));
      weight = min(weight, smoothstep(.36*r*r, .70*r*r, d2));
      continue;
    }
    if (plain) { holeRim = max(holeRim, smoothstep(.64*r*r, .81*r*r, d2) * (1.0 - smoothstep(1.1*r*r, 1.44*r*r, d2))); }
    if (d2 <= r*r) { weight = 0.0; guard = 0.0; break; }
    weight = min(weight, smoothstep(r*r, select(1.96, 1.21, plain || portrait)*r*r, d2));
  }
  return vec2f(weight, guard);
}

${SOLDIER_ARMS}

// Use the same head-local shading on both sides of the
// head/torso tag boundary. Never sample a different limb's projection.
fn groom(paint: vec4f, point: vec3f, region: i32) -> vec4f {
  var head = latest.regions[region];
  if (head.axis.w == 2.0) {
    let link = latest.woundRanges[region].z;
    if (link >= 0.0) { return paint; }
    head = latest.regions[i32(-link)-1];
    if (head.saved.w < 0.0) { return paint; }
  }
  let q = head.rotation;
  let d = point - head.current.xyz;
  let p = d + 2.0*cross(q.xyz, cross(q.xyz,d) + q.w*d);
  // The fleshy ear root sits just under the textured cartilage. Keep the
  // native rim light off this short transition from the captured temples.
  let sideX = abs(p.x);
  if (sideX > .072 && abs(p.y+.006) < .035 && abs(p.z+.022) < .025) {
    let shade = .68+.35*tissueNoise(154.0*p);
    let edge = smoothstep(.072,.080,sideX)*(1.0-smoothstep(.027,.035,abs(p.y+.006)))
             * (1.0-smoothstep(.017,.025,abs(p.z+.022)));
    return mix(paint,vec4f(vec3f(.18,.068,.046)*shade,1),edge);
  }
  if (p.y < -.03) {
    // The throat sits behind the jaw. Keep the capture on both sides of
    // the joint, filling only gaps exposed as the head turns.
    let side = abs(p.x);
    let under = -p.y + .42*side;
    let neck = smoothstep(.083,.12,under)*(1.0-smoothstep(.141,.235,-p.y+.21*side))
             * (1.0-smoothstep(.068,.111,length(p.xz)));
    if (neck <= 0.0) { return paint; }
    let grain = tissueNoise(p*vec3f(82,29,87));
    let hollow = 1.0-smoothstep(.023,.075,p.z+.36*side);
    let jaw = smoothstep(.097,.131,under+.008*(grain-.5)) * (1.0-smoothstep(.136,.197,under));
    let shade = 1.0 - jaw * (.55+.34*hollow);
    // A soft key across the throat and two raised tendons running down
    // toward the clavicles give even unlit Sprite a sense of volume.
    let tendon = side - (.044 + .36*(p.y+.12));
    let ridge = exp(-7800.0*tendon*tendon);
    let normal = normalize(vec3f(p.x, .008, p.z+.034));
    let eye = frame.worldFromClip[2];
    let v = normalize(eye.xyz/eye.w - point);
    let localV = v + 2.0*cross(q.xyz,cross(q.xyz,v)+q.w*v);
    let key = saturate(dot(normal,localV));
    let skin = vec3f(.41,.151,.124) * (.42 + 1.02*grain);
    let coverage = mix(paint.a,1.0,neck);
    // Feather across the capture seam even if only one side has paint.
    let bridge = .46*neck*smoothstep(.115,.154,-p.y);
    let pigment = mix(paint.rgb*paint.a + skin*(1.0-paint.a)*neck, skin*coverage, bridge);
    let form = (.42+.65*key+.45*ridge) * shade;
    return vec4f(pigment/max(coverage,.0001)*mix(1.0,form,neck),coverage);
  }
  // The issued flat top is 8 cm across. Its short tail descends
  // behind the crown. Keep the forehead and temples from the skin roll.
  if (p.y < .069 || abs(p.x) > .048 || p.z > .047) { return paint; }
  let tail = 1.0 - smoothstep(-.108,-.050,p.z);
  let roots = tissueNoise(p*vec3f(92,22,69));
  let edge = max(abs(p.x)-(.043-.023*tail),p.z-.035);
  let cut = (1.0-smoothstep(-.003,.006,edge+.006*(roots-.5))) *
    smoothstep(.093,.114,p.y+.026*tail+.009*(roots-.5));
  if (cut <= 0.0) { return paint; }

  // Upright fibers lean back in small clumps. Fade their finest detail
  // over distance to keep a moving head from glittering at game resolution.
  let lean = .065+.19*(roots-.5);
  let uv = p.xz + (p.y-.105)*vec2f(.15*(roots-.5),lean);
  let bundles = tissueNoise(vec3f(uv*110.0,p.y*8.0));
  let streak = smoothstep(.32,.75,tissueNoise(vec3f(uv*220.0,p.y*27.0)));
  let eye = frame.worldFromClip[2];
  let view = eye.xyz/eye.w - point;
  let detail = 1.0-smoothstep(.8,2.8,length(view));
  let fibers = mix(.5,tissueNoise(vec3f(uv*360.0,p.y*30.0)),detail);
  let tips = smoothstep(.106,.15,p.y+.026*tail);
  let base = vec3f(.063,.080,.046)*(.56+.78*tips)*
    (.10+.94*bundles*bundles+.64*streak+.45*fibers);

  // A broad highlight across the fibers, broken up by the tufts.
  // Approximate the camera-mounted light with the view direction so
  // Sprite and Scene work without light uniforms. Lit applies falloff.
  let h = normalize(view);
  let localH = h + 2.0*cross(q.xyz,cross(q.xyz,h) + q.w*h);
  let along = dot(localH,normalize(vec3f(.10*(bundles-.5),1,-lean)));
  let sheen = pow(saturate(1.0-along*along),5.0)*(.14+.52*streak+.34*bundles)*(.14+.98*fibers);
  let hair = base + vec3f(.148,.158,.13)*sheen;
  return mix(paint,vec4f(hair,1),cut);
}

fn surfacePaint(point: vec3f, region: i32, arm: Tissue, mask: vec2f) -> vec4f {
  let amount = mask.x;
  if (amount <= 0.0) { return vec4f(0); }
  var b = newest(point, region, mask.y);
  if (region >= 0 && latest.regions[region].axis.w >= 2.0 && latest.regions[region].saved.w > 0.0) {
    b = groom(b, point, region);
    if (rig.soldierSkin.x > 0.0) { b = corpseSkin(b, point, region); }
  }
  if (region >= 0 && latest.woundRanges[region].w != 0.0) { b = armPigment(b, arm); }
  ${crowd ? 'return vec4f(b.rgb, b.a * amount);' : `
  let t = latest.amount;
  if (t >= 1.0) { return vec4f(b.rgb, b.a * amount); }
  let a = older(point, region, mask.y);
  // Premultiply by confidence before interpolating. A missing projection
  // contributes native shading, never a stale face or an opaque black pixel.
  let weights = vec2f((1.0-t) * a.a, t * b.a);
  let coverage = weights.x + weights.y;
  let c = (weights.x * a.rgb + weights.y * b.rgb) / max(coverage, 0.00001);
  return vec4f(c, coverage * amount);`}
}

fn headUV(point: vec3f, part: Region) -> vec2f {
  let q = part.rotation;
  let d = point - part.current.xyz;
  let src = part.saved.xyz + d + 2.0 * cross(q.xyz, cross(q.xyz,d) + q.w*d);
  let clip = ${crowd ? 'projections[(u32(part.saved.w) & 15u) - 1u].vp' : 'latest.savedVP'} * vec4f(src,1);
  return (clip.xy / max(clip.w, 1e-5) * vec2f(0.5,-0.5) + 0.5 - rig.eyeRect.xy) / rig.eyeRect.zw;
}

// Emission follows the captured face, independent of the beam and blood mask.
// The caller applies the same depth, wound and region coverage as the paint.
fn redEyes(point: vec3f, region: i32) -> vec3f {
  if (rig.expression.w == 0.0 || rig.eyeRect.z <= 0.0 || region < 0) { return vec3f(0); }
  let part = latest.regions[region];
  if (part.axis.w != 3.0 || part.saved.w < 0.0) { return vec3f(0); }
  let uv = headUV(point, part);
  let p = portraitEye(expressionUV(uv));
  let r = length(p * vec2f(1.0, 1.58));
  let hot = 1.0 - smoothstep(0.006, 0.019, r);
  let glow = vec3f(2.6, 0.045, 0.009) * hot + vec3f(0.82, 0.003, 0.001) * exp(-590.0 * r*r);
  let lid = 1.0 - rig.expression.x*(1.0-smoothstep(-.010,.009,browLine(p)));
  return glow * lid * (1.0-.96*rig.expression.z*rig.expression.z);
}

// The resolved depth buffer carries no march piece ID. Undo the turn
// about the live hinge before testing the closed head's projection sphere.
// The cut planes themselves keep the marcher's tissue and wet highlights.
struct PaintHit { point: vec3f, region: i32, inverse: vec4f, edge: f32 }
fn paintHit(point: vec3f, uv: vec2f, z: f32) -> PaintHit {
  let identity = vec4f(0,0,0,1);
  for (var i = 0; i < ${MAX_ACTORS}; i++) {
    let split = frame.splits[i];
    if (split.up.w == 0.0) { break; }
    let delta = point - split.hinge.xyz;
    if (dot(delta,delta) > split.hinge.w*split.hinge.w) { continue; }
    let side = dot(split.plane.xyz,point) - split.plane.w;
    let inv = select(split.negative,split.positive,side >= 0.0);
    let local = turned(inv,delta);
    let height = dot(split.up.xyz,local);
    let above = dot(split.up.xyz,delta);
    let head = i32(split.up.w)-1;
    let center = frame.regions[head].current.xyz;
    let closed = split.hinge.xyz + local;
    // Near the jaw the unmoved chin can overlap a turned cheek.
    // Prefer the closer head center where both half-spaces admit a hit.
    if (above < 0.0 && (height < 0.0 || distance(point,center) <= distance(closed,center))) { continue; }
    if (nearestRegion(closed) != head) { continue; }
    let inward = (dot(split.plane.xyz,closed)-split.plane.w)*select(-1.0,1.0,side>=0.0);
    let edge = select(inward,min(height,inward),any(inv.xyz != vec3f(0)));
    return PaintHit(closed,head,inv,edge);
  }
  var region = nearestRegion(point);
  // At full lean a sliver between the cheek and shoulder is outside
  // both capture capsules. Extend the torso only over unclaimed skin.
  if (region < 0 && frame.regions[0].axis.w == ${IRON_NECK_KIND} &&
      regionCost(point,frame.regions[1]) < 1.6 && exactSkin(uv,z)) {
    region = 1;
  }
  return PaintHit(point,region,identity,1.0);
}

// A narrow, broken blood stain follows each lip. Keep the inside of
// the cut clear of projected features, including the emissive eyes.
fn splitLip(hit: PaintHit) -> vec4f {
  if (hit.edge >= .024) { return vec4f(0); }
  let head = frame.regions[hit.region];
  let p = turned(head.rotation,hit.point-head.current.xyz);
  let grain = tissueNoise(p*vec3f(160,87,125));
  let tear = tissueNoise(p*vec3f(53,41,67));
  let stain = 1.0-smoothstep(.003,.012,hit.edge+.016*(.52-tear)+.008*(.5-grain));
  let blood = vec3f(.30,.009,.013)*(.11+grain*grain)*(.36+1.34*tear);
  return vec4f(blood,stain);
}

fn splitPaint(hit: PaintHit, paint: vec4f, lip: vec4f) -> vec4f {
  return vec4f(mix(paint.rgb,lip.rgb,lip.a), paint.a*smoothstep(.001,.005,hit.edge));
}

struct PaintLayers { front: vec4f, infill: vec4f }
${crowd ? HUSK_HIDE : ''}

// Fill only intact flesh. Keep the real metal, claws, wounds and torn
// sections. The returned alpha is the share supplied by the wrap.
fn coverMauler(paint: vec4f, hit: PaintHit, mask: vec2f, uv: vec2f, z: f32, at: vec2i) -> PaintLayers {
  ${crowd ? `
  if (hit.region < 0) { return PaintLayers(paint,vec4f(0)); }
  let part = latest.regions[hit.region];
  if ((part.axis.w == 1.5 || (part.axis.w == ${IRON_NECK_KIND} && paint.a < 1.0)) &&
      part.saved.w > 0.0 && mask.x >= 1.0 && hit.edge > .012 && exactSkin(uv,z)) {
    if (part.axis.w == ${IRON_NECK_KIND}) { return PaintLayers(ironNeckPaint(hit,paint),vec4f(0)); }
    let native = textureLoad(flesh, vec2i(uv * vec2f(textureDimensions(flesh))), 0).rgb;
    return huskJoint(hit,at,native,paint);
  }` : ''}
  return PaintLayers(paint,vec4f(0));
}

fn reproject(p: vec4f, skinOnly: bool) -> vec4f {
  let uv = p.xy / vec2f(textureDimensions(depth));
  let z = textureLoad(depth, vec2i(p.xy), 0);
  let world = positionAt(uv, z);
  var hit = PaintHit(world,-1,vec4f(0,0,0,1),1.0);
  if (frame.count > 0.0 && visibleBody(uv,z)) {
    hit = paintHit(world,uv,z);
    if (preserveKit(hit.region,hit.point,uv,z)) { return vec4f(0); }
  }
  let point = hit.point;
  let region = hit.region;
  ${subjectOnly ? 'if (region < 0) { return vec4f(0); }' : ''}
  if (skinOnly && region < 0) { return vec4f(0); }
  selectPortrait(region);
  let arm = armField(point, region);
  let mask = skinCoverage(point, region);
  let projected = splitPaint(hit, surfacePaint(point, region, arm, mask), splitLip(hit));
  let layers = coverMauler(projected, hit, mask, uv, z, vec2i(p.xy));
  let paint = layers.front;
  let hide = layers.infill;
  if (hide.a > 0.0) { return vec4f(mix(paint.rgb,hide.rgb,hide.a),frame.amount); }
  return vec4f(paint.rgb + redEyes(point, region), paint.a * frame.amount);
}

@fragment fn warp(@builtin(position) p: vec4f) -> @location(0) vec4f {
  return reproject(p, false);
}

@group(0) @binding(9) var live: texture_2d<f32>;
@group(0) @binding(10) var liveDepth: texture_depth_2d;
@group(0) @binding(11) var empty: texture_2d<f32>;

// The forward pass has a binary SDF/mesh boundary. After the skin has
// been applied, soften only pixels touching that boundary. Filtering the
// original live color here would bring the unpainted white rim back.
fn onSkin(at: vec2i) -> bool {
  let uv = (vec2f(at) + 0.5) / vec2f(textureDimensions(depth));
  return exactSkin(uv, textureLoad(depth, at, 0));
}

@fragment fn soldierEdge(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let at = vec2i(p.xy);
  let x = vec2i(1, 0);
  let y = vec2i(0, 1);
  if (any(at < vec2i(1)) || any(at >= vec2i(textureDimensions(depth))-1)) { discard; }
  let center = onSkin(at);
  let sides = vec4<bool>(onSkin(at-x), onSkin(at+x), onSkin(at-y), onSkin(at+y));
  if (all(sides == vec4<bool>(center))) { discard; }
  let adjacent = textureLoad(live, at-x, 0) + textureLoad(live, at+x, 0)
               + textureLoad(live, at-y, 0) + textureLoad(live, at+y, 0);
  let diagonal = textureLoad(live, at-x-y, 0) + textureLoad(live, at+x-y, 0)
               + textureLoad(live, at-x+y, 0) + textureLoad(live, at+x+y, 0);
  // Blend over the original center with a one-pixel tent kernel.
  return vec4f((2.0*adjacent.rgb + diagonal.rgb)/12.0, 0.75);
}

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

// A soft height field for the two photographed faces. Keep it shallow
// so the painted shadows in the sockets don't turn into hard rims.
fn surfaceHeight(rgb: vec3f, face: bool, point: vec3f, region: i32) -> f32 {
  if (face) {
    let value = sqrt(dot(max(rgb,vec3f(0)),vec3f(.30,.58,.12)));
    var height = .72*value + .10*bloodHeight(rgb);
    if (rig.soldierSkin.y > 0.0) {
      let d = nasalEdge(headUV(point,latest.regions[region]));
      height += .80*smoothstep(-.010,.005,d) - .37*smoothstep(.005,.021,d);
    }
    return height;
  }
  return bloodHeight(rgb);
}

fn nearbyHeight(point: vec3f, region: i32, center: f32, face: bool) -> f32 {
  // Reproject in the same body segment. Do not make a ridge where a
  // neighboring sample belongs to another limb or is outside the take.
  let tap = newest(point, region, 0.0);
  return mix(center, surfaceHeight(tap.rgb, face, point, region), tap.a);
}

${RELIGHT_NETWORK}

// Rotate the original camera back into the current pose with the inverse
// of the paint lookup. Do this per limb so the source light travels with it.
fn sourceRay(point: vec3f, region: i32) -> vec3f {
  let part = latest.regions[region];
  ${crowd ? `if (part.axis.w == 1.5 || part.axis.w == ${IRON_NECK_KIND}) {
    return maulerRay(maulerSurface(point,region),(u32(part.saved.w) & 15u) - 1u);
  }` : ''}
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
  var fallback = native * mix(0.092 * ambient, 1.0, smoothstep(0.0, 0.52, beam));
  // Toes can extend past the shin region and still be visible SDF flesh.
  let hit = paintHit(point,uv,z);
  let region = hit.region;
  if (preserveKit(region,hit.point,uv,z)) { return vec4f(0); }
  if (region < 0) { return vec4f(fallback, frame.amount); }
  selectPortrait(region);
  let arm = armField(point, region);
  let mask = skinCoverage(hit.point, region);
  let rim = holeRim;
  let lip = splitLip(hit);
  let projected = splitPaint(hit, surfacePaint(hit.point, region, arm, mask), lip);
  let layers = coverMauler(projected, hit, mask, uv, z, at);
  let hide = layers.infill;
  var paint = layers.front;
  if (hide.a > 0.0) {
    // No captured light exists behind the creature. The learned
    // front-to-back ratio would push the missing side to white.
    let direct = frame.spotColor * min(1.55,beam) * select(1.0,frame.trim.x,frame.contrast > .5);
    fallback = hide.rgb * (fill + direct);
    paint.a = 1.0-hide.a;
  }
  // The hair of bare body between a hole and the paint is raw, not pale: blood takes its green and blue. The hole's own
  // wall is red or dark already, so go by how pale the pixel is.
  if (rim > 0.0) {
    let pale = smoothstep(.30, .62, fallback.b / max(fallback.r, 1e-4));
    fallback = mix(fallback, fallback * vec3f(.50,.045,.04), rim * pale);
  }
  let forward = vec4f(-hit.inverse.xyz,hit.inverse.w);
  // The native beam can clip a thin strip of the open section to
  // white. Retain the section's relief without a bright straight rim.
  if (hit.edge < .012) {
    let rim = 1.0-smoothstep(.002,.012,hit.edge);
    let tissue = fallback * (vec3f(.32,.09,.10) + 4.0*lip.rgb) / (1.0 + 1.8*energy);
    fallback = mix(fallback,tissue,rim);
  }
  // A saved frontal portrait loses coverage at the temples and ears.
  // Compress the native highlight there before blending.
  let head = latest.regions[region];
  let skin = mask.x * (1.0 - mask.y) * smoothstep(.005,.012,hit.edge);
  if (head.axis.w == 3.0 && head.saved.w > 0.0 && skin > 0.0 && paint.a < 1.0) {
    // Keep some texture on the formerly blown-out side, fixed to the head.
    let d = hit.point - head.current.xyz;
    let q = head.rotation;
    let local = d + 2.0*cross(q.xyz, cross(q.xyz,d) + q.w*d);
    let grain = tissueNoise(local * 97.0);
    fallback /= 1.0 + skin * (3.5 + 3.0 * grain) * dot(fallback, luma);
  }
  if (paint.a <= 0.0) { return vec4f(fallback, frame.amount); }
  let dx = tangentAt(at, vec2i(2,0), point);
  let dy = tangentAt(at, vec2i(0,2), point);
  var n = cross(dy, dx);
  // A tiny portrait can span just a few surface normals across the nose.
  // Use a broader skull normal for lighting, preserving the painted features.
  let portrait = latest.regions[region].axis.w == 3.0 && ${crowd ?
    'projections[(u32(latest.regions[region].saved.w) & 15u) - 1u].faceRect.z' : 'latest.faceRect.z'} > 0.0;
  let range = latest.woundRanges[region];
  let naturalFace = portrait && rig.soldierSkin.z > 0.0;
  let bareSkin = rig.soldierSkin.z > 0.0 && (portrait || range.z < 0.0 || range.w != 0.0);
  if (portrait && dot(n,n) > 1e-18) {
    let radial = turned(forward,hit.point - latest.regions[region].current.xyz);
    let skull = radial / max(0.001, length(radial));
    n = mix(normalize(select(-n,n,dot(n,skull)>0.0)), skull, select(.76,.48,naturalFace)*smoothstep(-.12,-.06,radial.y));
  }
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
  let wet = pow(facing, 18.0) * detail * gloss * select(1.0, 0.16, portrait);
  let exposure = select(1.0, frame.trim.x, frame.contrast > 0.5);
  var base = paint.rgb * gain * diffuse;
  let neural = frame.sourceEye.w > 0.5;
  let activeGain = max(frame.darkening, frame.brightening);
  if (neural && activeGain == 0.0) {
    // Neutral paint keeps the flashlight, grade and wet reflections.
    base = mix(base, paint.rgb * gain, latest.amount);
  }
  if (neural && activeGain > 0.0 && beam > 0.001 && dot(n,n) > 1e-18 && latest.regions[region].saved.w > 0.0) {
    let original = turned(forward,sourceRay(hit.point, region));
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
    var response = mix(paint.rgb * gain, adapted, min(strength, 1.0));
    if (portrait || head.axis.w == 1.5) {
      // Limit the gain on the whole color, before any channel can clip
      // independently and turn a skin highlight yellow.
      let correction = mix(1.0, boosted / reference, min(strength, 1.0));
      let value = paint.rgb * gain * clamp(correction, 0.45, 1.48);
      let peak = max(value.r, max(value.g, value.b));
      response = value / (1.0 + max(0.0, peak-0.72));
    }
    base = mix(base, response, latest.amount);
  }
  var baked = paint.rgb;
  if (!naturalFace && frame.contrast > 0.5 && frame.bloodGain != 1.0) {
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
  if (beam > 0.0 && dot(n,n) > 1e-18 && (arm.wet > 0.01 || arm.steel > 0.0)) {
    // Sample real height differences in a local tangent frame. Widen the
    // footprint at distance so subpixel fibers do not sparkle in motion.
    let tx = normalize(dx);
    let normal = normalize(n);
    let ty = normalize(cross(tx, normal));
    let step = clamp(0.32 * max(length(dx), length(dy)), 0.0025, 0.009);
    let dhx = armField(point+tx*step,region).height - armField(point-tx*step,region).height;
    let dhy = armField(point+ty*step,region).height - armField(point-ty*step,region).height;
    let view = normalize(positionAt(uv, 0.0) - point);
    let outward = select(-normal,normal,dot(normal,view)>0.0);
    let bumped = normalize(outward - (tx*dhx + ty*dhy)/(2.0*step));
    let ndl = saturate(dot(bumped, -incoming));
    let nh = saturate(dot(bumped, normalize(view-incoming)));
    let relief = mix(1.0, 0.34 + 0.85*ndl, max(arm.stain, arm.steel));
    material *= relief;
    baked *= relief;
    let shine = select(0.70, frame.trim.w, frame.contrast > 0.5);
    let film = shine * (arm.wet * (0.21*pow(nh,12.0) + 0.87*pow(nh,54.0))
             + select(0.0,.14*pow(nh,21.0),bareSkin));
    let chrome = 0.32*pow(nh,8.0) + 1.55*pow(nh,84.0);
    reflection = mix(vec3f(1,0.82,0.76)*film, vec3f(0.78,0.91,1)*chrome, arm.steel)*ndl;
    material += reflection;
  } else if (beam > 0.0 && dot(n,n) > 1e-18 && (bareSkin || (frame.contrast > 0.5 && blood > 0.001))) {
    // Sample a fixed distance in the posed tangent plane, independent of zoom.
    let tx = normalize(dx);
    let normal = normalize(n);
    let ty = normalize(cross(tx, normal));
    let center = surfaceHeight(paint.rgb, naturalFace, hit.point, region);
    let stepX = turned(hit.inverse,tx) * 0.008;
    let stepY = turned(hit.inverse,ty) * 0.008;
    let dhx = nearbyHeight(hit.point+stepX, region, center, naturalFace) - nearbyHeight(hit.point-stepX, region, center, naturalFace);
    let dhy = nearbyHeight(hit.point+stepY, region, center, naturalFace) - nearbyHeight(hit.point-stepY, region, center, naturalFace);
    let view = normalize(positionAt(uv, 0.0) - point);
    let outward = select(-normal, normal, dot(normal, view) > 0.0);
    var slope = 0.38*(tx*dhx + ty*dhy);
    if (bareSkin && range.z < 0.0) {
      let p = turned(head.rotation,point-head.current.xyz);
      let sx = turned(head.rotation,tx)*.006;
      let sy = turned(head.rotation,ty)*.006;
      slope += (tx*(chestHeight(p+sx)-chestHeight(p-sx))
              + ty*(chestHeight(p+sy)-chestHeight(p-sy)))/.012;
    }
    let bumped = normalize(outward - slope);
    let facingWet = saturate(dot(bumped, -incoming));
    let halfDir = normalize(view - incoming);
    let nh = saturate(dot(bumped, halfDir));
    if (bareSkin) {
      // The capture supplies the color. Let the live beam shape the
      // cheeks and pick up a tighter glint on damp, recessed tissue.
      let intact = skin * smoothstep(.008,.10,brightness);
      var wetEdge = blood;
      if (naturalFace && rig.soldierSkin.y > 0.0) {
        let d = nasalEdge(headUV(hit.point,head));
        wetEdge += 1.0-smoothstep(.002,.014,abs(d-.005));
      }
      let sheen = .14*pow(nh,10.0) + (.27+.54*wetEdge)*pow(nh,38.0);
      reflection = vec3f(1.0,.91,.85) * intact * sheen * facingWet;
      baked *= 1.0 - .52*skin*(1.0-facingWet);
      material += reflection;
    } else {
      let glint = 0.075*pow(nh, 16.0) + 0.45*pow(nh, 76.0);
      let film = min(blood, 1.0);
      material *= 1.0 + film*(0.52*(facingWet-facing) - 0.10);
      reflection = vec3f(1.0,0.88,0.83) * (blood * glint * facingWet * select(1.0,0.22,portrait));
      material += reflection;
    }
  }
  let light = exposure * frame.spotColor * min(beam, 1.6);
  var relit = paint.rgb * fill + light * material;
  if (frame.hybrid > 0.5) {
    // Hybrid normally keeps the baked photograph in the beam core.
    // Restore directional light only on exposed undead soldier skin.
    if (!bareSkin && rig.soldierSkin.x > 0.0 && (portrait || range.z < 0.0 || range.w != 0.0)) {
      let red = (baked.r-max(baked.g,baked.b))/max(baked.r,.001);
      let flesh = smoothstep(.055,.26,brightness) * (1.0-smoothstep(.32,.58,red))
                * (1.0-arm.steel) * skin;
      let key = facing * facing;
      let lit = baked * (.70 + 1.57*key);
      baked = mix(baked,lit/(1.0 + .80*max(vec3f(0),lit-.71)),flesh);
    }
    // Screen the glint into available headroom to preserve bright detail.
    let highlight = saturate(light * reflection) * (1.0 - baked);
    relit = mix(relit, baked + highlight, smoothstep(0.12, 0.64, beam));
  }
  return vec4f(mix(fallback, relit + redEyes(hit.point, region), paint.a), frame.amount);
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
