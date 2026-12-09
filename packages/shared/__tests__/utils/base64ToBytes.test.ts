import { afterEach, expect, it, vi } from 'vitest';
import { base64ToBytes } from '../../src/utils/base64ToBytes';

const native = Object.getOwnPropertyDescriptor(Uint8Array, 'fromBase64');

afterEach(() => {
  if (native) Object.defineProperty(Uint8Array, 'fromBase64', native);
  else delete (Uint8Array as { fromBase64?: unknown }).fromBase64;
  vi.restoreAllMocks();
});

it('decodes across chunk boundaries with and without padding on older WebViews', () => {
  Object.defineProperty(Uint8Array, 'fromBase64', {
    value: undefined,
    configurable: true,
  });
  const atob = vi.spyOn(globalThis, 'atob');
  const source = Uint8Array.from({ length: 60_000 }, (_, i) => (i * 7) % 256);
  for (const size of [0, 1, 2, 3, 24_575, 24_576, 24_577, 60_000]) {
    const view = source.subarray(0, size);
    const encoded = Buffer.from(view).toString('base64');
    // Buffer comparison: deep-equality over 60k elements dominates the test's time.
    expect(Buffer.compare(base64ToBytes(encoded), view)).toBe(0);
    expect(
      Buffer.compare(base64ToBytes(encoded.replace(/=+$/, '')), view),
    ).toBe(0);
  }
  // The intermediate binary string stays bounded instead of spanning the payload.
  atob.mockClear();
  base64ToBytes(Buffer.from(source).toString('base64'));
  expect(atob.mock.calls.length).toBeGreaterThan(1);
  expect(() => base64ToBytes('a')).toThrow();
  expect(() => base64ToBytes('ab$d')).toThrow();
});

it('uses the native decoder when the runtime has one', () => {
  const fromBase64 = vi.fn(() => new Uint8Array([1, 2, 3]));
  Object.defineProperty(Uint8Array, 'fromBase64', {
    value: fromBase64,
    configurable: true,
  });
  expect(base64ToBytes('AQID')).toEqual(new Uint8Array([1, 2, 3]));
  expect(fromBase64).toHaveBeenCalledWith('AQID');
});
