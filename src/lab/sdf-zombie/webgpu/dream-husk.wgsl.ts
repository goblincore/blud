// src/lab/sdf-zombie/webgpu/dream-husk.wgsl.ts
//
// Wrap Husk's photographed skin around the surfaces hidden in the frontal capture.

// Each view is a tightly framed cutout. The old 1024 x 768 frame only
// contains about 250 rows of the creature. Keep the details close in scale.
export const HUSK_VIEW_SIZE = 224;

// The windows are inside the 1024 x 768 Husk cutout. Use the shoulder
// for broad muscle, the sloping forearm for long tendons and the top of the
// skull for irregular grain. They share the existing sRGB paint binding.
export const HUSK_SWATCHES = {
  chest: { x: 486, y: 347, rx: 18, ry: 22, slope: 0 },
  shoulder: { x: 650, y: 349, rx: 10, ry: 16, slope: 0 },
  cords: { x: 462, y: 420, rx: 10.5, ry: 19, slope: .45 },
  grain: { x: 572, y: 327, rx: 11, ry: 17, slope: 0 },
};
const { chest } = HUSK_SWATCHES;

function swatch(key: keyof typeof HUSK_SWATCHES, u: string, v: string) {
  const { x, y, rx, ry, slope } = HUSK_SWATCHES[key];
  return `maulerSample(vec2f(${x}, ${y}) + vec2f(${rx.toFixed(1)}*maulerFold(${u}), 0)
    + vec2f(${slope.toFixed(2)}, 1) * (${ry.toFixed(1)}*maulerFold(${v})), layer)`;
}

// Rear capture and playback must resolve the same head and spine positions.
export const HUSK_SURFACE = /* wgsl */ `
struct MaulerSurface { rest: vec3f, local: vec3f, rotation: vec4f }

// The hollow and the high eye are on one sheet of skin. Interpolate
// positions in the saved pose before projecting, so each fold appears
// once even when the skull counter-rotates against the dipping spine.
fn maulerSurface(point: vec3f, region: i32) -> MaulerSurface {
  let part = latest.regions[region];
  let local = turned(part.rotation,point-part.current.xyz);
  let rigid = MaulerSurface(part.saved.xyz+local,local,part.rotation);
  let tag = u32(part.saved.w) >> 4u;
  if (tag != 1u && tag != 2u) { return rigid; }

  // These regions are adjacent while intact. Check both saved tags in
  // case one has been severed or belongs to another actor.
  let i = select(region - 1,region,tag == 1u);
  if (i < 0 || i+1 >= i32(latest.count)) { return rigid; }
  let head = latest.regions[i];
  let spine = latest.regions[i+1];
  let layer = u32(part.saved.w) & 15u;
  if (head.saved.w != f32(16u+layer) || spine.saved.w != f32(32u+layer)) { return rigid; }

  let a = turned(head.rotation,point-head.current.xyz);
  let b = turned(spine.rotation,point-spine.current.xyz);
  // The original Iron eyes and jaw turn with the skull. Stretch only
  // the arch above the brow, easing into the hump on the spine.
  let side = length(a)/head.current.w - length(b)/spine.current.w;
  var weight = 1.0-smoothstep(-.45,.20,side);
  if (part.axis.w == 1.5) {
    // Husk's high eye belongs to the spine instead. Limit the skull's
    // pull to 7 cm across the forehead and leave the jaw free to turn.
    let travel = distance(head.saved.xyz+a,spine.saved.xyz+b);
    let pull = mix(1.0,.070/max(.070,travel),smoothstep(-.22,.04,a.y));
    weight = pull * (1.0-smoothstep(-.30,.24,side)) * (1.0-smoothstep(-.17,.32,b.y));
  }
  let rest = mix(spine.saved.xyz+b,head.saved.xyz+a,weight);
  // Equivalent quaternions can have opposite signs across a yaw wrap.
  let q = select(head.rotation,-head.rotation,dot(head.rotation,spine.rotation)<0.0);
  return MaulerSurface(rest,rest-spine.saved.xyz,normalize(mix(spine.rotation,q,weight)));
}
`;

