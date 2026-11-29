import { afterEach, describe, expect, it, vi } from 'vitest';
import { MARCH_BODY } from './body/entry.wgsl';
import { FLESH_SHADER_COMPOSE, FLESH_SHADER_SURFACE } from './body/blocks/light/flesh-shader.wgsl';
import { FLESH_LAYER, FLESH_SHADER, fleshShaderOn } from './flesh-net-flag';
import { HELPERS } from './helpers';

const boot = async (search: string) => {
  vi.resetModules();
  vi.stubGlobal('location', { search });
  const { MARCH_BODY: body } = await import('./body/entry.wgsl');
  const { HELPERS: helpers } = await import('./helpers');
  return { body, helpers: helpers.join('\n') };
};

describe('the plain flesh shader is compile-time gated (?fleshshader)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('reads the switch from the query', () => {
    expect(fleshShaderOn('')).toBe(false);
    expect(fleshShaderOn('?fleshshader=0')).toBe(false);
    expect(fleshShaderOn('?fleshshader')).toBe(true);
    expect(fleshShaderOn('?level=arena&fleshshader=1')).toBe(true);
    expect(fleshShaderOn('?fleshnet=1')).toBe(false);
  });

  it('is off without ?fleshshader, and the shipped shader text carries none of it', () => {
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
