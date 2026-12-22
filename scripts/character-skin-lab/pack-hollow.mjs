// Pack Hollow's archived color, depth and visibility beside the four fill materials.
// node scripts/character-skin-lab/pack-hollow.mjs [material-sheet.png] > /tmp/hollow-teeth.png
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const base = 'public/assets/character-skin-lab/hollow-teeth';
const { samples, portrait, width, height } = JSON.parse(readFileSync(base + '.json'));
assert.equal(width, 640);
assert.equal(height, 480);
const size = 1254, stride = size + 264;
const pixels = Buffer.alloc(stride * size * 4);
const ffmpeg = (args, input) => execFileSync('ffmpeg', ['-loglevel', 'error', ...args],
  { input, maxBuffer: pixels.length * 2 });
const sheet = ffmpeg(['-i', process.argv[2] ?? base + '.png', '-vf', 'crop=1254:1254:0:0',
  '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1']);
assert.equal(sheet.length, size * size * 4);
for (let y = 0; y < size; y++) sheet.copy(pixels, y*stride*4, y*size*4, (y+1)*size*4);

const depth = new Float32Array(width*height);
const bits = new Float32Array(Uint32Array.from(samples).buffer);
let k = 0;
for (let j = 0; j < samples.length; j += 3) {
  const i = samples[j], color = samples[j+1];
  depth[i] = 1 / bits[j+2];
  const x = i%width - 254, y = Math.floor(i/width) - 84;
  assert(x >= 0 && x < 132 && y >= 0 && y < 314);
  for (let v = 0; v < 2; v++) for (let u = 0; u < 2; u++) {
    const rgba = color >>> 28 === 1 ? portrait[k++] : (color | 0xff000000) >>> 0;
    pixels.writeUInt32LE(rgba, 4*((2*y+v)*stride+size+2*x+u));
  }
}
assert.equal(k, portrait.length);

// Below the 2× color crop, store view distance in millimetres (RG, little
// endian) and the cosine of the incidence angle (B). The central differences
// span four pixels to avoid treating depth quantization as a steep slope.
for (let j = 0; j < samples.length; j += 3) {
  const i = samples[j], z = depth[i];
  const x = i%width - 254, y = Math.floor(i/width) - 84;
  const at = 4*((628+y)*stride+size+x);
  const dx = depth[i+2]-depth[i-2], dy = depth[i+2*width]-depth[i-2*width];
  const span = 4*z/432.97;
  const interior = [2,-2,2*width,-2*width].every(d => depth[i+d] > 0);
  pixels.writeUInt16LE(Math.round(z*1000), at);
  pixels[at+2] = interior ? Math.round(255*span / Math.hypot(span,dx,dy)) : 0;
  pixels[at+3] = 255;
}
process.stdout.write(ffmpeg(['-f','rawvideo','-pix_fmt','rgba','-s',stride+'x'+size,
  '-i','pipe:0','-frames:v','1','-f','image2pipe','-vcodec','png','pipe:1'], pixels));
