import { afterEach, describe, expect, it, vi } from 'vitest';
import { MARCH_BODY } from './body/entry.wgsl';
import { FLESH_BLOOD, FLESH_NET_COMPOSE, FLESH_NET_FACE_POST, FLESH_NET_FACE_PRE, FLESH_NET_FEATURES, FLESH_NET_INPUTS } from './body/blocks/light/flesh-net.wgsl';
import { FLESH_NET_FN } from './body/blocks/light/flesh-net-weights';
import { FLESH_NETS } from './body/blocks/light/flesh-nets';
import { FLESH_NET, FLESH_NET_LOOKS, fleshNetLook, fleshNetOn } from './flesh-net-flag';
import { HELPERS } from './helpers';

describe('the flesh net is compile-time gated (?fleshnet)', () => {
  it('reads the switch from the query', () => {
    expect(fleshNetOn('')).toBe(false);
    expect(fleshNetOn('?fleshnet=0')).toBe(false);
    expect(fleshNetOn('?fleshnet')).toBe(true);
    expect(fleshNetOn('?level=arena&fleshnet=1')).toBe(true);
  });

  it('is off without ?fleshnet, and the default lab shader carries none of it', () => {
    expect(FLESH_NET).toBe(false);
    expect(FLESH_NET_FEATURES).toBe('');
    expect(FLESH_NET_COMPOSE).toBe('');
    expect(FLESH_NET_FACE_PRE).toBe('');
    expect(FLESH_NET_FACE_POST).toBe('');
    const text = `${HELPERS.join('\n')}\n${MARCH_BODY}`;
    expect(text).not.toContain('fleshNet');
    expect(text).not.toContain('fleshBlood');
    expect(text).not.toContain('nfGate');
    expect(text).not.toContain('nfPaint');
  });

  it('the generated network takes the inputs the shader fills', () => {
    expect(FLESH_NET_FN.startsWith('fn fleshNet(')).toBe(true);
    expect(FLESH_NET_FN).toContain(`x: array<f32, ${FLESH_NET_INPUTS.length}>`);
    expect(FLESH_BLOOD.startsWith('fn fleshBlood(')).toBe(true);
  });
});

describe('?fleshnet=<look> picks a network by the teacher that taught it', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('reads the look from the query, and an unknown name is the first network', () => {
    expect(fleshNetLook('')).toBe(null);
    expect(fleshNetLook('?fleshnet=0')).toBe(null);
    expect(fleshNetLook('?fleshnet')).toBe('flesh');
    expect(fleshNetLook('?fleshnet=1')).toBe('flesh');
    expect(fleshNetLook('?fleshnet=lite&sampling=performance&reproject=60')).toBe('lite');
    expect(fleshNetLook('?fleshnet=wax')).toBe('wax');
    expect(fleshNetLook('?fleshnet=toString')).toBe('flesh');
  });

  it('every look is one function over the same inputs, and no two are the same network', () => {
    expect(Object.keys(FLESH_NETS).sort()).toEqual([...FLESH_NET_LOOKS].sort());
    for (const look of FLESH_NET_LOOKS) {
      expect(FLESH_NETS[look].startsWith('fn fleshNet(')).toBe(true);
      expect(FLESH_NETS[look]).toContain(`x: array<f32, ${FLESH_NET_INPUTS.length}>`);
    }
    expect(new Set(Object.values(FLESH_NETS)).size).toBe(FLESH_NET_LOOKS.length);
  });

  it.each(['', '?fleshnet=lite', '?fleshnet=1', '?fleshshader=corpse'])('offers both networks live on game boot %s', async search => {
    vi.resetModules();
    vi.stubGlobal('location', { pathname: '/sdf-game.html', search });
    const { HELPERS: helpers } = await import('./helpers');
    const text = helpers.join('\n');
    expect(helpers).toContain(FLESH_NETS.flesh);
    expect(helpers).toContain(FLESH_NETS.lite.replace('fn fleshNet(', 'fn fleshNetLite('));
    expect(text.match(/fn fleshNet(Lite)?\(/g)).toHaveLength(2);
    expect(text).toContain('if (mode > 3.5) { return fleshNet(x); }');
    expect(text).toContain('return fleshNetLite(x);');
  });

  it.each(['wax', 'lite'] as const)('compiles only the selected %s network', async look => {
    vi.resetModules();
    vi.stubGlobal('location', { pathname: '/sdf-lab-webgpu.html', search: `?fleshnet=${look}&sampling=performance&reproject=60` });
    const { HELPERS: helpers } = await import('./helpers');
    const { FLESH_NETS: nets } = await import('./body/blocks/light/flesh-nets');
    const text = helpers.join('\n');
    expect(text).toContain(nets[look]);
    expect(text).not.toContain(nets.flesh);
    expect(text.split('fn fleshNet(').length).toBe(2);
  });
});

describe('with ?fleshnet the network keeps the face sheet', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  // The zombie's face is a sheet MULTIPLIED into the albedo (face.wgsl.ts, mode 1). The network never reads the
  // albedo, so without this its flesh had the head's relief and glowing eyes but no painted sockets, nose or mouth.
  it('takes the face layer\'s change to the albedo and multiplies the network\'s answer by it', async () => {
    vi.resetModules();
    vi.stubGlobal('location', { search: '?fleshnet=1' });
    const { MARCH_BODY: body } = await import('./body/entry.wgsl');
    const { FACE_LAYER_WGSL } = await import('./body/face.wgsl');
    const face = body.indexOf(FACE_LAYER_WGSL);
    const before = body.indexOf('let nfAlbPre = albedo;');
    const after = body.indexOf('let nfPaint = ');
    const used = body.lastIndexOf('nfPaint');
    expect(face).toBeGreaterThan(0);
    expect(before).toBeGreaterThan(0);
    expect(before).toBeLessThan(face);
    expect(after).toBeGreaterThan(face + FACE_LAYER_WGSL.length - 1);
    // ... and the compose, further down, is where it is used.
    expect(used).toBeGreaterThan(body.indexOf('let nfLit = '));
  });

  // A painted part is "the cloth" to a player (paint-char.wgsl.ts): the soldier's green thighs are his trousers. The
  // network knows no paint, so it shaded them as bare skin. Paint keeps the old shading; the hole a wound tears in
  // it (the same reveal as the paint's own) is flesh and goes to the network.
  it('leaves an intact painted part on the old shading', async () => {
    vi.resetModules();
    vi.stubGlobal('location', { search: '?fleshnet=1' });
    const { MARCH_BODY: body } = await import('./body/entry.wgsl');
    const gate = body.slice(body.indexOf('let nfGate = '), body.indexOf(';', body.indexOf('let nfGate = ')));
    expect(gate).toContain('painted');
    expect(gate).toContain('nfReveal');
    expect(body).toContain('let nfReveal = smoothstep(0.30, 0.42, wm)');
  });
});
