import { describe, it, expect } from 'vitest';
import {
  penpotConverter,
  convertEffectToPenpot,
  type PenpotEffect,
} from '../../../src/convert/penpot';
import type { Effect as NeutralEffect } from '../../../src/ir/read';
import { Unavailable } from '../../../src/errors';

/** neutral → penpot → neutral, one hop each way (through the converter's effect members). */
const rt = (e: NeutralEffect) =>
  penpotConverter.effectToNeutral(penpotConverter.effectToHost(e).value);

describe('penpotConverter effect round-trip (effectToNeutral ∘ effectToHost)', () => {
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

  it('an innerShadow round-trips (opaque hex folds to #rrggbb on read-back)', () => {
    const e: NeutralEffect = {
      type: 'innerShadow',
      visible: true,
      color: '#112233ff',
      offset: { x: -1, y: -2 },
      radius: 6,
    };
    // #112233ff (opaque) folds to #112233 on read-back — penpot color opacity is 1.
    expect(rt(e)).toEqual<NeutralEffect>({ ...e, color: '#112233' });
  });

  it('a layer blur round-trips exactly (no color/offset/spread)', () => {
    const e: NeutralEffect = { type: 'blur', visible: true, radius: 12 };
    expect(rt(e)).toEqual<NeutralEffect>(e);
  });

  it('maps each neutral type to the matching penpot effect', () => {
    const drop = convertEffectToPenpot({
      type: 'dropShadow',
      visible: true,
      radius: 1,
      color: '#000000',
    });
    expect(drop.kind).toBe('shadow');
    if (drop.kind !== 'shadow') throw new Error('expected shadow');
    expect(drop.shadow.style).toBe('drop-shadow');

    const inner = convertEffectToPenpot({
      type: 'innerShadow',
      visible: true,
      radius: 1,
      color: '#000000',
    });
    if (inner.kind !== 'shadow') throw new Error('expected shadow');
    expect(inner.shadow.style).toBe('inner-shadow');

    const blur = convertEffectToPenpot({
      type: 'blur',
      visible: true,
      radius: 1,
    });
    expect(blur.kind).toBe('blur');
    if (blur.kind !== 'blur') throw new Error('expected blur');
  });

  it('penpot uses inverse visibility polarity (visible:false → hidden:true)', () => {
    const drop = convertEffectToPenpot({
      type: 'dropShadow',
      visible: false,
      radius: 4,
      color: '#000000',
    });
    if (drop.kind !== 'shadow') throw new Error('expected shadow');
    expect(drop.shadow.hidden).toBe(true);

    const blur = convertEffectToPenpot({
      type: 'blur',
      visible: false,
      radius: 4,
    });
    if (blur.kind !== 'blur') throw new Error('expected blur');
    expect(blur.blur.hidden).toBe(true);
  });

  it('carries the shadow color + opacity onto the penpot Color object', () => {
    const drop = convertEffectToPenpot({
      type: 'dropShadow',
      visible: true,
      radius: 2,
      color: '#ff000080',
    });
    if (drop.kind !== 'shadow') throw new Error('expected shadow');
    expect(drop.shadow.color?.color).toBe('#ff0000');
    expect(drop.shadow.color?.opacity).toBeCloseTo(0x80 / 255, 5); // 0x80 alpha = 128/255
  });
});

describe('penpotConverter effect — never-silent loud degrade', () => {
  it('effectToHost throws Unavailable for a backgroundBlur (penpot has no background blur)', () => {
    // Penpot's only blur is layer-blur; a backgroundBlur cannot be emitted → LOUD, never a silent reshape.
    expect(() =>
      convertEffectToPenpot({
        type: 'backgroundBlur',
        visible: true,
        radius: 5,
      }),
    ).toThrow(Unavailable);
  });

  it('effectToNeutral throws Unavailable for a penpot shadow with no style (no neutral effect type)', () => {
    const shadow: PenpotEffect = {
      kind: 'shadow',
      shadow: { offsetX: 0, offsetY: 2, blur: 4 },
    };
    expect(() => penpotConverter.effectToNeutral(shadow)).toThrow(Unavailable);
  });

  it('effectToNeutral throws Unavailable for a gradient shadow color (neutral color is solid hex)', () => {
    const shadow: PenpotEffect = {
      kind: 'shadow',
      shadow: {
        style: 'drop-shadow',
        blur: 4,
        color: {
          gradient: {
            type: 'linear',
            startX: 0,
            startY: 0,
            endX: 1,
            endY: 1,
            width: 1,
            stops: [
              { color: '#000000', opacity: 1, offset: 0 },
              { color: '#ffffff', opacity: 1, offset: 1 },
            ],
          },
        },
      },
    };
    expect(() => penpotConverter.effectToNeutral(shadow)).toThrow(Unavailable);
  });
});
