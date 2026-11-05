import { describe, it, expect } from 'vitest';
import {
  canBindToken,
  expectedTypeForTarget,
} from '../../../src/tokens/binding/scoping';
import type { Token } from '../../../src/tokens/types';
import type { BindingTarget } from '../../../src/tokens/binding/targets';

function makeVar(type: string): Token {
  return {
    name: 'test',
    type: type as any,
    value: { kind: 'raw', value: 0 } as any,
  };
}

describe('expectedTypeForTarget', () => {
  it('appearance → opacity', () => {
    expect(
      expectedTypeForTarget({ kind: 'appearance', field: 'opacity' }),
    ).toBe('opacity');
  });
  it('appearance-visibility → boolean', () => {
    expect(expectedTypeForTarget({ kind: 'appearance-visibility' })).toBe(
      'boolean',
    );
  });
  it('fill paint → color', () => {
    expect(
      expectedTypeForTarget({ kind: 'fill', fillKey: 'f1', field: 'paint' }),
    ).toBe('color');
  });
  it('fill opacity → opacity', () => {
    expect(
      expectedTypeForTarget({ kind: 'fill', fillKey: 'f1', field: 'opacity' }),
    ).toBe('opacity');
  });
  it('stroke paint → color', () => {
    expect(
      expectedTypeForTarget({
        kind: 'stroke',
        strokeKey: 's1',
        field: 'paint',
      }),
    ).toBe('color');
  });
  it('effect color → color', () => {
    expect(
      expectedTypeForTarget({
        kind: 'effect',
        effectKey: 'e1',
        field: 'color',
      }),
    ).toBe('color');
  });
  it('text fontFamily → fontFamily', () => {
    expect(expectedTypeForTarget({ kind: 'text', field: 'fontFamily' })).toBe(
      'fontFamily',
    );
  });
  it('text content → keyword', () => {
    expect(expectedTypeForTarget({ kind: 'text', field: 'content' })).toBe(
      'keyword',
    );
  });
  it('text textCase → textCase', () => {
    expect(expectedTypeForTarget({ kind: 'text', field: 'textCase' })).toBe(
      'textCase',
    );
  });
});

describe('canBindToken', () => {
  // Type matching
  it('allows color token to fill paint', () => {
    expect(
      canBindToken(makeVar('color'), {
        kind: 'fill',
        fillKey: 'f1',
        field: 'paint',
      }),
    ).toBe(true);
  });
  it('rejects color token to transform width', () => {
    expect(
      canBindToken(makeVar('color'), { kind: 'transform', field: 'width' }),
    ).toBe(false);
  });
  // Visibility and text content lost their Token types with `boolean` and
  // `string`: a literal is still authorable there, but no Token can bind.
  it('rejects every Token type on visibility', () => {
    expect(
      canBindToken(makeVar('fontFamily'), { kind: 'appearance-visibility' }),
    ).toBe(false);
    expect(
      canBindToken(makeVar('number'), { kind: 'appearance-visibility' }),
    ).toBe(false);
  });

  // Dimension subtypes require exact match
  it('fontSize token binds to text fontSize but not to cornerRadius', () => {
    expect(
      canBindToken(makeVar('fontSize'), { kind: 'text', field: 'fontSize' }),
    ).toBe(true);
    expect(
      canBindToken(makeVar('fontSize'), {
        kind: 'cornerRadius',
        field: 'all',
      }),
    ).toBe(false);
  });
  it('borderRadius token binds to cornerRadius but not to text fontSize', () => {
    expect(
      canBindToken(makeVar('borderRadius'), {
        kind: 'cornerRadius',
        field: 'all',
      }),
    ).toBe(true);
    expect(
      canBindToken(makeVar('borderRadius'), {
        kind: 'text',
        field: 'fontSize',
      }),
    ).toBe(false);
  });
  it('strokeWidth token binds to stroke width but not to transform width', () => {
    expect(
      canBindToken(makeVar('strokeWidth'), {
        kind: 'stroke',
        strokeKey: 's1',
        field: 'width',
      }),
    ).toBe(true);
    expect(
      canBindToken(makeVar('strokeWidth'), {
        kind: 'transform',
        field: 'width',
      }),
    ).toBe(false);
  });
  it('sizing token binds to transform width/height but not transform x/y', () => {
    expect(
      canBindToken(makeVar('sizing'), { kind: 'transform', field: 'width' }),
    ).toBe(true);
    expect(
      canBindToken(makeVar('sizing'), {
        kind: 'transform',
        field: 'height',
      }),
    ).toBe(true);
    expect(
      canBindToken(makeVar('sizing'), { kind: 'transform', field: 'x' }),
    ).toBe(false);
  });
  it('derives broad Number and Dimension compatibility from appliesTo', () => {
    expect(
      canBindToken(makeVar('number'), { kind: 'transform', field: 'width' }),
    ).toBe(true);
    expect(
      canBindToken(makeVar('dimension'), {
        kind: 'transform',
        field: 'width',
      }),
    ).toBe(true);
    expect(
      canBindToken(makeVar('dimension'), { kind: 'transform', field: 'x' }),
    ).toBe(true);
    expect(
      canBindToken(makeVar('dimension'), {
        kind: 'appearance',
        field: 'opacity',
      }),
    ).toBe(false);
  });
  it('spacing token binds to transform x/y and effect radius but not to fontSize', () => {
    expect(
      canBindToken(makeVar('spacing'), { kind: 'transform', field: 'x' }),
    ).toBe(true);
    expect(
      canBindToken(makeVar('spacing'), {
        kind: 'effect',
        effectKey: 'e1',
        field: 'radius',
      }),
    ).toBe(true);
    expect(
      canBindToken(makeVar('spacing'), { kind: 'text', field: 'fontSize' }),
    ).toBe(false);
  });

  it('a color Token binds to every color target', () => {
    expect(
      canBindToken(makeVar('color'), {
        kind: 'stroke',
        strokeKey: 's1',
        field: 'paint',
      }),
    ).toBe(true);
    expect(
      canBindToken(makeVar('color'), {
        kind: 'fill',
        fillKey: 'f1',
        field: 'paint',
      }),
    ).toBe(true);
    expect(
      canBindToken(makeVar('color'), {
        kind: 'effect',
        effectKey: 'e1',
        field: 'color',
      }),
    ).toBe(true);
  });

  // Target without type restriction — always allows
  it('no Token type can bind to text content', () => {
    expect(
      canBindToken(makeVar('fontFamily'), { kind: 'text', field: 'content' }),
    ).toBe(false);
  });

  // General number is hierarchy-aware: binds to any numeric slot
  it('number token binds broadly to every numeric slot', () => {
    expect(
      canBindToken(makeVar('number'), { kind: 'transform', field: 'width' }),
    ).toBe(true); // sizing
    expect(
      canBindToken(makeVar('number'), { kind: 'transform', field: 'x' }),
    ).toBe(true); // spacing
    expect(
      canBindToken(makeVar('number'), {
        kind: 'cornerRadius',
        field: 'all',
      }),
    ).toBe(true); // borderRadius
    expect(
      canBindToken(makeVar('number'), { kind: 'text', field: 'fontSize' }),
    ).toBe(true); // fontSize
    expect(
      canBindToken(makeVar('number'), {
        kind: 'appearance',
        field: 'opacity',
      }),
    ).toBe(true); // opacity
    expect(
      canBindToken(makeVar('number'), {
        kind: 'transform',
        field: 'rotation',
      }),
    ).toBe(true); // number
  });
  it('number token does NOT bind to non-numeric slots', () => {
    expect(
      canBindToken(makeVar('number'), {
        kind: 'fill',
        fillKey: 'f1',
        field: 'paint',
      }),
    ).toBe(false); // color
    expect(
      canBindToken(makeVar('number'), { kind: 'appearance-visibility' }),
    ).toBe(false); // boolean
  });
  it('specific dimension subtypes never widen across siblings', () => {
    expect(
      canBindToken(makeVar('sizing'), { kind: 'transform', field: 'x' }),
    ).toBe(false); // spacing slot
    expect(
      canBindToken(makeVar('spacing'), {
        kind: 'transform',
        field: 'width',
      }),
    ).toBe(false); // sizing slot
  });
});

