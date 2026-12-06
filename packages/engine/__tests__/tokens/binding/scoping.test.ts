import { expect, it } from 'vitest';
import {
  canBindToken,
  expectedTypeForTarget,
} from '../../../src/tokens/binding/scoping';
import type { BindingTarget } from '../../../src/tokens/binding/targets';
import type { Token, TokenType } from '../../../src/tokens/types';

const width = { kind: 'transform', field: 'width' } as const;
const x = { kind: 'transform', field: 'x' } as const;
const y = { kind: 'transform', field: 'y' } as const;
const corner = { kind: 'cornerRadius', field: 'all' } as const;
const fontSize = { kind: 'text', field: 'fontSize' } as const;
const opacity = { kind: 'appearance', field: 'opacity' } as const;
const visibility = { kind: 'appearance-visibility' } as const;
const content = { kind: 'text', field: 'content' } as const;
const fill = { kind: 'fill', fillKey: 'f1', field: 'paint' } as const;
const fillOpacity = { ...fill, field: 'opacity' } as const;
const stroke = { kind: 'stroke', strokeKey: 's1', field: 'paint' } as const;
const strokeWidth = { ...stroke, field: 'width' } as const;
const effect = { kind: 'effect', effectKey: 'e1', field: 'color' } as const;
const radius = { ...effect, field: 'radius' } as const;

function token(type: TokenType): Token {
  return { name: 'test', type, value: { type, source: '{sample}' } };
}

it('chooses the authored grammar from the addressed paint, effect and appearance field', () => {
  expect(expectedTypeForTarget(fill)).toBe('color');
  expect(expectedTypeForTarget(fillOpacity)).toBe('opacity');
  expect(expectedTypeForTarget(stroke)).toBe('color');
  expect(expectedTypeForTarget(strokeWidth)).toBe('strokeWidth');
  expect(expectedTypeForTarget(effect)).toBe('color');
  expect(expectedTypeForTarget(radius)).toBe('spacing');
  expect(expectedTypeForTarget({ ...effect, field: 'offsetX' })).toBe(
    'spacing',
  );
  expect(expectedTypeForTarget(opacity)).toBe('opacity');
  expect(expectedTypeForTarget(visibility)).toBe('boolean');
});

it('chooses distinct sizing, placement and corner grammars', () => {
  expect(expectedTypeForTarget(width)).toBe('sizing');
  expect(expectedTypeForTarget({ ...width, field: 'height' })).toBe('sizing');
  expect(expectedTypeForTarget(x)).toBe('spacing');
  expect(expectedTypeForTarget(y)).toBe('spacing');
  expect(expectedTypeForTarget(corner)).toBe('borderRadius');
});

it('chooses text grammars without treating literal content as a bindable token type', () => {
  expect(expectedTypeForTarget(content)).toBe('keyword');
  expect(expectedTypeForTarget(fontSize)).toBe('fontSize');
  expect(expectedTypeForTarget({ kind: 'text', field: 'fontFamily' })).toBe(
    'fontFamily',
  );
  expect(expectedTypeForTarget({ kind: 'text', field: 'textCase' })).toBe(
    'textCase',
  );
  expect(expectedTypeForTarget({ kind: 'text', field: 'lineHeight' })).toBe(
    'lineHeight',
  );
  expect(expectedTypeForTarget({ kind: 'text', field: 'letterSpacing' })).toBe(
    'letterSpacing',
  );
  expect(
    expectedTypeForTarget({ kind: 'text', field: 'paragraphSpacing' }),
  ).toBe('dimension');
  expect(canBindToken(token('fontFamily'), content)).toBe(false);
});

it('keeps color compatibility on each collection without leaking onto sizing', () => {
  const color = token('color');
  expect(canBindToken(color, fill)).toBe(true);
  expect(canBindToken(color, stroke)).toBe(true);
  expect(canBindToken(color, effect)).toBe(true);
  expect(canBindToken(color, width)).toBe(false);
});

it('prevents numeric dimension siblings from widening onto one another', () => {
  const accepted: readonly (readonly [
    TokenType,
    BindingTarget,
    BindingTarget,
  ])[] = [
    ['fontSize', fontSize, corner],
    ['borderRadius', corner, fontSize],
    ['strokeWidth', strokeWidth, width],
    ['sizing', width, x],
    ['spacing', x, width],
  ];
  for (const [type, matching, sibling] of accepted) {
    const value = token(type);
    expect(canBindToken(value, matching), type).toBe(true);
    expect(canBindToken(value, sibling), type).toBe(false);
  }
  expect(canBindToken(token('sizing'), { ...width, field: 'height' })).toBe(
    true,
  );
  const spacing = token('spacing');
  expect(canBindToken(spacing, radius)).toBe(true);
  expect(canBindToken(spacing, fontSize)).toBe(false);
});

it('keeps Number and Dimension policy broad enough for their numeric targets', () => {
  const number = token('number');
  for (const target of [
    width,
    x,
    corner,
    fontSize,
    opacity,
    { ...width, field: 'rotation' } as const,
  ]) {
    expect(canBindToken(number, target), target.kind).toBe(true);
  }
  expect(canBindToken(number, fill)).toBe(false);
  expect(canBindToken(number, visibility)).toBe(false);
  expect(canBindToken(token('fontFamily'), visibility)).toBe(false);
  const dimension = token('dimension');
  expect(canBindToken(dimension, x)).toBe(true);
  expect(canBindToken(dimension, opacity)).toBe(false);
});
