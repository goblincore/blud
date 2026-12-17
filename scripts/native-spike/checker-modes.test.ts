import { expect, it } from 'vitest';
import { detailMask, verifyWoundSampling, woundSampling } from './checker-modes.mjs';

it('selects the budgeted menu equivalents for the paired wounded benchmarks', () => {
  expect(woundSampling(undefined)).toBe('');
  expect(woundSampling('selective')).toBe('rendercompare=1&selective=budget');
  expect(woundSampling('hybrid')).toBe('rendercompare=1&selective=hybrid');
  expect(()=>woundSampling('adaptive')).toThrow();
});

it('rejects a fallback sampling path, a different model or camera reprojection', async () => {
  const info={on:true, run:'t16-rgb-v32', inputs:'rgb',sharpen:0.5, emptyTileCulling:true, inSize:{width:400,height:300}};
  const state={label:'Selective · Target 30 FPS',active:true,info};
  const ev=async()=>state;
  await verifyWoundSampling(ev,'selective');
  await expect(verifyWoundSampling(ev,'hybrid')).rejects.toThrow();
  state.active=false;
  await expect(verifyWoundSampling(ev,'selective')).rejects.toThrow();
  state.active=true;
  state.label='Hybrid · Target 30 → 60 FPS';
  await expect(verifyWoundSampling(ev,'hybrid')).rejects.toThrow();
  state.label='Hybrid · Target 30 FPS';
  info.run='wrong';
  await expect(verifyWoundSampling(ev,'hybrid')).rejects.toThrow();
});

it('compares full-resolution tile positions and rejects oversized or missing masks', async () => {
  const mask=(count:number)=>Array.from({length:38},(_,y)=>Array.from({length:50},(_,x)=>Number(50*y+x<count)));
  const full=mask(187);
  const a=await detailMask(async()=>full);
  expect(a.length).toBe(1900);
  expect(a).not.toEqual(await detailMask(async()=>full.reverse()));
  await expect(detailMask(async()=>mask(188))).rejects.toThrow();
  await expect(detailMask(async()=>null)).rejects.toThrow();
});
