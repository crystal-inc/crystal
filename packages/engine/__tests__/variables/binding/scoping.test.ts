import { describe, it, expect } from 'vitest';
import {
  canBindVariable,
  expectedTypeForTarget,
} from '../../../src/variables/binding/scoping';
import type { Variable, VariableScope } from '../../../src/variables/types';
import type { BindingTarget } from '../../../src/variables/binding/targets';

function makeVar(type: string, scopes?: VariableScope[]): Variable {
  return {
    name: 'test',
    type: type as any,
    value: { kind: 'raw', value: 0 } as any,
    scopes,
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
  it('text content → string', () => {
    expect(expectedTypeForTarget({ kind: 'text', field: 'content' })).toBe(
      'string',
    );
  });
  it('text textCase → textCase', () => {
    expect(expectedTypeForTarget({ kind: 'text', field: 'textCase' })).toBe(
      'textCase',
    );
  });
});

describe('canBindVariable', () => {
  // Type matching
  it('allows color variable to fill paint', () => {
    expect(
      canBindVariable(makeVar('color'), {
        kind: 'fill',
        fillKey: 'f1',
        field: 'paint',
      }),
    ).toBe(true);
  });
  it('rejects color variable to transform width', () => {
    expect(
      canBindVariable(makeVar('color'), { kind: 'transform', field: 'width' }),
    ).toBe(false);
  });
  it('allows boolean variable to visibility', () => {
    expect(
      canBindVariable(makeVar('boolean'), { kind: 'appearance-visibility' }),
    ).toBe(true);
  });
  it('rejects string variable to visibility', () => {
    expect(
      canBindVariable(makeVar('string'), { kind: 'appearance-visibility' }),
    ).toBe(false);
  });

  // Dimension subtypes require exact match
  it('fontSize variable binds to text fontSize but not to cornerRadius', () => {
    expect(
      canBindVariable(makeVar('fontSize'), { kind: 'text', field: 'fontSize' }),
    ).toBe(true);
    expect(
      canBindVariable(makeVar('fontSize'), {
        kind: 'cornerRadius',
        field: 'all',
      }),
    ).toBe(false);
  });
  it('borderRadius variable binds to cornerRadius but not to text fontSize', () => {
    expect(
      canBindVariable(makeVar('borderRadius'), {
        kind: 'cornerRadius',
        field: 'all',
      }),
    ).toBe(true);
    expect(
      canBindVariable(makeVar('borderRadius'), {
        kind: 'text',
        field: 'fontSize',
      }),
    ).toBe(false);
  });
  it('borderWidth variable binds to stroke width but not to transform width', () => {
    expect(
      canBindVariable(makeVar('borderWidth'), {
        kind: 'stroke',
        strokeKey: 's1',
        field: 'width',
      }),
    ).toBe(true);
    expect(
      canBindVariable(makeVar('borderWidth'), {
        kind: 'transform',
        field: 'width',
      }),
    ).toBe(false);
  });
  it('sizing variable binds to transform width/height but not transform x/y', () => {
    expect(
      canBindVariable(makeVar('sizing'), { kind: 'transform', field: 'width' }),
    ).toBe(true);
    expect(
      canBindVariable(makeVar('sizing'), {
        kind: 'transform',
        field: 'height',
      }),
    ).toBe(true);
    expect(
      canBindVariable(makeVar('sizing'), { kind: 'transform', field: 'x' }),
    ).toBe(false);
  });
  it('derives broad Number and Dimension compatibility from appliesTo', () => {
    expect(
      canBindVariable(makeVar('number'), { kind: 'transform', field: 'width' }),
    ).toBe(true);
    expect(
      canBindVariable(makeVar('dimension'), {
        kind: 'transform',
        field: 'width',
      }),
    ).toBe(true);
    expect(
      canBindVariable(makeVar('dimension'), { kind: 'transform', field: 'x' }),
    ).toBe(true);
    expect(
      canBindVariable(makeVar('dimension'), {
        kind: 'appearance',
        field: 'opacity',
      }),
    ).toBe(false);
  });
  it('spacing variable binds to transform x/y and effect radius but not to fontSize', () => {
    expect(
      canBindVariable(makeVar('spacing'), { kind: 'transform', field: 'x' }),
    ).toBe(true);
    expect(
      canBindVariable(makeVar('spacing'), {
        kind: 'effect',
        effectKey: 'e1',
        field: 'radius',
      }),
    ).toBe(true);
    expect(
      canBindVariable(makeVar('spacing'), { kind: 'text', field: 'fontSize' }),
    ).toBe(false);
  });

  // Color bindings are type-matched regardless of scopes
  it('color variable can bind to any color target regardless of scopes', () => {
    expect(
      canBindVariable(makeVar('color', ['STROKE_COLOR']), {
        kind: 'stroke',
        strokeKey: 's1',
        field: 'paint',
      }),
    ).toBe(true);
    expect(
      canBindVariable(makeVar('color', ['STROKE_COLOR']), {
        kind: 'fill',
        fillKey: 'f1',
        field: 'paint',
      }),
    ).toBe(true);
    expect(
      canBindVariable(makeVar('color'), {
        kind: 'effect',
        effectKey: 'e1',
        field: 'color',
      }),
    ).toBe(true);
  });

  // Target without type restriction — always allows
  it('string variable can bind to text content', () => {
    expect(
      canBindVariable(makeVar('string'), { kind: 'text', field: 'content' }),
    ).toBe(true);
  });

  // General number is hierarchy-aware: binds to any numeric slot
  it('number variable binds broadly to every numeric slot', () => {
    expect(
      canBindVariable(makeVar('number'), { kind: 'transform', field: 'width' }),
    ).toBe(true); // sizing
    expect(
      canBindVariable(makeVar('number'), { kind: 'transform', field: 'x' }),
    ).toBe(true); // spacing
    expect(
      canBindVariable(makeVar('number'), {
        kind: 'cornerRadius',
        field: 'all',
      }),
    ).toBe(true); // borderRadius
    expect(
      canBindVariable(makeVar('number'), { kind: 'text', field: 'fontSize' }),
    ).toBe(true); // fontSize
    expect(
      canBindVariable(makeVar('number'), {
        kind: 'appearance',
        field: 'opacity',
      }),
    ).toBe(true); // opacity
    expect(
      canBindVariable(makeVar('number'), {
        kind: 'transform',
        field: 'rotation',
      }),
    ).toBe(true); // number
  });
  it('number variable does NOT bind to non-numeric slots', () => {
    expect(
      canBindVariable(makeVar('number'), {
        kind: 'fill',
        fillKey: 'f1',
        field: 'paint',
      }),
    ).toBe(false); // color
    expect(
      canBindVariable(makeVar('number'), { kind: 'appearance-visibility' }),
    ).toBe(false); // boolean
  });
  it('specific dimension subtypes never widen across siblings', () => {
    expect(
      canBindVariable(makeVar('sizing'), { kind: 'transform', field: 'x' }),
    ).toBe(false); // spacing slot
    expect(
      canBindVariable(makeVar('spacing'), {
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
  it('stroke.width → borderWidth', () => {
    const t: BindingTarget = {
      kind: 'stroke',
      strokeKey: 's1',
      field: 'width',
    };
    expect(expectedTypeForTarget(t)).toBe('borderWidth');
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
  it('text.paragraphSpacing → paragraphSpacing', () => {
    const t: BindingTarget = { kind: 'text', field: 'paragraphSpacing' };
    expect(expectedTypeForTarget(t)).toBe('paragraphSpacing');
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
