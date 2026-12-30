// scripts/windlass-skin.ts
//
// Bake Windlass's interleaved tendons and clay light to the Iron Mauler v3 atlas.
// npx tsx scripts/windlass-skin.ts after any change to the bind skeleton.

import { readFileSync, writeFileSync } from 'node:fs';
import { buildFromBlob, buildRegions } from '../src/lab/sdf-zombie/body-normal-bake/regions';
import { sidecar, writeHeader } from '../src/lab/sdf-zombie/body-normal-bake/header';
// @ts-expect-error -- plain .mjs encoder
import { writePng } from './lib/png-write.mjs';

const name = process.argv[2] ?? 'windlass';
const bore = ['windlass-bore', 'windlass-bristle', 'windlass-raker', 'windlass-orb', 'windlass-iris', 'windlass-augur'].includes(name);
const yoke = name === 'windlass-yoke' || bore;
if (!yoke && name !== 'windlass') throw new Error('Expected a Windlass character ID');
const body = buildFromBlob(readFileSync('src/lab/sdf-zombie/characters/' + name + '.blob', 'utf8'));
if (body.errors.length) throw new Error(body.errors.join('\n'));
const W = 512;
const { regions, height: H } = buildRegions(body, {
  torsoRows: 320, torsoAxis: '0,2.12,0.17:0,0.81,0',
  limbs: ['skull:1.38:-1.1:0.30:144', ...['l','r'].flatMap(s => [
    'upperArm.'+s+':-0.42:1.28:0.297:224', 'thigh.'+s+':-0.37:1.28:0.25:216',
    'shin.'+s+':-0.23:1.12:0.195:164',
  ]), 'foreArm.l:-0.23:1.37:0.205:188'],
});

// Angle in radians away from the front, centre row fraction, half angle,
// half length, height in mm, twist over a half length, bow at the belly.
// In each fan the long heads cross above the short heads on the way to bone.
type Bundle = [number,number,number,number,number,number?,number?];
const groups: Record<string, [number, Bundle[]]> = {
  torso: [.30, [
    // A fork at the sternum. The fan sweeps OUT under the clavicle.
    [.52,.286,.53,.086,36,-.44,.055], [.56,.37,.53,.113,52,-.43,.08],
    [.59,.445,.53,.103,42,-.36,.13], [1.06,.287,.41,.193,35,.45,-.09],
    [1.51,.374,.32,.2,36,.33,.06],
    // Interlock the saw edges of the ribs with the external oblique.
    [1.19,.485,.33,.071,25,-.34],[1.14,.556,.35,.072,24,-.34],
    [1.12,.634,.32,.074,24,-.37],[1.31,.714,.43,.166,31,-.45,.13],
    [.76,.749,.20,.194,25,-.33,-.06],[.55,.747,.105,.15,11,-.19],
    [.28,.554,.29,.071,20,-.05],[.25,.655,.26,.067,22,-.07],
    [.227,.763,.212,.119,18,-.026],[.75,.86,.54,.097,29,-.41],
    // Split nape, folded scapulae and a deep V around the winding gear.
    [2.64,.158,.43,.139,46,-.48,.12], [1.97,.261,.422,.162,39,-.41,-.05],
    [2.36,.32,.55,.126,53,.51,-.09], [2.32,.422,.48,.129,46,.48,.052],
    [1.953,.53,.43,.187,42,.49,.02],[2.37,.583,.35,.21,36,.37,-.06],
    [2.877,.65,.193,.255,31,.13,-.046], [2.09,.738,.318,.103,22,.37],
    [2.568,.855,.589,.157,37,.26,.04],
  ]],
  upperArm: [.18, [
    [3.06,1,.86,.156,19,.11],
    [.18,.274,.58,.24,39,.53,-.19], [1.035,.297,.615,.282,53,-.17,.135],
    [1.984,.282,.585,.241,43,-.64,-.04], [2.613,.372,.41,.229,27,-.41],
    [-.26,.637,.735,.283,48,.456,-.07],[.62,.714,.291,.236,23,.037,.094],
    [1.33,.683,.53,.287,36,-.36,.182], [2.308,.632,.582,.274,42,.52,.06],
    [-2.874,.669,.648,.314,37,-.41,-.05],[-1.537,.574,.647,.29,28,.36],
  ]],
  foreArm: [.123, [
    [3.08,.022,.93,.162,18],
    [.28,.362,.568,.355,37,-.615,.24], [1.16,.386,.336,.378,27,-.553,.088],
    [1.938,.388,.538,.357,26,-.46,.12], [2.899,.393,.65,.352,28,.462],
    [-1.957,.418,.64,.348,23,-.417],[-.807,.313,.516,.29,21,.28,-.085],
    [-.46,.846,.418,.168,18,-.075],[.334,.847,.394,.165,18],[1.11,.836,.353,.175,15,.16],
  ]],
  thigh: [.17, [
    [2.63,.059,.783,.188,32,.263],[-2.55,.104,.702,.161,27,-.17],
    [.158,.51,.47,.434,42,-.395,.222], [1.068,.482,.62,.394,44,-.56,.18],
    [-.632,.642,.462,.313,35,.196,-.17], [1.879,.55,.294,.387,21,-.34,.041],
    [2.558,.526,.617,.4,42,.361,.136],[-2.689,.519,.584,.427,39,-.462],
    [-1.61,.473,.576,.343,26,.37],[-.012,.934,.519,.126,21],
  ]],
  shin: [.117, [
    [.035,.016,.948,.149,22],
    [.118,.488,.37,.486,21,-.179], [.947,.483,.559,.423,26,-.41,.184],
    [2.351,.376,.748,.325,34,.37,.196],[-2.56,.414,.72,.374,39,-.31,-.14],
    [-1.28,.492,.548,.414,24,.38],[-.559,.417,.173,.274,11,.19],
  ]],
  skull: [.157, [
    [.241,.271,.169,.229,19,.145], [.668,.232,.273,.198,16,-.181,.114],
    [.523,.351,.451,.079,21,-.34], [.966,.537,.339,.117,17,-.16],
    [.313,.554,.162,.109,11,.099], [.12,.491,.103,.14,9,-.05],
    [.826,.689,.217,.15,14,-.21],[.236,.84,.21,.119,13,.094],
    [1.59,.421,.365,.221,20,-.19], [2.462,.49,.534,.351,26,.42],
  ]],
};

