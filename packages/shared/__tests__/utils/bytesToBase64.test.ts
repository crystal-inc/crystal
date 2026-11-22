import { expect, it } from 'vitest';
import { bytesToBase64 } from '../../src/utils/bytesToBase64';

it('encodes only the view and puts padding only at its end on older WebViews', () => {
  const source = Uint8Array.from({ length: 20_000 }, (_, i) => i % 251);
  for (const size of [0, 1, 2, 8190, 8191, 16381, 16382]) {
    const view = source.subarray(3, 3 + size);
    const expected = Buffer.from(view).toString('base64');
    expect(bytesToBase64(view)).toBe(expected);
    Object.defineProperty(view, 'toBase64', { value: undefined });
    expect(bytesToBase64(view)).toBe(expected);
  }
});
