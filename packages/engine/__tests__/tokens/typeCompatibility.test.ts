import { describe, expect, it } from 'vitest';
import { subsumesTokenType } from '../../src/tokens/typeCompatibility';
import type { TokenType } from '../../src/tokens/types';

// The accepted reference types are a product contract. A runtime list shared
// with the implementation would silently drop a test when it loses a subtype.
const NUMBER_COMPATIBILITY = {
  color: false,
  number: false,
  dimension: true,
  opacity: true,
  sizing: true,
  spacing: true,
  borderRadius: true,
  strokeWidth: true,
  fontSize: true,
  lineHeight: true,
  letterSpacing: true,
  fontFamily: false,
  fontWeight: false,
  textCase: false,
  textDecoration: false,
  boolean: false,
  typography: false,
  stroke: false,
  effect: false,
  string: false,
} satisfies Record<TokenType | 'string', boolean>;

describe('subsumesTokenType', () => {
  it('accepts precisely the bare-number subtypes for a number reference', () => {
    const actual = Object.fromEntries(
      Object.keys(NUMBER_COMPATIBILITY).map((specific) => [
        specific,
        subsumesTokenType('number', specific),
      ]),
    );
    expect(actual).toEqual(NUMBER_COMPATIBILITY);
  });

  it('leaves exact type equality to the caller', () => {
    expect(subsumesTokenType('sizing', 'sizing')).toBe(false);
  });

  it('does not run backwards or treat dimension as another umbrella', () => {
    expect(subsumesTokenType('sizing', 'number')).toBe(false);
    expect(subsumesTokenType('sizing', 'spacing')).toBe(false);
    expect(subsumesTokenType('dimension', 'fontSize')).toBe(false);
  });

  it('rejects unknown types on either side', () => {
    expect(subsumesTokenType('not-a-type', 'sizing')).toBe(false);
    expect(subsumesTokenType('number', 'not-a-type')).toBe(false);
  });
});