if (yoke) {
  // Thin layers travel across the front, then turn down into two long cords.
  // Keep the rear fan around the shared gear and let the sling cross below it.
  groups.torso![1] = [
    [.52,.267,.39,.103,32,-.4], [.59,.34,.38,.102,32,-.52,-.05],
    [.61,.392,.39,.093,35,-.5,.053], [.59,.45,.35,.104,28,-.54,.096],
    [.68,.488,.27,.096,24,-.469,.049], [1.32,.324,.31,.191,39,.37],
    [1.197,.535,.358,.054,19,-.29], [1.118,.59,.327,.053,24,-.284],
    [1.082,.646,.272,.06,18,-.302], [1.278,.694,.355,.17,27,-.295,.15],
    [.322,.619,.182,.229,28,.064,.036], [.115,.621,.082,.178,13,-.054],
    [.636,.671,.181,.207,23,-.315,-.044], [.843,.728,.172,.151,21,-.333],
    [.48,.808,.482,.076,25,-.47,.124], [.41,.859,.448,.072,22,-.41,.12],
    ...groups.torso![1].filter(([angle]) => angle > 1.9),
  ];
  groups.upperArm![1].push([.547,.236,.254,.215,41,.403,-.22],
    [.968,.316,.271,.269,49,-.275,.133],[-.573,.635,.25,.321,39,.62,-.052]);
  groups.thigh![1].push([.549,.478,.217,.403,37,-.47,.13],[-.228,.44,.18,.317,33,-.362,.16]);
  groups.shin![1].push([-.313,.595,.21,.454,21,.187],[.48,.576,.172,.466,17,-.315]);
}

