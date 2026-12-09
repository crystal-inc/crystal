/**
 * `extractPartialRef` parses the autocomplete input text into the active
 * partial reference — what's been typed after the last `{` or `$` trigger.
 * Returns null once the ref has terminated (closed brace, operator,
 * whitespace, etc.).
 */
import { describe, expect, it } from 'vitest';
import { extractPartialRef } from '@/features/editor/core/values/autocomplete/extractPartialRef';

describe('extractPartialRef — `{` brace syntax', () => {
  it('extracts active brace references', () => {
    const cases = [
      ['{', { prefix: '{', partial: '' }],
      ['{spa', { prefix: '{', partial: 'spa' }],
      ['{spacing.b', { prefix: '{', partial: 'spacing.b' }],
      ['rgba(0,0,0,{op', { prefix: '{', partial: 'op' }],
    ] as const;

    for (const [input, expected] of cases) {
      expect.soft(extractPartialRef(input), input).toEqual(expected);
    }
  });

  it('returns null after the brace closes or when there is no trigger', () => {
    const inputs = ['{spacing.base}', '{spacing.base} + 2', 'no brace yet'];
    for (const input of inputs) {
      expect.soft(extractPartialRef(input), input).toBeNull();
    }
  });
});

describe('extractPartialRef — `$` dollar syntax', () => {
  it('extracts active dollar references', () => {
    const cases = [
      ['$', { prefix: '$', partial: '' }],
      ['$base', { prefix: '$', partial: 'base' }],
      ['$spacing.lg', { prefix: '$', partial: 'spacing.lg' }],
      ['$a-b_c', { prefix: '$', partial: 'a-b_c' }],
    ] as const;

    for (const [input, expected] of cases) {
      expect.soft(extractPartialRef(input), input).toEqual(expected);
    }
  });

  it('ends a dollar reference at whitespace, comma, or a closing brace', () => {
    for (const input of ['$base ', '$base, ', '$base}']) {
      expect.soft(extractPartialRef(input), JSON.stringify(input)).toBeNull();
    }
  });

  // The bug: previous implementation only terminated on whitespace/comma/`}`.
  // Arithmetic and grouping characters like `+`, `*`, `/`, `)`, `]`, `;`
  // were treated as part of the partial path — autocomplete kept querying
  // with garbage like `"base+1"` and matched nothing. Note `-` IS a valid
  // identifier char per REFERENCE_RE (`$kebab-case-name` is a legal path).
  it('ends a dollar reference at operators and grouping punctuation', () => {
    const inputs = [
      '$base+1',
      '$base + 1',
      '$base*2',
      '$base/2',
      '$base)',
      '$base]',
      '$base;',
      '$base%',
    ];

    for (const input of inputs) {
      expect.soft(extractPartialRef(input), input).toBeNull();
    }
  });

  it('"$base-1" treats hyphen as part of the path (REFERENCE_RE allows hyphens in segments)', () => {
    expect(extractPartialRef('$base-1')).toEqual({
      prefix: '$',
      partial: 'base-1',
    });
  });
});

describe('extractPartialRef — later trigger wins', () => {
  it('uses the latest `$` when both syntaxes appear in mixed text', () => {
    expect(extractPartialRef('{a.b} + $par')).toEqual({
      prefix: '$',
      partial: 'par',
    });
  });

  it('uses the latest `{` when it appears after a `$`', () => {
    expect(extractPartialRef('$a.b + {par')).toEqual({
      prefix: '{',
      partial: 'par',
    });
  });
});
