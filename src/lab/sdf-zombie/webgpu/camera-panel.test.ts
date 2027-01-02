// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { CAMERA_ARTEFACTS, CAMERA_SOLO, parseCameraLook, type CameraTerms } from '../camera-look';
import { createCameraPanel } from './camera-panel';

it('flips looks, single artefacts and the tape', () => {
  let state = parseCameraLook('lag:0')!, tape = true;
  const panel = createCameraPanel({
    setCameraLook: v => { state = parseCameraLook(v) ?? parseCameraLook('lag:0')!; },
    setCameraTerm: (k, v) => { state.terms = { ...state.terms, [k]: v } as CameraTerms; },
    get cameraLook() { return state.look; },
    get cameraTerms() { return state.terms; },
    setTape: on => { tape = on; },
    get tape() { return tape; },
  });
  const buttons = [...panel.el.querySelectorAll('button')];
  const press = (name: string) => buttons.find(b => b.textContent === name)!;
  expect(press('off').getAttribute('aria-pressed')).toBe('true');
  press('tube').click();
  expect(state.look).toBe('tube');
  expect(press('tube').getAttribute('aria-pressed')).toBe('true');
  press('VHS tape').click();
  expect(tape).toBe(false);
  press('off').click();
  const boxes = panel.el.querySelectorAll<HTMLInputElement>('input[type=checkbox]');
  expect(boxes).toHaveLength(CAMERA_ARTEFACTS.length);
  boxes[3]!.click();
  expect(state.terms.comb).toBe(CAMERA_SOLO.comb);
});