export const HUSK_HIDE = /* wgsl */ `
fn maulerRay(s: MaulerSurface, layer: u32) -> vec3f {
  let inverse = vec4f(-s.rotation.xyz,s.rotation.w);
  return turned(inverse,projections[layer].eye.xyz-s.rest);
}

fn maulerSample(pixel: vec2f, layer: u32) -> vec3f {
  let uv = pixel * projections[layer].grid.w / vec2f(textureDimensions(painted));
  return textureSampleLevel(painted, linearFilter, uv, layer, 0.0).rgb;
}

// Mirror at the edge of each swatch. Warping the two coordinates at
// different frequencies breaks up repetitions around a thick muscle.
fn maulerFold(x: f32) -> f32 {
  return 1.0 - 4.0*abs(fract(x)-.5);
}

// The top of the hump turns into view as the Mauler ducks. Continue
// the last visible fold over it using a curved strip of torso from
// the same take. Rivet and Snarl share a rest pose, but their saved
// cameras and resolutions differ. Keep the side light on its own side.
fn ironNeckPaint(hit: PaintHit, front: vec4f) -> vec4f {
  let part = latest.regions[hit.region];
  let layer = (u32(part.saved.w) & 15u) - 1u;
  // These solo takes start with the attached head and torso. The
  // exposed inner shoulder uses the same rest position as the neck.
  if (latest.regions[0].saved.w != f32(17u+layer) ||
      latest.regions[1].saved.w != f32(33u+layer)) { return front; }
  let p = maulerSurface(hit.point,0).rest + vec3f(4.8,0,7.25);
  let arc = p.y + 1.88*p.x*p.x;
  let neck = smoothstep(1.20,1.39,arc) * (1.0-smoothstep(.39,.52,abs(p.x)))
           * smoothstep(-.27,-.05,p.z) * smoothstep(.98,1.15,p.y);
  let missing = (1.0-front.a) * neck;
  if (missing <= 0.0) { return front; }

  let grain = tissueNoise(p*23.0) - .5;
  let x = clamp(p.x - sign(p.x)*.56*max(0.0,abs(p.x)-.29) + .014*grain, -.4,.4);
  let fold = maulerFold((.41-p.z)*1.45 + .27 + .36*(arc-1.6) + .048*grain);
  let y = 1.652 + .037*fold - 1.88*x*x - .9*max(0.0,abs(x)-.35);
  let clip = projections[layer].vp * vec4f(x-4.8,y,.42-7.25,1);
  let uv = clip.xy/clip.w * vec2f(.5,-.5) + .5;
  let pigment = maulerSample(uv*projections[layer].grid.xy,layer);
  let colour = pigment * (.92+.32*grain) * mix(.54,1.0,smoothstep(.02,.35,p.z));
  let alpha = front.a + missing;
  return vec4f((front.rgb*front.a + colour*missing)/max(.00001,alpha),alpha);
}

// A fold under the deltoid shades the arm even when the room is dark.
// Ignore jumps to distant scenery and the other side of the body.
fn huskCrease(at: vec2i, point: vec3f, n: vec3f) -> f32 {
  let d = lightPoint(at) - point;
  let r = length(d);
  return saturate(dot(d,n)/max(.01,r)-.06) * (1.0-smoothstep(.14,.32,r));
}

fn huskView(uv: vec2f, layer: i32) -> vec4f {
  let scale = ${HUSK_VIEW_SIZE}.0 / vec2f(textureDimensions(painted));
  let c = textureSampleLevel(painted,linearFilter,saturate(uv)*scale,layer,0.0);
  // Fade the matte at the outline instead of projecting its transparent
  // padding across the joint behind it.
  return vec4f(c.rgb,smoothstep(.30,.93,c.a));
}

// Register the spine, shoulder, elbow and ankle in the two new paintings
// against their positions in the original capture. The profile is shared
// across both flanks. It faces +z, like the authored skeleton.
fn huskViews(p: vec3f, radial: vec3f, id: u32, outward: vec3f) -> vec4f {
  let arm = id >= 3u && id <= 6u;
  let leg = id >= 7u;
  // The old cuff is also painted into the rear view. Sample the bare
  // opposite forearm throughout its bend, including the elbow overlap.
  let backX = .51 - .464*p.x;
  let backUV = vec2f(select(backX,1.0-backX,arm && p.x < 0.0), .976 - .539*p.y);
  let back = huskView(backUV,1);
  var sideUV = vec2f(.291 + .678*p.z, .977 - .545*p.y);
  if (arm) { sideUV = vec2f(.249+.742*p.z,1.014-.554*p.y); }
  if (leg) { sideUV = vec2f(.25+.687*p.z,.989-.562*p.y); }
  let sidePaint = huskView(sideUV,2);

  // Choose faces by the rest surface rather than the camera so the
  // painted scapula and elbow stay attached through the entire stroke.
  let normal = mix(radial,outward,.32);
  let flank = abs(normal.x);
  let rear = smoothstep(-.16,.25,-normal.z-.64*flank);
  // The cheek, fist and top of the elbow can all face out of BOTH
  // paintings during a swing. At grazing incidence a single column
  // covers the whole patch. Leave the unused weight to the skin wrap.
  let incidence = vec2f(-outward.z,abs(outward.x));
  let facing = smoothstep(vec2f(.14),vec2f(.58),incidence);
  let weights = vec2f(rear,1.0-rear)*vec2f(back.a,sidePaint.a)*facing;
  let total = weights.x+weights.y;
  let c = (weights.x*back.rgb + weights.y*sidePaint.rgb)/max(.001,total);
  return vec4f(c, total);
}

fn huskHide(hit: PaintHit, at: vec2i, native: vec3f, paintedAlpha: f32) -> vec4f {
  let part = latest.regions[hit.region];
  let layer = (u32(part.saved.w) & 15u) - 1u;
  let eye = frame.worldFromClip[2];
  let view = normalize(eye.xyz/eye.w - hit.point);
  let surface = maulerSurface(hit.point,hit.region);
  let sourceDir = normalize(maulerRay(surface,layer));
  let aligned = smoothstep(.972,.999,dot(view,sourceDir));
  if (aligned == 1.0 && paintedAlpha >= 1.0) { return vec4f(0); }
  let x = tangentAt(at,vec2i(2,0),hit.point);
  let y = tangentAt(at,vec2i(0,2),hit.point);
  let normal = cross(y,x);
  let n = select(-normal,normal,dot(normal,view)>0.0) / max(1e-10,length(normal));
  // Compare the projected area in the take to the area we see now.
  // A forearm turned broadside to us can be edge-on in the capture,
  // even with the player standing at the original camera position.
  let ratio = dot(n,sourceDir) / max(.14,dot(n,view));
  let confidence = mix(smoothstep(.18,.64,ratio),1.0,aligned);
  let amount = 1.0 - confidence * paintedAlpha;
  if (amount <= 0.0) { return vec4f(0); }
  let id = u32(part.saved.w) >> 4u;
  let limb = id >= 3u;
  let forearm = id == 4u || id == 6u;
  // Unpose each sample into the capture before adding detail. The same
  // 3D grain continues across the elbow in the original rest position.
  let local = surface.local;
  let rest = surface.rest;
  let axis = turned(surface.rotation, part.axis.xyz);
  let down = select(vec3f(0,-1,0), axis/max(.001,length(axis)), limb);
  let across = normalize(cross(down,select(vec3f(0,0,1),vec3f(1,0,0),abs(down.z) > .96)));
  let along = dot(local,down);
  let angle = atan2(dot(local,cross(down,across)),dot(local,across)) / 6.2831853;
  let mottling = tissueNoise(rest*9.7);
  let creases = tissueNoise(rest*21.0);
  let twist = .125*mottling + .028*creases + .061*sin(11.0*along + 1.5*mottling);
  // An integer number of mirrored bands closes the seam around each arm.
  // Fan the fibres out from the back of the spine across both lats.
  let wide = abs(local.x);
  let u = select(2.3*wide + .75*local.z - .44*along, 2.0*angle, limb) + twist;
  let v = along*1.08 + .065*creases + select(1.4*wide,.0,limb);
  let cords = ${swatch('cords', 'u', 'v')};
  let shoulder = ${swatch('shoulder', '1.3*v+.48*twist', 'u+.8*v')};
  let pores = ${swatch('grain', '4.8*(rest.x+rest.z)+.27*creases', '3.9*rest.y+twist')};
  let sinew = select(.14,.45,limb) + select(.0,.21,forearm);
  let clay = mix(shoulder,cords*.82,sinew);
  let pigment = mix(clay,pores,.13+.14*mottling);

  // The Sprite view has a baked key on the upper left. Keep modelling
  // on the back even in shadow. Native light still reveals the normal map.
  let up = vec3f(0,1,0);
  let lamp = normalize(.79*up + .5*view - .48*cross(up,view));
  let key = saturate(.12 + .93*dot(n,lamp));
  let gleam = pow(saturate(dot(n,normalize(lamp+view))),16.0);
  let h = vec2i(11,0);
  let cavity = huskCrease(at+h,hit.point,n)+huskCrease(at-h,hit.point,n)
             + huskCrease(at+h.yx,hit.point,n)+huskCrease(at-h.yx,hit.point,n);
  let energy = dot(native,vec3f(.28,.59,.13));
  let relief = .70 + .41*energy/(.08+energy);
  var fold = 1.0;
  if (id <= 2u) {
    let back = smoothstep(.04,.19,-local.z);
    let groove = wide + .009*(creases-.5);
    let spine = 1.0-smoothstep(.005,.047,groove);
    let blade = local.y - .95*wide + .22 + .024*(mottling-.5);
    let ridge = smoothstep(.025,.15,wide)*(1.0-smoothstep(.30,.46,wide));
    let edge = .5*(1.0-smoothstep(.0,.045,abs(blade)))
             - .24*(1.0-smoothstep(.0,.068,abs(blade-.065)));
    fold -= back * (.68*spine + edge*ridge);
  }
  let shade = (.13+1.41*key) * relief * (.57+.81*mottling);
  let wet = (.010*key*key + .039*gleam) * vec3f(1,.78,.72);
  let wrap = (pigment * shade + wet) * fold / (1.0+2.05*cavity);
  if (textureNumLayers(painted) < 3u) { return vec4f(wrap,amount); }
  let delta = local - down * clamp(along,-length(axis),length(axis));
  let radial = delta / max(.001,length(delta));
  let p = rest + vec3f(4.8,0,7.25);
  let maps = huskViews(p,radial,id,turned(surface.rotation,n));
  let colour = maps.rgb * vec3f(.84,.87,.92) * (.73+.43*key) / (1.0+.87*cavity);
  var muscle = mix(wrap,colour,maps.a);
  if (id <= 2u) {
    // The frontal take cannot see behind the raised deltoid. Unroll
    // the exposed chest around the spine and continue the diagonal
    // muscle fold with skin from the inside of the original shoulder.
    let halfChest = abs(p.x);
    let arc = .42*atan2(halfChest,max(.01,p.z-.17));
    let axilla = smoothstep(.065,.175,halfChest) * smoothstep(.91,1.06,p.y)
               * (1.0-smoothstep(1.47,1.64,p.y))*smoothstep(.19,.32,p.z);
    let xy = vec2f(arc-.37,1.29-p.y + .16*(arc-.37)) + .021*vec2f(mottling-.5,creases-.5);
    let offset = vec2f(-120,124)*xy;
    let duv = abs(offset)/vec2f(${chest.rx},${chest.ry});
    let fibre = maulerSample(vec2f(${chest.x},${chest.y})+offset,layer);
    let trim = 1.0-smoothstep(.76,1.0,max(duv.x,duv.y));
    let sculpt = mix(fibre,pores,.13)*(.33+.49*key)*(.79+.42*creases)/(1.0+1.7*cavity);
    muscle = mix(muscle,mix(wrap*.82,sculpt,trim),axilla);
  }
  return vec4f(muscle,amount);
}

// The skull and spine share one lookup. Keep the arm projections
// independent so a rotating shoulder cannot pull paint across the chest.
fn huskJoint(hit: PaintHit, at: vec2i, native: vec3f, front: vec4f) -> PaintLayers {
  let id = u32(latest.regions[hit.region].saved.w) >> 4u;
  if (id > 6u) { return PaintLayers(front,huskHide(hit,at,native,front.a)); }

  // The first six capture tags are the skull, chest and two arm chains.
  // Live indices can change on amputation. Gather only connected parts.
  var indices = vec3i(-1);
  var cost = vec3f(8);
  for (var i = 0; i < min(6,i32(latest.count)); i++) {
    let part = latest.regions[i];
    if (part.saved.w < 0.0) { continue; }
    let tag = u32(part.saved.w) >> 4u;
    if (tag < 1u || tag > 6u) { continue; }
    var slot = 0u;
    if (tag > 2u) {
      if (id > 2u && (tag-3u)/2u != (id-3u)/2u) { continue; }
      slot = 1u+(tag-3u)%2u;
    }
    let d = sqrt(regionCost(hit.point,part));
    if (d < cost[slot]) { cost[slot] = d; indices[slot] = i; }
  }

  // A fist passing in front of the face can only borrow the upper arm.
  let trunk = select(smoothstep(-.38,.38,cost.y-cost.x),0.0,id == 4u || id == 6u);
  let fore = select(smoothstep(-.32,.32,cost.y-cost.z),0.0,id <= 2u);
  let weights = vec3f(trunk,(1.0-trunk)*vec2f(1.0-fore,fore));

  // Preserve separate lighting for the captured paint and the infill.
  var over = vec4f(0);
  var under = vec4f(0);
  for (var k = 0; k < 3; k++) {
    let i = indices[k];
    if (weights[k] <= 0.0 || i < 0) { continue; }
    var pigment = front;
    if (i != hit.region) { pigment = newest(hit.point,i,0.0); }
    let other = PaintHit(hit.point,i,hit.inverse,hit.edge);
    let fill = huskHide(other,at,native,pigment.a);
    over += vec4f(pigment.rgb,1) * (weights[k]*(1.0-fill.a));
    under += vec4f(fill.rgb,1) * (weights[k]*fill.a);
  }
  return PaintLayers(vec4f(over.rgb/max(.00001,over.a),over.a),
                     vec4f(under.rgb/max(.00001,under.a),under.a));
}
`;
