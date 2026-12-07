import { describe, expect, it } from 'vitest';
import {
  CANONICAL_JSON_LIMITS,
  canonicalJsonStringify,
  hashCanonicalJsonValue,
  sha256,
} from '../src/canonicalJson';

const DEFAULT_MAX = CANONICAL_JSON_LIMITS.maxStringLength;

describe('canonical JSON string budget', () => {
  it('keeps the ordinary per-field bound when no budget is stated', () => {
    // Pinned to the literal, not to itself: `@repo/engine` independently chose
    // the same number for a scene snapshot's fields, so moving this one moves
    // a bound two modules agreed on.
    expect(DEFAULT_MAX).toBe(16_384);
    expect(() =>
      hashCanonicalJsonValue({ name: 'x'.repeat(DEFAULT_MAX + 1) }),
    ).toThrow(/is too long/);
    expect(() =>
      canonicalJsonStringify({ name: 'x'.repeat(DEFAULT_MAX + 1) }),
    ).toThrow(/is too long/);
    expect(
      hashCanonicalJsonValue({ name: 'x'.repeat(DEFAULT_MAX) }),
    ).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it('hashes a string the stated budget admits and refuses one past it', () => {
    const budget = { maxStringLength: DEFAULT_MAX * 8 };
    const document = 'x'.repeat(budget.maxStringLength);

    expect(hashCanonicalJsonValue({ document }, budget)).toMatch(
      /^sha256:[0-9a-f]{64}$/,
    );
    expect(() =>
      hashCanonicalJsonValue({ document: `${document}x` }, budget),
    ).toThrow(/is too long/);
  });

  it('states a budget rather than removing one', () => {
    const document = 'x'.repeat(DEFAULT_MAX + 1);
    for (const maxStringLength of [
      Number.POSITIVE_INFINITY,
      Number.NaN,
      -1,
      0,
      1.5,
      Number.MAX_SAFE_INTEGER + 2,
    ]) {
      expect(() =>
        hashCanonicalJsonValue({ document }, { maxStringLength }),
      ).toThrow(/string bound/i);
    }
  });

  it('confines a raised budget to the call that states it', () => {
    const document = 'x'.repeat(DEFAULT_MAX + 1);
    hashCanonicalJsonValue({ document }, { maxStringLength: DEFAULT_MAX * 8 });

    expect(() => hashCanonicalJsonValue({ document })).toThrow(/is too long/);
    expect(CANONICAL_JSON_LIMITS.maxStringLength).toBe(DEFAULT_MAX);
  });

  it('produces the digest of the same canonical text the stringifier writes', () => {
    const budget = { maxStringLength: DEFAULT_MAX * 2 };
    const document = 'y'.repeat(DEFAULT_MAX + 10);
    const value = { b: 1, document, a: 2 };
    const canonicalText = `{"a":2,"b":1,"document":"${document}"}`;

    expect(canonicalJsonStringify(value, budget)).toBe(canonicalText);
    expect(hashCanonicalJsonValue(value, budget)).toBe(
      `sha256:${sha256(canonicalText)}`,
    );
  });

  it('bounds UTF-16 code units, not UTF-8 bytes', () => {
    // One astral character is two code units and four UTF-8 bytes. The bound
    // is stated in the unit `String.length` reports, so a caller deriving one
    // from a byte budget is never loosening it.
    const astral = '\u{1F600}'.repeat(DEFAULT_MAX / 2);
    expect(astral.length).toBe(DEFAULT_MAX);
    expect(new TextEncoder().encode(astral).byteLength).toBe(DEFAULT_MAX * 2);

    expect(hashCanonicalJsonValue({ astral })).toMatch(/^sha256:/);
    expect(() => hashCanonicalJsonValue({ astral: `${astral}a` })).toThrow(
      /is too long/,
    );
  });
});
