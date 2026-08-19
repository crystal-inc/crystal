import { afterEach, describe, expect, it, vi } from 'vitest';
import { utf8ByteLength } from '../../src/text/utf8';

/**
 * The byte count and the codecs' own behaviour. That NO module builds a codec at
 * import time is the package-wide guard in `../moduleScopeSideEffects.test.ts`.
 */

/** Evaluate `load` in a scope where neither codec exists, as a plugin main thread does. */
async function withoutTextCodecs<T>(load: () => Promise<T>): Promise<T> {
  const globals = globalThis as unknown as Record<string, unknown>;
  const savedEncoder = globals.TextEncoder;
  const savedDecoder = globals.TextDecoder;
  delete globals.TextEncoder;
  delete globals.TextDecoder;
  try {
    return await load();
  } finally {
    globals.TextEncoder = savedEncoder;
    globals.TextDecoder = savedDecoder;
  }
}

afterEach(() => {
  vi.resetModules();
});

/**
 * These run in Node, where the real `TextEncoder` exists, so the arithmetic is
 * pinned against it rather than against a second hand-written expectation that
 * could drift the same way the first one would.
 */
describe('utf8ByteLength', () => {
  const reference = new TextEncoder();

  const HIGH_SURROGATE = String.fromCharCode(0xd800);
  const LOW_SURROGATE = String.fromCharCode(0xdc00);

  const cases: readonly (readonly [string, string])[] = [
    ['ascii', 'hello world'],
    ['empty', ''],
    ['two-byte latin', 'zażółć gęślą jaźń'],
    ['two-byte boundary', String.fromCharCode(0x7ff)],
    ['three-byte boundary', String.fromCharCode(0x800) + String.fromCharCode(0xffff)],
    ['cjk', '設計ツール'],
    ['surrogate pair, four bytes', '😀🎨'],
    ['pair beside plain text', 'a😀b'],
    ['lone high surrogate', `a${HIGH_SURROGATE}b`],
    ['lone low surrogate', `a${LOW_SURROGATE}b`],
    ['high surrogate at the very end', `a${HIGH_SURROGATE}`],
    ['reversed surrogates', `${LOW_SURROGATE}${HIGH_SURROGATE}`],
    ['NUL', 'a\0b'],
    ['JSON, which is what the quotas actually measure', JSON.stringify({ k: '😀ż', n: 1 })],
  ];

  it.each(cases)('counts %s exactly as TextEncoder does', (_label, text) => {
    expect(utf8ByteLength(text)).toBe(reference.encode(text).length);
  });

  it('needs no codec, so it works on a thread that has none', async () => {
    // Measured with the real encoder BEFORE it is taken away, so this stays an
    // equivalence check rather than a hand-written number that can drift.
    const expected = cases.map(([, text]) => reference.encode(text).length);

    await withoutTextCodecs(async () => {
      expect(cases.map(([, text]) => utf8ByteLength(text))).toEqual(expected);
    });
  });
});

describe('the lazily constructed codecs', () => {
  it('encode and decode UTF-8 once a host provides them', async () => {
    const { strictUtf8Decoder, utf8Encoder } = await import('../../src/text/utf8');
    const bytes = utf8Encoder().encode('héllo · 🌍');

    expect(bytes).toEqual(new TextEncoder().encode('héllo · 🌍'));
    expect(strictUtf8Decoder().decode(bytes)).toBe('héllo · 🌍');
    expect(() => strictUtf8Decoder().decode(new Uint8Array([0xff]))).toThrow();
  });

  it('construct one codec per kind and reuse it', async () => {
    const { strictUtf8Decoder, utf8Encoder } = await import('../../src/text/utf8');

    expect(utf8Encoder()).toBe(utf8Encoder());
    expect(strictUtf8Decoder()).toBe(strictUtf8Decoder());
  });

  it('construct nothing until first use', async () => {
    await import('../../src/text/utf8');
    vi.resetModules();

    await withoutTextCodecs(async () => {
      const module = await import('../../src/text/utf8');

      // Importing succeeded, so nothing was constructed at module scope — and the
      // construction really is only deferred, not gone.
      expect(() => module.utf8Encoder()).toThrow(ReferenceError);
      expect(() => module.strictUtf8Decoder()).toThrow(ReferenceError);
    });
  });
});
