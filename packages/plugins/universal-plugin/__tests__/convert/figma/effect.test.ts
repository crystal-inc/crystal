/// <reference types="@figma/plugin-typings" />
import { describe, it, expect } from 'vitest';
import { figmaConverter } from '../../../src/convert/figma';
import type { Effect as NeutralEffect } from '../../../src/ir/read';
import { Unavailable } from '../../../src/errors';

/** neutral → figma → neutral, one hop each way (through the converter's effect members). */
const rt = (e: NeutralEffect) =>
  figmaConverter.effectToNeutral(figmaConverter.effectToHost(e).value);

describe('figmaConverter effect round-trip (effectToNeutral ∘ effectToHost)', () => {
  it('a dropShadow round-trips exactly', () => {
    const e: NeutralEffect = {
      type: 'dropShadow',
      visible: true,
      color: '#00000040',
      offset: { x: 2, y: 4 },
      radius: 8,
      spread: 1,
    };
    expect(rt(e)).toEqual<NeutralEffect>(e);
  });

  it('an innerShadow round-trips exactly', () => {
    const e: NeutralEffect = {
      type: 'innerShadow',
      visible: true,
      color: '#112233ff',
      offset: { x: -1, y: -2 },
      radius: 6,
    };
    // #112233ff (opaque) folds to #112233 on read-back — figma emits no alpha pair at a=1.
    expect(rt(e)).toEqual<NeutralEffect>({ ...e, color: '#112233' });
  });

  it('a layer blur round-trips exactly (no color/offset/spread)', () => {
    const e: NeutralEffect = { type: 'blur', visible: true, radius: 12 };
    expect(rt(e)).toEqual<NeutralEffect>(e);
  });

  it('a background blur round-trips exactly', () => {
    const e: NeutralEffect = {
      type: 'backgroundBlur',
      visible: false,
      radius: 20,
    };
    expect(rt(e)).toEqual<NeutralEffect>(e);
  });

  it('maps each neutral type to the matching figma effect type', () => {
    expect(
      figmaConverter.effectToHost({
        type: 'dropShadow',
        visible: true,
        radius: 1,
        color: '#000000',
      }).value.type,
    ).toBe('DROP_SHADOW');
    expect(
      figmaConverter.effectToHost({
        type: 'innerShadow',
        visible: true,
        radius: 1,
        color: '#000000',
      }).value.type,
    ).toBe('INNER_SHADOW');
    expect(
      figmaConverter.effectToHost({ type: 'blur', visible: true, radius: 1 })
        .value.type,
    ).toBe('LAYER_BLUR');
    expect(
      figmaConverter.effectToHost({
        type: 'backgroundBlur',
        visible: true,
        radius: 1,
      }).value.type,
    ).toBe('BACKGROUND_BLUR');
  });

  it('emits a NORMAL-blend figma shadow (neutral has no blendMode)', () => {
    const host = figmaConverter.effectToHost({
      type: 'dropShadow',
      visible: true,
      radius: 4,
      color: '#000000',
    }).value;
    if (host.type !== 'DROP_SHADOW') throw new Error('expected DROP_SHADOW');
    expect(host.blendMode).toBe('NORMAL');
  });

  it('emits a NORMAL blurType figma blur', () => {
    const host = figmaConverter.effectToHost({
      type: 'blur',
      visible: true,
      radius: 4,
    }).value;
    if (host.type !== 'LAYER_BLUR' && host.type !== 'BACKGROUND_BLUR')
      throw new Error('expected a blur');
    expect(host.blurType).toBe('NORMAL');
  });
});

describe('figmaConverter effect — never-silent loud degrade', () => {
  it('effectToNeutral throws Unavailable for a non-NORMAL shadow blendMode (no neutral shape)', () => {
    // The neutral Effect carries no blendMode, so a figma shadow with a real blend
    // (MULTIPLY here) cannot round-trip → typed Unavailable, never a silent drop.
    const shadow: Effect = {
      type: 'DROP_SHADOW',
      color: { r: 0, g: 0, b: 0, a: 1 },
      offset: { x: 0, y: 2 },
      radius: 4,
      visible: true,
      blendMode: 'MULTIPLY',
    };
    expect(() => figmaConverter.effectToNeutral(shadow)).toThrow(Unavailable);
  });

  it('effectToNeutral throws Unavailable for a PROGRESSIVE blur (extra structure)', () => {
    const progressive: Effect = {
      type: 'LAYER_BLUR',
      blurType: 'PROGRESSIVE',
      radius: 10,
      visible: true,
      startRadius: 0,
      startOffset: { x: 0, y: 0 },
      endOffset: { x: 0, y: 1 },
    };
    expect(() => figmaConverter.effectToNeutral(progressive)).toThrow(
      Unavailable,
    );
  });

  it('effectToNeutral throws Unavailable for a figma effect kind the neutral model lacks (e.g. NOISE)', () => {
    const noise: Effect = {
      type: 'NOISE',
      noiseType: 'MONOTONE',
      color: { r: 0, g: 0, b: 0, a: 1 },
      blendMode: 'NORMAL',
      noiseSize: 1,
      density: 0.5,
      visible: true,
    };
    expect(() => figmaConverter.effectToNeutral(noise)).toThrow(Unavailable);
  });
});
