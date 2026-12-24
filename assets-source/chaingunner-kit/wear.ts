// Bake the chaingunner's kit. Tile coordinates here start at the top of the
// PNG. The Blender kit compiler expects tile rectangles from the bottom.
import { readFileSync, writeFileSync } from 'node:fs';
import { hash, noise } from '../../scripts/lib/chaingunner-metal';
import { writePng } from '../../scripts/lib/png-write.mjs';

const base = '.lab-tmp/chaingunner';
const size = 512, pad = 5;
const color = Buffer.alloc(size*size*4, 255);
const mr = Buffer.alloc(color.length, 255);
const normal = Buffer.alloc(color.length, Buffer.from([128,128,255,255]));
const tiles: Record<string, number[]> = {};
const clamp = (v: number) => Math.max(0,Math.min(1,v));
const mix = (a: number,b: number,t: number) => a+(b-a)*t;
const bell = (x: number) => Math.exp(-x*x);
const byte = (x: number) => Math.round(255*clamp(x));
type RGB = [number,number,number];

// A scuff strips pigment on the metal but exposes lighter fibres on leather.
// The same masks drive albedo, reflectivity and shallow surface relief.
function tile(name: string, x0: number, y0: number, w: number, h: number,
              rgb: RGB, metal: number, rough: number) {
  const W = w-2*pad, H = h-2*pad;
  tiles[name] = [x0+pad,size-y0-h+pad,W,H];
  const enamel = name === 'pot' || name === 'knee';
  const hide = name === 'leather' || name === 'boot' || name === 'cable';
  const brass = name === 'brass';
  const lift = new Float32Array(W*H);
  const cutColor = hide ? [152,104,67] : brass ? [234,173,82] : [133,127,113];
  const rustColor = hide ? [36,20,13] : brass ? [59,46,28] : [104,45,19];
  for (let y=0; y<H; y++) for (let x=0; x<W; x++) {
    const u=(x+.5)/W, v=(y+.5)/H, t=v+y0*.06+x0*.025;
    const stain=noise(u,t,W/18|0,H/22|0), patina=noise(u,t,W/7|0,H/8|0);
    const grain=noise(u,t,W/3|0,H/3|0), grit=hash(x+x0,y+y0);
    const edge=Math.min(v,1-v);
    const shoulder = name === 'pot' ? bell((v-.75)/.035) : 0;
    const exposed = Math.exp(-edge*17) + .56*shoulder;
    const damage = .27*stain+.27*patina+.24*grain+.22*grit + .19*exposed;
    // Hand-placed clusters on the temples, off the central brass insignia.
    const temple = name === 'pot' ? bell((u-.382)/.062)*bell((v-.50)/.35)
      + bell((u-.665)/.032)*bell((v-.67)/.25) : 0;
    const strip = damage + .145*temple + (name==='toe' ? .034 : 0);
    const chip = clamp((strip-.73)*22);
    const oxide = clamp((strip-.603)*13);
    // Interrupted gouges run diagonally across the enamel. Longer horizontal
    // folds and double stitch rows break up the oiled leather.
    const scratch = Math.abs(Math.sin(Math.PI*(u*17+v*1.85+.24*stain)));
    const dirt = clamp((.37 - stain)*4) * clamp((.63 - patina)*3);
    const scoring = clamp(1-scratch*6)*clamp((patina-.36)*4);
    const crease = hide ? bell((v-.64-.036*Math.sin(u*6*Math.PI)-.022*stain)/.029)
      + .65*bell((v-.72-.022*Math.sin(u*6*Math.PI)-.02*stain)/.018) : 0;
    const stitch = hide && name!=='cable' && (x%10)<6 ? bell((edge-.085)/.014) : 0;
    const wear = Math.max(chip,scoring*.85,stitch*.78);
    const grime = .45*dirt + .32*bell((edge-.044)/.034) + .28*crease
      + (name==='boot' || name==='toe' ? .48*v*v : 0);
    const light = (.36+.64*stain+.32*patina+.31*(grain-.5)+.41*(grit-.5))*(1-grime);
    const p = 4*((y0+y+pad)*size+x0+x+pad);
    for(let c=0; c<3; c++){
      const aged = mix(rgb[c]!*light, rustColor[c]!*(.48+.7*grain), oxide);
      color[p+c] = byte(mix(aged,cutColor[c]!*(.65+.55*grit)*(1-.55*grime),wear)/255);
    }
    mr[p+1] = byte(mix(rough+.19*oxide+.18*(grain-.5)+.11*grime,hide ? .68 : .44,wear));
    mr[p+2] = byte(hide ? metal : mix(metal*(1-.86*oxide),.53,wear));
    lift[y*W+x] = (.12*patina+.09*grain+.055*grit) - (enamel ? .22 : .12)*chip
      - .18*scoring + .22*stitch - .32*crease;
  }
  for (let y=0; y<H; y++) for (let x=0; x<W; x++) {
    const i = y*W+x, p = 4*((y0+y+pad)*size+x0+x+pad);
    const dx = lift[y*W+(x+W-1)%W]! - lift[y*W+(x+1)%W]!;
    const dy = lift[Math.min(i+W,(H-1)*W+x)]! - lift[Math.max(i-W,x)]!;
    const n = Math.hypot(dx,dy,1);
    normal[p] = byte(.5+.5*dx/n);
    normal[p+1] = byte(.5+.5*dy/n);
    normal[p+2] = byte(.5+.5/n);
  }
  // Repeat across the cylindrical seam and clamp the top/bottom into the gutter.
  for(let y=-pad;y<H+pad;y++) for(let x=-pad;x<W+pad;x++) {
    if(x>=0 && y>=0 && x<W && y<H) continue;
    const dst=4*((y0+y+pad)*size+x0+x+pad);
    const src=4*((y0+Math.max(0,Math.min(y,H-1))+pad)*size+x0+(x+W)%W+pad);
    for (const map of [color,mr,normal]) map.copy(map,dst,src,src+4);
  }
}

tile('pot',     0,  0,512,120,[ 62, 71, 58],.40,.50);
tile('knee',    0,120,256,120,[ 58, 66, 54],.40,.51);
tile('boot',  256,120,256,120,[ 81, 52, 35],.04,.60);
tile('leather', 0,240,512, 88,[ 78, 49, 31],.04,.53);
tile('iron',    0,328,256, 88,[ 57, 55, 51],.51,.46);
tile('brass', 256,328,256, 88,[179,123, 49],.57,.38);
tile('cable',   0,416,256, 96,[ 46, 39, 31],.07,.55);
tile('toe',  256,416,256, 96,[ 51, 48, 44],.38,.54);
tiles.chrome = tiles.iron!;
const parts = JSON.parse(readFileSync(base+'-tiles.json','utf8'));
const surface = {color:'chaingunner-kit-color.png', metalRough:'chaingunner-kit-mr.png'};
writeFileSync(base+'-normal.json',JSON.stringify({size,parts,tiles,surface}));
writeFileSync(base+'-normal.png',writePng(size,size,normal));
writeFileSync('.lab-tmp/'+surface.color,writePng(size,size,color));
writeFileSync('.lab-tmp/'+surface.metalRough,writePng(size,size,mr));