describe('expectedTypeForTarget — dimension subtypes', () => {
  it('cornerRadius → borderRadius', () => {
    const t: BindingTarget = { kind: 'cornerRadius', field: 'all' };
    expect(expectedTypeForTarget(t)).toBe('borderRadius');
  });
  it('stroke.width → strokeWidth', () => {
    const t: BindingTarget = {
      kind: 'stroke',
      strokeKey: 's1',
      field: 'width',
    };
    expect(expectedTypeForTarget(t)).toBe('strokeWidth');
  });
  it('transform.width → sizing', () => {
    const t: BindingTarget = { kind: 'transform', field: 'width' };
    expect(expectedTypeForTarget(t)).toBe('sizing');
  });
  it('transform.height → sizing', () => {
    const t: BindingTarget = { kind: 'transform', field: 'height' };
    expect(expectedTypeForTarget(t)).toBe('sizing');
  });
  it('transform.x → spacing', () => {
    const t: BindingTarget = { kind: 'transform', field: 'x' };
    expect(expectedTypeForTarget(t)).toBe('spacing');
  });
  it('transform.y → spacing', () => {
    const t: BindingTarget = { kind: 'transform', field: 'y' };
    expect(expectedTypeForTarget(t)).toBe('spacing');
  });
  it('text.fontSize → fontSize', () => {
    const t: BindingTarget = { kind: 'text', field: 'fontSize' };
    expect(expectedTypeForTarget(t)).toBe('fontSize');
  });
  it('text.lineHeight → lineHeight', () => {
    const t: BindingTarget = { kind: 'text', field: 'lineHeight' };
    expect(expectedTypeForTarget(t)).toBe('lineHeight');
  });
  it('text.letterSpacing → letterSpacing', () => {
    const t: BindingTarget = { kind: 'text', field: 'letterSpacing' };
    expect(expectedTypeForTarget(t)).toBe('letterSpacing');
  });
  it('text.paragraphSpacing → dimension', () => {
    const t: BindingTarget = { kind: 'text', field: 'paragraphSpacing' };
    expect(expectedTypeForTarget(t)).toBe('dimension');
  });
  it('effect.radius → spacing', () => {
    const t: BindingTarget = {
      kind: 'effect',
      effectKey: 'e1',
      field: 'radius',
    };
    expect(expectedTypeForTarget(t)).toBe('spacing');
  });
  it('effect.offsetX → spacing', () => {
    const t: BindingTarget = {
      kind: 'effect',
      effectKey: 'e1',
      field: 'offsetX',
    };
    expect(expectedTypeForTarget(t)).toBe('spacing');
  });
});
