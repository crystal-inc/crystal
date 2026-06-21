/**
 * `extractPartialRef` parses the autocomplete input text into the active
 * partial reference — what's been typed after the last `{` or `$` trigger.
 * Returns null once the ref has terminated (closed brace, operator,
 * whitespace, etc.).
 */
import { describe, expect, it } from 'vitest';
import { extractPartialRef } from '@/features/editor/core/values/autocomplete/extractPartialRef';

describe('extractPartialRef — `{` brace syntax', () => {
  it.each([
    ['{', { prefix: '{', partial: '' }],
    ['{spa', { prefix: '{', partial: 'spa' }],
    ['{spacing.b', { prefix: '{', partial: 'spacing.b' }],
    ['rgba(0,0,0,{op', { prefix: '{', partial: 'op' }],
  ])('%j → %j', (input, expected) => {
    expect(extractPartialRef(input)).toEqual(expected);
  });

  it.each([
    ['{spacing.base}'],
    ['{spacing.base} + 2'],
    ['no brace yet'],
  ])('%j → null (terminated or no trigger)', (input) => {
    expect(extractPartialRef(input)).toBeNull();
  });
});

describe('extractPartialRef — `$` dollar syntax', () => {
  it.each([
    ['$', { prefix: '$', partial: '' }],
    ['$base', { prefix: '$', partial: 'base' }],
    ['$spacing.lg', { prefix: '$', partial: 'spacing.lg' }],
    ['$a-b_c', { prefix: '$', partial: 'a-b_c' }],
  ])('%j → %j', (input, expected) => {
    expect(extractPartialRef(input)).toEqual(expected);
  });

  it.each([
    ['$base '],
    ['$base, '],
    ['$base}'],
  ])('%j → null (terminator after path: whitespace / comma / brace)', (input) => {
    expect(extractPartialRef(input)).toBeNull();
  });

  // The bug: previous implementation only terminated on whitespace/comma/`}`.
  // Arithmetic and grouping characters like `+`, `*`, `/`, `)`, `]`, `;`
  // were treated as part of the partial path — autocomplete kept querying
  // with garbage like `"base+1"` and matched nothing. Note `-` IS a valid
  // identifier char per REFERENCE_RE (`$kebab-case-name` is a legal path).
  it.each([
    ['$base+1'],
    ['$base + 1'],
    ['$base*2'],
    ['$base/2'],
    ['$base)'],
    ['$base]'],
    ['$base;'],
    ['$base%'],
  ])('%j → null (operator / paren / semicolon terminates the path)', (input) => {
    expect(extractPartialRef(input)).toBeNull();
  });

  it('"$base-1" treats hyphen as part of the path (REFERENCE_RE allows hyphens in segments)', () => {
    expect(extractPartialRef('$base-1')).toEqual({ prefix: '$', partial: 'base-1' });
  });
});

describe('extractPartialRef — later trigger wins', () => {
  it('uses the latest `$` when both syntaxes appear in mixed text', () => {
    expect(extractPartialRef('{a.b} + $par')).toEqual({ prefix: '$', partial: 'par' });
  });

  it('uses the latest `{` when it appears after a `$`', () => {
    expect(extractPartialRef('$a.b + {par')).toEqual({ prefix: '{', partial: 'par' });
  });
});
