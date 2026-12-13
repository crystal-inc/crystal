import { describe, expect, it } from 'vitest';
import {
  parseCssEffects,
  parseCssFills,
  printCssEffects,
  printCssFills,
} from '../../src/css';
import type { Effect } from '../../src/types/effect';
import type { Fill } from '../../src/types/fill';

function fills(text: string): Fill[] {
  const result = parseCssFills(text);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.value;
}

function effects(text: string): Effect[] {
  const result = parseCssEffects(text);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.value;
}

describe('fill lists', () => {
  it('reads the first layer as the top one (model order is bottom first)', () => {
    const value = fills('red, linear-gradient(red, blue), #0000ff');
    expect(value.map((f) => f.paint.type)).toEqual([
      'solid',
      'linear-gradient',
      'solid',
    ]);
    expect(value[0]!.paint).toEqual({
      type: 'solid',
      color: { r: 0, g: 0, b: 1, a: 1 },
    });
  });

  it('reads layer modifiers: opacity, blend mode, hidden', () => {
    expect(fills('red 50% multiply hidden')).toEqual([
      {
        paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
        opacity: 0.5,
        visible: false,
        blendMode: 'multiply',
      },
    ]);
    expect(fills('red plus-lighter')[0]!.blendMode).toBe('linear-dodge');
    expect(fills('red normal')[0]!.blendMode).toBe('normal');
  });

  it('reads none as no fills', () => {
    expect(fills('none')).toEqual([]);
    expect(printCssFills([])).toBe('none');
  });

  it('prints the plan example back to the same model', () => {
    const text =
      'radial-gradient(55% 90% at 85% 95%, #8CA6F7D9, #8CA6F740 55%, #8CA6F700), radial-gradient(90% 120% at 0% 0%, #0A1F7A, #0A1F7A00), #1336C4';
    const value = fills(text);
    const printed = printCssFills(value);
    expect(printed).toBe(
      'radial-gradient(55% 90% at 85% 95%, #8ca6f7d9 0%, #8ca6f740 55%, #8ca6f700 100%), radial-gradient(90% 120% at 0% 0%, #0a1f7a, #0a1f7a00), #1336c4',
    );
    expect(fills(printed!)).toEqual(value);
  });

  it('prints modifiers, an explicit normal blend included', () => {
    const value = fills('red 50% plus-lighter hidden, blue normal');
    expect(printCssFills(value)).toBe(
      '#ff0000 50% plus-lighter hidden, #0000ff normal',
    );
  });

  it('keeps JSON for layers CSS cannot carry', () => {
    const image: Fill = {
      paint: { type: 'image', imageHash: 'abc', scaleMode: 'fill' },
      opacity: 1,
      visible: true,
    };
    expect(printCssFills([image])).toBeNull();
    expect(printCssFills([...fills('red'), image])).toBeNull();
  });

  it('reports every bad layer, numbered as written', () => {
    expect(parseCssFills('red, conic(red), blue 150%, , #fff')).toEqual({
      ok: false,
      errors: [
        {
          expected:
            '<color> | linear-gradient() | radial-gradient() | conic-gradient() | diamond-gradient()',
          got: 'conic(red)',
          at: 'layer 2',
        },
        {
          expected: '<opacity> between 0% and 100%',
          got: '150%',
          at: 'layer 3',
        },
        {
          expected:
            '<color> | linear-gradient() | radial-gradient() | conic-gradient() | diamond-gradient()',
          got: '',
          at: 'layer 4',
        },
      ],
    });
  });

  it('locates errors inside a gradient layer', () => {
    expect(parseCssFills('red, linear-gradient(red, nope)')).toEqual({
      ok: false,
      errors: [{ expected: '<color>', got: 'nope', at: 'layer 2, stop 2' }],
    });
  });

  it('carries notes with their location', () => {
    const result = parseCssFills('red, color(display-p3 1 0 0)');
    expect(result).toMatchObject({
      ok: true,
      notes: [{ at: 'layer 2', message: 'converted out of sRGB gamut' }],
    });
  });
});

