import { afterEach, describe, expect, it, vi } from 'vitest';
import { MARCH_BODY } from './body/entry.wgsl';
import { FLESH_SHADER_COMPOSE, FLESH_SHADER_SURFACE } from './body/blocks/light/flesh-shader.wgsl';
import { FLESH_LAYER, FLESH_SHADER, FLESH_SHADER_CORPSE, fleshShaderCorpseOn, fleshShaderOn } from './flesh-net-flag';
import { HELPERS } from './helpers';

const boot = async (search: string, pathname = '') => {
  vi.resetModules();
  vi.stubGlobal('location', { search, pathname });
  const { MARCH_BODY: body } = await import('./body/entry.wgsl');
  const { HELPERS: helpers } = await import('./helpers');
  return { body, helpers: helpers.join('\n') };
};

describe('the plain flesh shader in the game and standalone comparisons', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('guards the wound-list scan and corpse tint with the live mode on the game page', async () => {
    const { body } = await boot('', '/sdf-game.html');
    expect(body).toContain('fleshMode: f32,');
    const gate = body.indexOf('if (fleshMode > 0.5 && fshOn)');
    expect(gate).toBeGreaterThan(0);
    expect(body.indexOf('let nfBlood = fleshBlood(')).toBeGreaterThan(gate);
    expect(body).toContain('if (fleshMode > 1.5 &&');
    expect(body.match(/let nfBlood = fleshBlood/g)).toHaveLength(1);
    expect(body).toContain('if (fleshMode > 2.5 &&');
    expect(body).toContain('if (netGate > 0.0)');
    expect(body.match(/shadeFleshNet\(nfX, fleshMode\)/g)).toHaveLength(2);
  });

  it('shades splash roots on original flesh with separate proximity and own-part stain distances', async () => {
    const { body } = await boot('', '/sdf-game.html');
    expect(body).toContain('let crownDist = crwAtC.xz;');
    expect(body).toContain('if (fleshMode < 0.5 && !crwHit && crownDist.x <');
    expect(body.indexOf('let crownDist')).toBeGreaterThan(body.indexOf('fleshLit = fleshLit + (listDiff'));
    expect(body.indexOf('let crownDist')).toBeLessThan(body.indexOf('softShoulder(fleshLit.x'));
    expect(body).toContain('let soaked = 1.0 - smoothstep(0.006, 0.04, crownDist.y);');
  });

  it('uses the crown distance directly when saw walls are disabled', async () => {
    const plain = await boot('?saw=plain');
    expect(plain.body).toContain('let crownDist = crwAt.xz;');
    expect(plain.body).not.toContain('fleshMode < 0.5');
  });

  it.each(['?crown=off', '?crown=off&saw=plain', '?fleshnet=lite', '?fleshshader=corpse'])('omits crown contact in the static %s shader', async query => {
    expect((await boot(query)).body).not.toContain('let crownDist');
  });

  it('retains the neural comparison and lab shader paths', async () => {
    for (const [path, query] of [['/sdf-game.html', '?fleshnet=1&fleshshader=corpse'],
      ['/sdf-game.html', '?fleshnet=wax'], ['/sdf-lab-webgpu.html', '?fleshshader=1']]) {
      const { body } = await boot(query!, path);
      expect(body).not.toContain('fleshMode: f32');
      expect(body).toContain('let nfBlood = fleshBlood(');
    }
  });

  it('reads the switch from the query', () => {
    expect(fleshShaderOn('')).toBe(false);
    expect(fleshShaderOn('?fleshshader=0')).toBe(false);
    expect(fleshShaderOn('?fleshshader')).toBe(true);
    expect(fleshShaderOn('?level=arena&fleshshader=1')).toBe(true);
    expect(fleshShaderOn('?fleshnet=1')).toBe(false);
  });

  it('omits the shader on lab pages without ?fleshshader', () => {
    expect(FLESH_SHADER).toBe(false);
    expect(FLESH_LAYER).toBe(false);
    expect(FLESH_SHADER_SURFACE).toBe('');
    expect(FLESH_SHADER_COMPOSE).toBe('');
    const text = `${HELPERS.join('\n')}\n${MARCH_BODY}`;
    expect(text).not.toContain('fshOn');
    expect(text).not.toContain('fshCoat');
    expect(text).not.toContain('fleshBlood');
    expect(text).not.toContain('nfGate');
  });

  // The whole point of this switch: the blood layer and the wound's look WITHOUT the network, so its cost can be told
  // apart from the network's.
  it('alone, carries the blood layer and no network', async () => {
    const { body, helpers } = await boot('?fleshshader=1');
    expect(helpers).toContain('fn fleshBlood(');
    expect(helpers).not.toContain('fn fleshNet(');
    expect(body).toContain('fleshBlood(');
    expect(body).not.toContain('fleshNet(');
    expect(body).not.toContain('nfPaint');
    expect(body).toContain('let fshOn = ');
    // Mode 46 is the old shading, as with the network.
    const on = body.slice(body.indexOf('let fshOn = '), body.indexOf(';', body.indexOf('let fshOn = ')));
    expect(on).toContain('45.5');
    expect(body).toContain('debugCfg.x > 0.5 && !(debugCfg.x > 45.5 && debugCfg.x < 46.5)');
  });

  // It works on the albedo and adds a highlight, so the layers the network drops (face paint, mottle, grain, soot)
  // are still under it.
  it('changes the albedo before the lighting and adds its highlight to the lit sum', async () => {
    const { body } = await boot('?fleshshader=1');
    const surface = body.indexOf('let fshOn = ');
    const sum = body.indexOf('var fleshLit = albedo * ');
    expect(surface).toBeGreaterThan(0);
    expect(body.indexOf('albedo = ', surface)).toBeLessThan(sum);
    expect(body.indexOf('fleshLit = fleshLit + fsh', sum)).toBeGreaterThan(sum);
  });

  it('with ?fleshnet too, the network is the frame and mode 50 is the plain shader', async () => {
    const { body, helpers } = await boot('?fleshnet=1&fleshshader=1');
    expect(helpers).toContain('fn fleshNet(');
    const on = body.slice(body.indexOf('let fshOn = '), body.indexOf(';', body.indexOf('let fshOn = ')));
    expect(on).toContain('49.5');
    expect(on).not.toContain('45.5');
    // The network stands down in mode 50, and the debug heatmap leaves that frame alone.
    const net = body.slice(body.indexOf('if (nfGate > 0.0'), body.indexOf('{', body.indexOf('if (nfGate > 0.0')));
    expect(net).toContain('49.5');
    expect(body).toContain('!(debugCfg.x > 49.5 && debugCfg.x < 50.5)');
  });
});

