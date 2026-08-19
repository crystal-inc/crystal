import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * The codecs' own behaviour. That NO module builds one at import time is the
 * package-wide guard in `../moduleScopeSideEffects.test.ts`.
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
