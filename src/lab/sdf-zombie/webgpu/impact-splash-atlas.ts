// src/lab/sdf-zombie/webgpu/impact-splash-atlas.ts
//
// The pixels of the impact splash atlas: 32 procedural liquid masks, painted once at boot. No three import.
//
// Everything that is fixed for a tile (a splat's lobes), for a row (where each finger runs) or for a noise lattice is
// worked out once, not per pixel. impact-splash-atlas.test.ts checks the bytes against the plain per-pixel formula.

export const SPLASH_VARIANTS = 32;
/** The first SPLASH_SHAPES tiles are fans seen from the side, the rest splats seen head on. */
export const SPLASH_SHAPES = 16;
export const SPLASH_W = 96, SPLASH_H = 192;
export const hash = (n: number) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
export const smooth = (x: number) => { x = Math.max(0, Math.min(1, x)); return x*x*(3-2*x); };

/** Value noise over x in [-w, w] + ox and y in [0, h], its lattice hashed up front. */
function latticeNoise(x0: number, x1: number, y1: number, seed: number): (x: number, y: number) => number {
  const ax = Math.floor(x0), nx = Math.floor(x1) - ax + 2, ny = Math.floor(y1) + 2;
  const table = new Float64Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) table[j * nx + i] = hash((ax + i) * 17 + j * 73 + seed);
  return (x, y) => {
    const ix = Math.floor(x), iy = Math.floor(y), a = smooth(x-ix), b = smooth(y-iy), k = iy * nx + ix - ax;
    return (table[k]!*(1-a)+table[k+1]!*a)*(1-b)+(table[k+nx]!*(1-a)+table[k+nx+1]!*a)*b;
  };
}

/** Original masks: branching curved liquid paths, broad connecting lobes,
 * coherent multiscale erosion, and holes. Generated once, never randomised
 * between frames. Transparent gutters prevent adjacent atlas tiles bleeding. */
export function splashAtlasPixels(): Uint8Array<ArrayBuffer> {
  const W = SPLASH_W, H = SPLASH_H, VARIANTS = SPLASH_VARIANTS;
  const data = new Uint8Array(W * VARIANTS * H * 4);
  for (let v=0; v<VARIANTS; v++) {
    const splat = v >= SPLASH_SHAPES;
    const paths = splat ? [] : Array.from({length: 9}, (_,k) => ({
      end: (hash(v*71+k*7)-0.5)*1.7,
      height: 0.42+hash(v*91+k*11)*0.56,
      width: 0.045+hash(v*31+k*19)*0.10,
      bend: (hash(v*59+k*13)-0.5)*0.5,
    }));
    // Head-on splats: separated rounded lobes and torn bridges, rather
    // than a fan of long fingers all rooted on the same straight edge.
    const lobes = !splat ? [] : Array.from({length: 7}, (_,l) => {
      const a=hash(v*19+l*41)*Math.PI*2, r=0.12+hash(v*31+l*13)*0.48;
      return { x: Math.cos(a)*r, y: Math.sin(a)*r, rx: 0.10+hash(v*17+l*53)*0.21, ry: 0.10+hash(v*29+l*7)*0.24 };
    });
    const coarseAt=latticeNoise(4,14,8,v*83), fineAt=latticeNoise(-15,23,31,v*23), holeAt=latticeNoise(-9,9,13,v*53+17);
    const red=105+hash(v*43)*85;
    for (let j=0; j<H; j++) {
      const y=j/(H-1), yy=(y-0.5)*2, ends=smooth(y/0.045)*smooth((1-y)/0.045);
      const row: { center: number; radius: number; tail: number }[] = [];
      for (const path of paths) {
        const t=y/path.height;
        if (t>1.08) continue;
        const radius=path.width*(0.35+0.65*(1-t)) + 0.04*Math.exp(-Math.pow((t-0.86)/0.13,2));
        row.push({ center: path.end*t + path.bend*Math.sin(t*Math.PI), radius: Math.max(0.015,radius), tail: 1-smooth((t-0.94)/0.13) });
      }
      for (let i=0; i<W; i++) {
        const x=(i/(W-1)-0.5)*2;
        let field=0;
        for (const p of row) field=Math.max(field,Math.exp(-Math.pow((x-p.center)/p.radius,2))*p.tail);
        for (const l of lobes) field=Math.max(field, Math.exp(-Math.pow((x-l.x)/l.rx,2)-Math.pow((yy-l.y)/l.ry,2)));
        const coarse=coarseAt(x*5+9,y*8), fine=fineAt(x*19+4,y*31);
        field += (coarse-0.5)*0.65+(fine-0.5)*0.20;
        // Holes and notches divide the broad root into irregular islands.
        field -= smooth((holeAt(x*9,y*13)-0.57)/0.25)*0.75;
        const alpha=smooth((field-0.28)/0.17)*ends*smooth((1-Math.abs(x))/0.06);
        const o=(j*W*VARIANTS+v*W+i)*4;
        data[o]=Math.round(red*(0.65+coarse*0.35)); data[o+1]=3; data[o+2]=8;
        data[o+3]=Math.round(alpha*255);
      }
    }
  }
  return data;
}