describe('the corpse skin is an option of the plain shader (?fleshshader=corpse)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('reads the option from the query, and it turns the plain shader on', () => {
    expect(fleshShaderCorpseOn('')).toBe(false);
    expect(fleshShaderCorpseOn('?fleshshader')).toBe(false);
    expect(fleshShaderCorpseOn('?fleshshader=1')).toBe(false);
    expect(fleshShaderCorpseOn('?fleshshader=corpse')).toBe(true);
    expect(fleshShaderOn('?fleshshader=corpse')).toBe(true);
    expect(FLESH_SHADER_CORPSE).toBe(false);
  });

  it('the plain shader without the option carries none of it', async () => {
    const { body } = await boot('?fleshshader=1');
    expect(body).not.toContain('fshSkin');
    expect(body).not.toContain('fshDead');
    expect(body).not.toContain('54.5');
  });

  // It works from the body's own colour (a grey of ITS albedo, then a tint), so it is not one skin colour for every
  // character the way the 'pale' flesh look is; and it leaves open flesh's place to the wound's own layers.
  it('retints the skin from the body\'s own colour before the lighting, and takes the shine off after it', async () => {
    const { body } = await boot('?fleshshader=corpse');
    const dead = body.indexOf('var fshDead = mix(fshA, vec3<f32>(fshGrey)');
    const sum = body.indexOf('var fleshLit = albedo * ');
    expect(dead).toBeGreaterThan(0);
    expect(dead).toBeLessThan(sum);
    expect(body).toContain('let fshGrey = dot(fshA, ');
    // Whole skin only: the weight falls to nothing where the crater has dug in or the wound mask is up, and on char.
    expect(body).toContain('fshSkin = (1.0 - max(smoothstep(0.01, 0.05, fshDrn), smoothstep(0.33, 0.42, wm))) * (1.0 - cm);');
    const matte = body.indexOf('fleshLit = mix(fleshLit, albedo * (amb + flashDirect + diff * wShadow * lvl * keyI * keyC + listDiff) * ao, fshSkin * ');
    expect(matte).toBeGreaterThan(sum);
    // Before the wet coat's highlight is added, so a wound stays wet on matte skin.
    expect(matte).toBeLessThan(body.indexOf('fleshLit = fleshLit + fshCoat'));
  });

  it('mode 55 is the plain shader without it: alone, and beside the network', async () => {
    const alone = await boot('?fleshshader=corpse');
    expect(alone.body).toContain('if (!(debugCfg.x > 54.5 && debugCfg.x < 55.5)) {');
    const on = (body: string) => body.slice(body.indexOf('let fshOn = '), body.indexOf(';', body.indexOf('let fshOn = ')));
    expect(on(alone.body)).toContain('45.5');
    expect(alone.body).toContain('debugCfg.x > 0.5 && !(debugCfg.x > 45.5 && debugCfg.x < 46.5) && !(debugCfg.x > 54.5 && debugCfg.x < 55.5)');
    const both = await boot('?fleshnet=1&fleshshader=corpse');
    // The plain shader is the frame in 50 (with the skin) and in 55 (without), and the network stands down in both.
    expect(on(both.body)).toContain('49.5');
    expect(on(both.body)).toContain('54.5');
    const net = both.body.slice(both.body.indexOf('if (nfGate > 0.0'), both.body.indexOf('{', both.body.indexOf('if (nfGate > 0.0')));
    expect(net).toContain('49.5');
    expect(net).toContain('54.5');
  });
});