if (bore) {
  // Furrow's narrow curved heads climb out of the sternum and feed into
  // a split deltoid. Alternate sweeps form the ridges along the flank.
  groups.torso![1] = [
    [.58,.283,.34,.089,26,-.38,-.14], [.596,.339,.338,.096,31,-.46,-.072],
    [.599,.387,.33,.088,34,-.53,.009], [.616,.435,.31,.086,31,-.514,.063],
    [.626,.486,.28,.099,27,-.46,.137], [.674,.541,.275,.101,24,-.42,.159],
    [1.178,.321,.293,.182,37,.367,-.108],
    [.327,.63,.188,.203,32,.078,.043],[.125,.61,.081,.182,13,-.04],
    [.626,.647,.157,.194,25,-.27,.078],[.89,.707,.208,.149,29,-.39],
    [1.197,.533,.281,.061,19,-.276],[1.145,.585,.315,.06,22,-.307],
    [1.093,.644,.316,.073,27,-.362],[1.279,.69,.31,.163,32,-.297,.117],
    [.375,.759,.37,.077,19,-.401,.088],[.513,.814,.45,.08,25,-.327],
    ...groups.torso![1].filter(([angle])=>angle>1.9),
  ];
  groups.upperArm![1] = [
    [.203,.235,.299,.213,34,.493,-.23],[.693,.24,.272,.265,36,-.141,.227],
    [1.25,.28,.316,.246,43,-.466,.173],[1.8,.248,.365,.236,31,-.58,.054],
    [2.39,.364,.379,.235,32,-.719],[-.404,.62,.418,.267,41,.427,-.21],
    [.333,.666,.299,.289,29,.219,-.131],[.759,.622,.311,.262,26,-.109,.096],
    [1.286,.673,.369,.301,35,-.472,.194],[2.062,.603,.45,.243,41,.48,.16],
    [2.721,.612,.361,.252,32,.38,.097],[-2.692,.604,.492,.326,39,-.423],
    [-1.636,.566,.42,.293,24,.244],[3.06,1,.86,.156,19,.11],
  ];
  groups.foreArm![1].push([-.123,.482,.217,.431,34,-.661,.133],
    [.631,.52,.22,.452,31,-.82,.175],[1.42,.553,.236,.441,25,-.71,.106]);
  groups.thigh![1].push([.044,.552,.225,.436,43,-.396,.104],[.927,.543,.217,.432,41,-.425,.092]);
}