describe('effect lists', () => {
  it('reads box-shadow items in model order', () => {
    expect(
      effects('0 12px 32px -8px #0D12212E, inset 0 1px 0 #FFFFFF1A'),
    ).toEqual([
      {
        type: 'dropShadow',
        visible: true,
        color: { r: 0.051, g: 0.0706, b: 0.1294, a: 0.1804 },
        offset: { x: 0, y: 12 },
        radius: 32,
        spread: -8,
      },
      {
        type: 'innerShadow',
        visible: true,
        color: { r: 1, g: 1, b: 1, a: 0.102 },
        offset: { x: 0, y: 1 },
        radius: 0,
      },
    ]);
  });

  it('accepts the colour first and inset last, as CSS does', () => {
    expect(effects('#000 2px 4px inset')).toEqual(
      effects('inset 2px 4px #000'),
    );
  });

  it('reads blur() as the standard deviation: the model radius is twice it', () => {
    expect(effects('blur(4px), backdrop-blur(10px) hidden')).toEqual([
      { type: 'blur', visible: true, radius: 8 },
      { type: 'backgroundBlur', visible: false, radius: 20 },
    ]);
  });

  it('reads a blend mode on a shadow, not on a blur', () => {
    expect(effects('0 2px 4px red multiply')[0]).toMatchObject({
      blendMode: 'multiply',
    });
    expect(parseCssEffects('blur(2px) multiply')).toMatchObject({
      ok: false,
      errors: [{ hint: 'only shadows take a blend mode', at: 'effect 1' }],
    });
  });

  it('prints the shortest exact form', () => {
    const text =
      '0 12px 32px -8px #0d12212e, inset 0 1px #ffffff1a, blur(4px), backdrop-blur(10px) hidden';
    expect(printCssEffects(effects(text))).toBe(text);
    // An absent spread and an explicit zero spread are different model values.
    const withoutSpread: Effect = {
      type: 'dropShadow',
      visible: true,
      color: { r: 0, g: 0, b: 0, a: 1 },
      offset: { x: 0, y: 1 },
      radius: 2,
    };
    expect(printCssEffects([withoutSpread])).toBe('0 1px 2px #000000');
    expect(printCssEffects([{ ...withoutSpread, spread: 0 }])).toBe(
      '0 1px 2px 0 #000000',
    );
  });

  it('keeps JSON for program effects, and halves the smallest blur radius exactly', () => {
    expect(
      printCssEffects([
        {
          type: 'program',
          visible: true,
          programId: 'p',
          inputs: {},
        } as Effect,
      ]),
    ).toBeNull();
    expect(
      printCssEffects([{ type: 'blur', visible: true, radius: 0.0001 }]),
    ).toBe('blur(0.00005px)');
  });

  it('reports every bad effect, located', () => {
    expect(
      parseCssEffects('0 2px, blr(4px), 3px 4px red blue, 1px 2px -3px red'),
    ).toEqual({
      ok: false,
      errors: [
        {
          expected: '[inset] <x> <y> [<blur> [<spread>]] <color>',
          got: '0 2px',
          at: 'effect 1',
          hint: 'a shadow names its colour',
        },
        {
          expected:
            '[inset] <x> <y> [<blur> [<spread>]] <color> | blur(<px>) | backdrop-blur(<px>)',
          got: 'blr(4px)',
          at: 'effect 2',
        },
        {
          expected: '[inset] <x> <y> [<blur> [<spread>]] <color>',
          got: '3px 4px red blue',
          at: 'effect 3',
        },
        { expected: '<blur> of 0 or more', got: '-3px', at: 'effect 4' },
      ],
    });
  });

  it('reports a length that overflows the model, located', () => {
    expect(
      parseCssEffects('1e308px 0 red, 0 0 1e308px 1e308px red, blur(1e308px)'),
    ).toEqual({
      ok: false,
      errors: ['effect 1', 'effect 2', 'effect 3'].map((at, i) => ({
        expected: 'numbers the model can hold',
        got: ['1e308px 0 red', '0 0 1e308px 1e308px red', 'blur(1e308px)'][i],
        at,
        hint: 'a number is too large',
      })),
    });
  });
});
