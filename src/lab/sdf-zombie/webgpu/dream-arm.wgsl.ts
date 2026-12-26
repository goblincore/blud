// src/lab/sdf-zombie/webgpu/dream-arm.wgsl.ts
//
// Layer torn skin, muscle fibers and blood over the soldier's captured arms.

export const SOLDIER_ARMS = /* wgsl */ `
// Smooth 3D noise keeps the marks continuous around a turning wrist.
fn tissueNoise(p: vec3f) -> f32 {
  let cell = floor(p);
  let f = fract(p);
  let w = f*f*(3.0 - 2.0*f);
  let n = dot(cell, vec3f(1, 157, 113));
  let corners = vec4f(0, 1, 157, 158);
  let a = fract((n + corners)*0.1031);
  let b = fract((n + corners + 113.0)*0.1031);
  let c = a*(a+33.33);
  let d = b*(b+33.33);
  let xy = mix(fract(c*(c+c)), fract(d*(d+d)), w.z);
  let row = mix(xy.xz, xy.yw, w.x);
  return mix(row.x, row.y, w.y);
}

// Height is in metres. The same tissue profile drives the color, the
// tangent-space gradient and the width of the wet reflection.
struct Tissue {
  color: vec3f, stain: f32, bruise: f32, height: f32, wet: f32, steel: f32,
}

// Metres above the studio torso capsule. Fade the pecs into the armpit
// and wrap the shorter rib arcs around the flanks.
fn chestHeight(p: vec3f) -> f32 {
  let x = abs(p.x);
  let y = p.y + .022*p.x;
  let front = smoothstep(.015,.115,p.z);
  let clavicle = y - .307 - .29*x + 2.6*(x-.07)*(x-.07);
  let pec = vec2f((x-.076)/.072,(y-.241-.11*x)/.057);
  let notch = smoothstep(.008,.039,x);
  let ribs = smoothstep(.015,.089,x)*(1.0-smoothstep(.105,.182,y))
           * smoothstep(-.055,.033,y)*smoothstep(-.085,.06,p.z);
  let arch = 139.0*(y+.59*x-1.35*x*x) + .27*sin(31.0*p.x);
  let belly = vec2f((x-.041)/.041,(y-.069)/.115);
  return front*(.012*exp(-6200.0*clavicle*clavicle)*smoothstep(.002,.025,x)
         + .021*exp(-dot(pec,pec)) - .009*(1.0-notch)*smoothstep(.12,.23,y)
         + .009*exp(-dot(belly,belly))) + ribs*(.0045*sin(arch)-.004);
}

// Only the exposed body gets the corpse palette. Use each bone's
// capture-space coordinates so the mottling moves with the skin.
fn corpseSkin(paint: vec4f, point: vec3f, region: i32) -> vec4f {
  var base = paint;
  let part = latest.regions[region];
  let range = latest.woundRanges[region];
  let torso = range.z < 0.0;
  let head = part.axis.w == 3.0;
  if (!torso && !head && range.w == 0.0) { return base; }
  let d = point - part.current.xyz;
  let q = part.rotation;
  let p = d + 2.0*cross(q.xyz,cross(q.xyz,d)+q.w*d);
  var mask = 1.0;
  let natural = rig.soldierSkin.z > 0.0;
  if (head && natural) {
    // A warm, diffuse lift in linear light. Leave deep cavities, saturated
    // tissue and the original white point alone.
    let y = dot(base.rgb,vec3f(.24,.65,.11));
    let red = (base.r-max(base.g,base.b)) / max(base.r,.001);
    let skin = smoothstep(.012,.12,y)*(1.0-smoothstep(.3,.68,red))
             * (1.0-smoothstep(.085,.106,p.y));
    let ivory = vec3f(1.10,1.01,.84);
    let lifted = mix(base.rgb,y*ivory,.46) + .115*ivory*(1.0-y);
    base = vec4f(mix(base.rgb,lifted,skin),base.a);
  }
  if (head && !natural) {
    // Keep the portrait's own shading, including dark sockets and red
    // damage. Lift the olive midtones toward porcelain below the hairline.
    let luma = dot(base.rgb, vec3f(.24,.65,.11));
    let red = base.r - max(base.g,base.b);
    let intact = smoothstep(.025,.13,luma) * (1.0-smoothstep(.04,.16,red))
               * (1.0-smoothstep(.082,.103,p.y));
    // Cool thin skin over the brow, a warmer flush around the jaw.
    let brow = smoothstep(-.048,.056,p.y);
    let ivory = mix(vec3f(1.38,.97,.85),vec3f(.95,1.028,1.055),brow);
    let value = luma * (1.0 + .72*(1.0-saturate(luma)));
    base = vec4f(mix(base.rgb,ivory*value,.85*intact),base.a);
  }
  if (head) { mask = smoothstep(.092,.127,-p.y); }
  if (torso) { mask = smoothstep(-.11,-.05,p.y); }
  if (mask <= 0.0) { return base; }
  let uvw = p + part.saved.xyz;
  let blotch = tissueNoise(uvw*17.0);
  let speck = tissueNoise(uvw*99.0);
  let field = .6*blotch + .4*speck;
  let value = mix(.31, dot(base.rgb,vec3f(.24,.65,.11)),base.a);
  let ivory = mix(vec3f(.68,.55,.59),vec3f(1.67,1.47,1.35),smoothstep(.23,.59,field));
  // Preserve the red in the roll. Dried blood is darkest between the
  // ribs. Vary the edge with both the pigment and the underlying skin.
  let red = base.rgb.r - 1.43*max(base.rgb.g,base.rgb.b);
  let blood = base.a * smoothstep(.007,.13,red);
  var pale = ivory * value * (.67+.44*speck);
  if (natural) {
    pale = vec3f(1.09,1.0,.82) * (.06+.94*value) * (.74+.34*field+.18*speck);
  }
  var skin = mix(pale,base.rgb*vec3f(.87,.62,.61),blood);
  if (torso) {
    let rib = sin(154.0*p.y+41.0*abs(p.x)+3.0*blotch);
    let ragged = .48*field + .35*blood + .17*blotch;
    let tear = smoothstep(.47,.70,ragged+.064*rib);
    let recess = smoothstep(.61,.8,ragged-.12*rib);
    let wound = vec3f(.26,.023,.025)*(.43+.56*speck+.28*rib);
    let upper = smoothstep(.015,.12,p.y)*(1.0-smoothstep(.32,.4,p.y));
    skin = mix(skin, wound*(1.0-.88*recess),tear*upper);
    if (natural) {
      let form = chestHeight(p);
      let mottling = .76 + .29*blotch + .16*(speck-.5);
      skin *= mottling*clamp(.87 + 19.0*form,.56,1.11);
    }
  }
  return mix(base,vec4f(skin,1),mask);
}

fn armField(point: vec3f, region: i32) -> Tissue {
  if (region < 0) { return Tissue(); }
  let seed = latest.woundRanges[region].w;
  if (seed == 0.0) { return Tissue(); }
  let part = latest.regions[region];
  let q = part.rotation;
  let offset = point - part.current.xyz;
  let local = offset + 2.0*cross(q.xyz, cross(q.xyz, offset) + q.w*offset);
  let p = local + part.saved.xyz + vec3f(0.71, 0.13, 0.31)*abs(seed);
  let broad = tissueNoise(p*vec3f(13, 7, 13));
  let tear = tissueNoise(p*vec3f(42, 22, 42));
  let pores = tissueNoise(p*145.0);
  let rot = rig.soldierSkin.x;
  let field = mix(0.63*broad + 0.24*tear + 0.13*pores, .51*broad+.31*tear+.18*pores+.04, rot);
  let bruise = smoothstep(0.28, 0.54, field);
  let stain = smoothstep(0.44, 0.57, field);
  let raw = smoothstep(0.53, 0.61, field);
  let rim = 1.0 - smoothstep(0.0, 0.035, abs(field-0.53));
  // Rounded fascicles share a gentle bend, then separate into dark furrows.
  let bend = tissueNoise(p*vec3f(28, 11, 28));
  let grain = tissueNoise(p*vec3f(83, 12, 83) + vec3f(bend*1.4));
  let fiber = smoothstep(0.2, 0.84, grain + 0.12*(pores-0.5));
  let slot = 1.0 - smoothstep(0.23, 0.49, grain);
  let clot = vec3f(0.091,0.004,0.009)*(0.36 + pores);
  let meat = mix(vec3f(0.026,0.001,0.004), vec3f(0.37,0.038,0.028), fiber);
  let fascia = vec3f(0.32,0.15,0.079) * (rim + smoothstep(0.83,0.99,grain)*raw);
  var color = mix(clot, meat, raw)*(1.0-0.68*slot) + fascia*pores;
  if (rot > 0.0) {
    let sinew = smoothstep(.63,.84,grain) * smoothstep(.47,.72,tear);
    let pit = smoothstep(.59,.73,field);
    color = mix(color,vec3f(.49,.33,.17)*pores,sinew)*(1.0-.83*pit);
  }
  var height = 0.0028*rim - 0.006*raw + raw*(0.006*fiber - 0.003*slot) + 0.0007*pores;
  var wet = stain * (0.46 + 0.54*fiber) + 0.42*rim;
  var steel = 0.0;
  // Optional recessed steel clips on the forearm, measured along the posed
  // bone, then rotated into the bind view to stop them spinning on the gun.
  if (seed < 0.0) {
    let d = part.axis.xyz;
    let along = normalize(d + 2.0*cross(q.xyz, cross(q.xyz, d) + q.w*d));
    let across = normalize(cross(along, vec3f(0,0,1)));
    let u = dot(local, across);
    let v = dot(local, along) + 0.055 + u*0.17;
    let row = clamp(round(v/0.033), -1.0, 1.0);
    let end = abs(u + row*0.004) - 0.027;
    let dist = length(vec2f(max(end,0.0), v-row*0.033));
    steel = 1.0 - smoothstep(0.004, 0.007, dist);
    let socket = 1.0 - smoothstep(0.007, 0.014, dist);
    let ridge = 1.0 - smoothstep(0.0, 0.007, dist);
    height = mix(height, 0.006*ridge - 0.002, socket);
    let alloy = vec3f(0.52,0.6,0.65)*(0.19+0.78*ridge)*(0.78+0.22*pores);
    color = mix(color, mix(vec3f(0.035,0.005,0.004),alloy,steel),socket);
    return Tissue(color, max(stain,socket), bruise, height, wet, steel);
  }
  return Tissue(color, stain, bruise, height, wet, steel);
}

fn armPigment(base: vec4f, arm: Tissue) -> vec4f {
  let skin = mix(vec3f(0.49,0.285,0.19), base.rgb, base.a);
  let shade = mix(0.46 + 0.54*sqrt(saturate(skin.r)), 1.0, arm.steel);
  let bruised = skin * mix(vec3f(1), vec3f(0.63,0.31,0.38), arm.bruise);
  let pigment = mix(bruised, arm.color*shade, arm.stain);
  return vec4f(pigment, mix(0.72 + arm.stain*0.28, 1.0, base.a));
}
`;