const { PI, sin, cos, abs, sqrt, min, max, hypot } = Math;
const sat = (v: number) => max(0,min(1,v));
const byte = (v: number) => Math.round(255*sat(v));
const rgba = new Uint8Array(W*H*8);
writeHeader(rgba, W, regions);
rgba[2] = 3;
for (const region of regions) {
  const { label, rows, row0, head, tail } = region;
  const part = label.split('.')[0]!;
  const [radius, bundles] = groups[part]!;
  const length = hypot(...tail.map((v,i) => v-head[i]!));
  const dx = radius*2*PI/W, dy = length/rows;
  // Overrun the joint on both charts. An elbow, kneecap or haunch
  // bulges past the end plane, especially on the outside of a bend.
  const band: Record<string, [number,number]> = {
    upperArm: [-.04,1.70], foreArm: [-.19,1.60], thigh: [-.23,1.65], shin: [-.19,1.35],
  };
  const [offset, span] = band[part] ?? [0,1];
  const extent = { upperArm: 1.40, foreArm: 1.36, thigh: 1.20, shin: 1.05 }[part] ?? 1;
  const relief = new Float32Array(rows*W);
  const bulk = new Float32Array(rows*W);
  const flush = new Float32Array(rows*W);
  for (let y=0; y<rows; y++) for (let x=0; x<W; x++) {
    const i = y*W+x, th = ((x+.5)/W-.5)*2*PI, t = (offset+span*(y+.5)/rows)/extent;
    const a = label.endsWith('.r') ? -th : label.endsWith('.l') ? th : abs(th);
    const u = sin(th)*radius, w = cos(th)*radius, v = (y+.5)/rows*length;
    // Break the mirror at the waist. One side of the chest is hauling up
    // against the ram, the other settles. Keep the seam at pi continuous.
    const pull = part==='torso' ? .041*sin(th)*sin(PI*t) : 0;
    const ripple = sin(45*u-33*v+22*w)*cos(38*w-27*v);
    const clay = sin(78*u+106*w-43*v)+cos(103*v+56*u+2*ripple)+cos(137*w-74*u-26*v);
    let h = 0, fibre = 0, cleft = 0;
    for (const [angle,centre,width,span,peak,twist=0,bow=0] of bundles) {
      const b = (t-centre+pull+.004*ripple+.0018*clay)/span;
      if (abs(b)>=1) continue;
      let d = a-angle-b*twist-(1-b*b)*bow+.026*ripple+.008*clay;
      if (abs(d)>PI) d -= Math.sign(d)*2*PI;
      const q = 1-b*b-(d/width)**2;
      if (bore) {
        // A tapered undercut follows the trailing edge of each bundle.
        const edge = (d/width - sqrt(1-b*b)) * width * radius;
        cleft = max(cleft, (1-b*b)**2 / (1+(edge/.009)**2));
      }
      if (q<=0) continue;
      const m = peak*q*q/(.27+.73*q);
      if (m>h) {
        // Fine fibres bend along the dominant bundle and converge at its ends.
        const f = d*radius*278/(1-.38*b*b) / (yoke ? hypot(1,twist*radius/(span*length)) : 1);
        fibre = sqrt(q)*(.82*sin(f)+.48*sin(1.61*f+.72*ripple));
      }
      h = max(h,m) + max(0,3-abs(m-h))**2/12;
    }
    const valley = part==='torso' ? sat((.65-a)*4)*sat((t-.46)*12)*sat((.91-t)*11) : 0;
    if (bore && part==='upperArm') {
      // Hook the leading splits over the shoulder dome. They should
      // remain legible in a front view, even when the arms hang low.
      const arc = a-.24+.41*sin(7*t)-.055*ripple;
      const taper = sat((t+.035)*9)*sat((.51-t)*8);
      cleft = max(cleft,taper/(1+(sin(5.5*arc)/.32)**2));
    }
    h -= 12*cleft;
    bulk[i] = sat(h/(part==='skull'?14:33));
    relief[i] = .001*(h + (yoke ? 1.64 : 1)*fibre + .49*clay + .29*sin(237*v+2*clay+134*u));
    flush[i] = sat(.35*cleft+.61*valley+.23*ripple+.15*clay+.11*fibre);
  }
  for (let y=0; y<rows; y++) for (let x=0; x<W; x++) {
    const i = y*W+x, j = (row0*W+i)*4;
    const fade = sat(min(y,rows-1-y)*dy/.033);
    const nx = (relief[i+(x===0?W-1:-1)]!-relief[i+(x===W-1?1-W:1)]!)/(2*dx)*fade;
    const ny = y && y<rows-1 ? (relief[i+W]!-relief[i-W]!)/(2*dy)*fade : 0;
    const z = 1/hypot(nx,ny,1);
    rgba.set([byte(.5+.5*nx*z),byte(.5+.5*ny*z),byte(.5+.5*z),255],j);
    // Broad overhead clay bounce and red occlusion. Keep real highlights live.
    const crown = sqrt(bulk[i]!);
    const fill = bore ? .446+.766*crown+.36*ny*z-.149*flush[i]!
      : (yoke ? .29+.96*crown : .38+.79*crown)+.4*ny*z-.19*flush[i]!;
    const raw = .39*flush[i]!+.17*(1-crown);
    rgba.set([byte(.5*fill),byte(.5*fill*(1-raw)),byte(.5*fill*(1-.71*raw)),byte(fade)],j+W*H*4);
  }
}
const out = 'public/assets/lab/' + name + '-body-n';
writeFileSync(out+'.png', writePng(W,H*2,rgba));
const meta = { ...sidecar(name,W,H*2,regions), version: 3, generator: 'scripts/windlass-skin.ts' };
writeFileSync(out+'.json', JSON.stringify(meta,null,2)+'\n');
