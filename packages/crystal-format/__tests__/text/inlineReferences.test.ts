import { describe, expect, it } from 'vitest';
import { hexToRgba } from '@repo/paint';
import { uniformValue } from '@repo/shared';
import { componentsFromAttrs } from '../../src/model/attrs';
import {
  compactInlineReferences,
  lowerInlineReferences,
} from '../../src/text/inlineReferences';

const fill = {
  paint: { type: 'solid', color: { ...hexToRgba('#123456') } },
  opacity: 1,
  visible: true,
  referenceId: 'existing-fill',
};
const stroke = {
  referenceId: 'existing-stroke',
  paint: { type: 'solid', color: { ...hexToRgba('#234567') } },
  weight: { ...uniformValue(3) },
  opacity: 1,
  position: 'center',
  visible: true,
};

describe('inline property references', () => {
  it('reuses concrete attributes when no shorthand needs lowering', () => {
    const attrs = {
      name: '{plain name}',
      x: 10,
      fill: [fill],
      bind: { 'transform:x': { source: '{space.x}' } },
    };
    expect(lowerInlineReferences(attrs).attrs).toBe(attrs);
  });

  it('lowers scalar references to existing source targets and preserves last values', () => {
    const result = lowerInlineReferences(
      {
        x: '{position.x}',
        w: '{size.card}',
        gap: '{space.base}',
        radius: '{radius.card}',
        opacity: '{opacity.dim}',
        visible: '{state.visible}',
      },
      { x: 8, w: 320, gap: 24, radius: 12, opacity: 0.8, visible: false },
    );
    expect(result.errors).toEqual([]);
    expect(result.attrs).toEqual({
      x: 8,
      w: 320,
      gap: 24,
      radius: 12,
      opacity: 0.8,
      visible: false,
      bind: {
        'transform:x': { source: '{position.x}' },
        'transform:width': { source: '{size.card}' },
        'layout:gap': { source: '{space.base}' },
        'cornerRadius:all': { source: '{radius.card}' },
        'appearance:opacity': { source: '{opacity.dim}' },
        'appearance-visibility': { source: '{state.visible}' },
      },
    });
  });

  it('leaves out a value the same binding already had left out', () => {
    // `opacity` 1 and no `maxW` are what a node without them has: an echo states neither.
    const source = {
      w: 40,
      bind: {
        'appearance:opacity': { source: '{opacity.full}' },
        'transform:maxWidth': { source: '{size.max}' },
      },
    };
    expect(
      lowerInlineReferences(compactInlineReferences(source), source),
    ).toEqual({ attrs: source, errors: [] });
    // Another Token is a new binding, and starts from the attribute's own fallback.
    expect(
      lowerInlineReferences({ opacity: '{opacity.dim}' }, source).attrs,
    ).toMatchObject({ opacity: 1 });
  });

  it('preserves collection identity and last paint while changing its source', () => {
    const result = lowerInlineReferences(
      {
        fill: '{color.new}',
        stroke: '{color.border}',
        strokeWidth: '{width.border}',
      },
      { fill: [fill], stroke: [stroke] },
    );
    expect(result.errors).toEqual([]);
    expect(result.attrs.fill).toEqual([fill]);
    expect(result.attrs.stroke).toEqual([stroke]);
    expect(result.attrs.strokeWidth).toBeUndefined();
    expect(result.attrs.bind).toEqual({
      'fill:existing-fill:paint': { source: '{color.new}' },
      'stroke:existing-stroke:paint': { source: '{color.border}' },
      'stroke:existing-stroke:width': { source: '{width.border}' },
    });
    expect(componentsFromAttrs('rect', result.attrs, null).diagnostics).toEqual(
      [],
    );
  });

  it('allocates valid initial fill and stroke shapes without evaluating tokens', () => {
    const result = lowerInlineReferences({
      fill: '{color.bg}',
      stroke: '{color.border}',
      strokeWidth: '{border.width}',
    });
    expect(result.errors).toEqual([]);
    expect(componentsFromAttrs('rect', result.attrs, null).diagnostics).toEqual(
      [],
    );
    expect(result.attrs.bind).toEqual({
      'fill:fill:paint': { source: '{color.bg}' },
      'stroke:stroke:paint': { source: '{color.border}' },
      'stroke:stroke:width': { source: '{border.width}' },
    });
  });

  it('expands padding to four existing layout fields and reverses with source context', () => {
    const fallback = { layout: 'column', padding: [10, 20, 30, 40] };
    const lowered = lowerInlineReferences(
      { ...fallback, padding: '{space.card}' },
      fallback,
    );
    expect(lowered.errors).toEqual([]);
    expect(lowered.attrs.bind).toEqual(
      Object.fromEntries(
        ['Top', 'Right', 'Bottom', 'Left'].map((side) => [
          `layout:padding${side}`,
          { source: '{space.card}' },
        ]),
      ),
    );
    const compact = compactInlineReferences(lowered.attrs);
    expect(compact).toEqual({ layout: 'column', padding: '{space.card}' });
    expect(lowerInlineReferences(compact, lowered.attrs)).toEqual(lowered);
  });

  it('compacts only simple pure sources and leaves modifiers, selectors and complex fills explicit', () => {
    const attrs = {
      fill: [fill],
      gap: 16,
      radius: 8,
      bind: {
        'fill:existing-fill:paint': { source: '{color.bg}' },
        'layout:gap': {
          source: '{space.base}',
          modifier: { type: 'lighten', value: 0.2 },
        },
        'cornerRadius:all': { source: '{type.card}', subField: 'fontSize' },
      },
    };
    expect(compactInlineReferences(attrs)).toEqual({
      ...attrs,
      fill: '{color.bg}',
      bind: {
        'layout:gap': attrs.bind['layout:gap'],
        'cornerRadius:all': attrs.bind['cornerRadius:all'],
      },
    });
    const complex = {
      fill: [{ ...fill, opacity: 0.5 }],
      bind: { 'fill:existing-fill:paint': { source: '{color.bg}' } },
    };
    expect(compactInlineReferences(complex)).toEqual(complex);
  });

  it('reports explicit binding conflicts and unsupported reference attributes', () => {
    const result = lowerInlineReferences({
      gap: '{space.new}',
      layout: '{not.a.layout}',
      bind: { 'layout:gap': { source: '{space.old}' } },
    });
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          attr: 'gap',
          message: expect.stringContaining('bind'),
        }),
        expect.objectContaining({
          attr: 'layout',
          message: expect.stringContaining('not supported'),
        }),
      ]),
    );
  });

  it('keeps literal stroke companions when its paint becomes a reference', () => {
    const result = lowerInlineReferences({
      stroke: '{color.border}',
      strokeWidth: 4,
      strokeAlign: 'inside',
    });
    expect(result.attrs.strokeWidth).toBeUndefined();
    expect(result.attrs.strokeAlign).toBeUndefined();
    expect(result.attrs.stroke).toEqual([
      expect.objectContaining({ weight: uniformValue(4), position: 'inside' }),
    ]);
    expect(componentsFromAttrs('rect', result.attrs, null).diagnostics).toEqual(
      [],
    );
  });

  it('keeps a literal stroke paint when only width is bound', () => {
    const result = lowerInlineReferences({
      stroke: '#ABCDEF',
      strokeWidth: '{width.border}',
    });
    expect(result.attrs.stroke).toEqual([
      expect.objectContaining({
        paint: { type: 'solid', color: hexToRgba('#ABCDEF') },
      }),
    ]);
    expect(componentsFromAttrs('rect', result.attrs, null).diagnostics).toEqual(
      [],
    );
  });

  it('reconstructs compact paint reads using the original source context', () => {
    const attrs = {
      fill: [fill],
      stroke: [stroke],
      bind: {
        'fill:existing-fill:paint': { source: '{color.bg}' },
        'stroke:existing-stroke:paint': { source: '{color.border}' },
        'stroke:existing-stroke:width': { source: '{width.border}' },
      },
    };
    const compact = compactInlineReferences(attrs);
    expect(compact).toEqual({
      fill: '{color.bg}',
      stroke: '{color.border}',
      strokeWidth: '{width.border}',
    });
    expect(lowerInlineReferences(compact, attrs)).toEqual({
      attrs,
      errors: [],
    });
  });

  it('preserves unrelated attrs and binding entries and never mutates inputs', () => {
    const attrs = {
      gap: '{space.new}',
      name: 'Card',
      bind: { 'appearance:opacity': { source: '{opacity.dim}' } },
    };
    const before = structuredClone(attrs);
    expect(lowerInlineReferences(attrs).attrs.bind).toEqual({
      'appearance:opacity': { source: '{opacity.dim}' },
      'layout:gap': { source: '{space.new}' },
    });
    expect(attrs).toEqual(before);
  });

  it('keeps identity labels literal even when they look like a reference', () => {
    expect(lowerInlineReferences({ name: '{Card}' })).toEqual({
      attrs: { name: '{Card}' },
      errors: [],
    });
  });

  it('compacts whole-Text source fields for the root Text authoring shorthand', () => {
    const bindings = {
      'text:fontSize': { source: '{type.size}' },
      'text:fontFamily': { source: '{type.family}' },
      'text:fontWeight': { source: '{type.weight}' },
      'text:lineHeight': { source: '{type.leading}' },
      'text:letterSpacing': { source: '{type.tracking}' },
      'text:textCase': { source: '{type.case}' },
      'text:textDecoration': { source: '{type.decoration}' },
    };
    const attrs = { bind: bindings };
    const compact = compactInlineReferences(attrs);
    expect(compact).toEqual({
      size: '{type.size}',
      family: '{type.family}',
      weight: '{type.weight}',
      lineHeight: '{type.leading}',
      letterSpacing: '{type.tracking}',
      case: '{type.case}',
      decoration: '{type.decoration}',
    });
    expect(lowerInlineReferences(compact, attrs)).toEqual({
      attrs,
      errors: [],
    });
  });

  it('emits scalar text bindings without inventing a separate mark-based token model', () => {
    expect(
      lowerInlineReferences({
        size: '{type.size}',
        family: '{type.family}',
        weight: '{type.weight}',
        lineHeight: '{type.leading}',
        letterSpacing: '{type.tracking}',
        case: '{type.case}',
        decoration: '{type.decoration}',
      }),
    ).toEqual({
      attrs: {
        bind: {
          'text:fontSize': { source: '{type.size}' },
          'text:fontFamily': { source: '{type.family}' },
          'text:fontWeight': { source: '{type.weight}' },
          'text:lineHeight': { source: '{type.leading}' },
          'text:letterSpacing': { source: '{type.tracking}' },
          'text:textCase': { source: '{type.case}' },
          'text:textDecoration': { source: '{type.decoration}' },
        },
      },
      errors: [],
    });
  });
});

it('preserves legacy dollar-prefixed literals outside explicit sources', () => {
  expect(lowerInlineReferences({ name: '$Card', src: '$asset' })).toEqual({
    attrs: { name: '$Card', src: '$asset' },
    errors: [],
  });
});
