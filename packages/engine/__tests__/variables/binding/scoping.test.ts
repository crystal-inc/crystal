import { describe, it, expect } from 'vitest';
import { canBindVariable, expectedTypeForTarget } from '../../../src/variables/binding/scoping';
import type { Variable } from '../../../src/variables/types';
import type { BindingTarget } from '../../../src/variables/binding/targets';

function makeVar(type: string, scopes?: string[]): Variable {
  return { name: 'test', type: type as any, value: { kind: 'raw', value: 0 } as any, scopes };
}

describe('expectedTypeForTarget', () => {
  it('transform → dimension', () => {
    expect(expectedTypeForTarget({ kind: 'transform', field: 'width' })).toBe('dimension');
  });
  it('appearance → opacity', () => {
    expect(expectedTypeForTarget({ kind: 'appearance', field: 'opacity' })).toBe('opacity');
  });
  it('appearance-visibility → boolean', () => {
    expect(expectedTypeForTarget({ kind: 'appearance-visibility' })).toBe('boolean');
  });
  it('fill paint → color', () => {
    expect(expectedTypeForTarget({ kind: 'fill', fillKey: 'f1', field: 'paint' })).toBe('color');
  });
  it('fill opacity → opacity', () => {
    expect(expectedTypeForTarget({ kind: 'fill', fillKey: 'f1', field: 'opacity' })).toBe('opacity');
  });
  it('stroke paint → color', () => {
    expect(expectedTypeForTarget({ kind: 'stroke', strokeKey: 's1', field: 'paint' })).toBe('color');
  });
  it('stroke width → dimension', () => {
    expect(expectedTypeForTarget({ kind: 'stroke', strokeKey: 's1', field: 'width' })).toBe('dimension');
  });
  it('effect color → color', () => {
    expect(expectedTypeForTarget({ kind: 'effect', effectKey: 'e1', field: 'color' })).toBe('color');
  });
  it('effect radius → dimension', () => {
    expect(expectedTypeForTarget({ kind: 'effect', effectKey: 'e1', field: 'radius' })).toBe('dimension');
  });
  it('text fontSize → dimension', () => {
    expect(expectedTypeForTarget({ kind: 'text', field: 'fontSize' })).toBe('dimension');
  });
  it('text fontFamily → fontFamily', () => {
    expect(expectedTypeForTarget({ kind: 'text', field: 'fontFamily' })).toBe('fontFamily');
  });
  it('text content → string', () => {
    expect(expectedTypeForTarget({ kind: 'text', field: 'content' })).toBe('string');
  });
  it('text textCase → textCase', () => {
    expect(expectedTypeForTarget({ kind: 'text', field: 'textCase' })).toBe('textCase');
  });
});

describe('canBindVariable', () => {
  // Type matching
  it('allows color variable to fill paint', () => {
    expect(canBindVariable(makeVar('color'), { kind: 'fill', fillKey: 'f1', field: 'paint' })).toBe(true);
  });
  it('rejects color variable to transform width', () => {
    expect(canBindVariable(makeVar('color'), { kind: 'transform', field: 'width' })).toBe(false);
  });
  it('allows dimension variable to transform width', () => {
    expect(canBindVariable(makeVar('dimension'), { kind: 'transform', field: 'width' })).toBe(true);
  });
  it('allows boolean variable to visibility', () => {
    expect(canBindVariable(makeVar('boolean'), { kind: 'appearance-visibility' })).toBe(true);
  });
  it('rejects string variable to visibility', () => {
    expect(canBindVariable(makeVar('string'), { kind: 'appearance-visibility' })).toBe(false);
  });

  // Scoping — no scopes = available everywhere
  it('dimension without scopes can bind to any dimension target', () => {
    expect(canBindVariable(makeVar('dimension'), { kind: 'text', field: 'fontSize' })).toBe(true);
    expect(canBindVariable(makeVar('dimension'), { kind: 'cornerRadius', field: 'all' })).toBe(true);
    expect(canBindVariable(makeVar('dimension'), { kind: 'transform', field: 'width' })).toBe(true);
  });

  // Scoping — with scopes restricts
  it('dimension with FONT_SIZE scope can bind to fontSize', () => {
    expect(canBindVariable(makeVar('dimension', ['FONT_SIZE']), { kind: 'text', field: 'fontSize' })).toBe(true);
  });
  it('dimension with FONT_SIZE scope cannot bind to cornerRadius', () => {
    expect(canBindVariable(makeVar('dimension', ['FONT_SIZE']), { kind: 'cornerRadius', field: 'all' })).toBe(false);
  });
  it('dimension with BORDER_RADIUS scope can bind to cornerRadius', () => {
    expect(canBindVariable(makeVar('dimension', ['BORDER_RADIUS']), { kind: 'cornerRadius', field: 'all' })).toBe(true);
  });
  it('color with STROKE_COLOR scope can bind to stroke paint', () => {
    expect(canBindVariable(makeVar('color', ['STROKE_COLOR']), { kind: 'stroke', strokeKey: 's1', field: 'paint' })).toBe(true);
  });
  it('color with STROKE_COLOR scope cannot bind to fill paint', () => {
    expect(canBindVariable(makeVar('color', ['STROKE_COLOR']), { kind: 'fill', fillKey: 'f1', field: 'paint' })).toBe(false);
  });

  // Target without scope restriction — always allows
  it('string variable can bind to text content (no scope restriction on content)', () => {
    // content requires 'string' type, so dimension won't match anyway
    expect(canBindVariable(makeVar('string'), { kind: 'text', field: 'content' })).toBe(true);
  });
});
