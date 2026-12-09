import { describe, expect, it } from 'vitest';
import {
  computeImageHash,
  decodeStoredImageRef,
  encodeStoredImageRef,
  isLegacyImageHash,
  isStoredImageKey,
} from '../../src';

describe('image keys', () => {
  it('addresses bytes by their SHA-256', () => {
    const key = computeImageHash(new TextEncoder().encode('abc'));
    expect(key).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(isStoredImageKey(key)).toBe(true);
    expect(isLegacyImageHash('a'.repeat(40))).toBe(true);
    expect(isStoredImageKey('a'.repeat(40))).toBe(false);
  });

  it('round-trips a stored-image marker and never mistakes image bytes for one', () => {
    const key = 'c'.repeat(64);
    expect(decodeStoredImageRef(encodeStoredImageRef(key))).toBe(key);
    expect(decodeStoredImageRef(new Uint8Array([137, 80, 78, 71]))).toBeNull();
    const lookalike = new TextEncoder().encode(
      'crystal-stored-image:sha256:' + 'z'.repeat(64),
    );
    expect(decodeStoredImageRef(lookalike)).toBeNull();
    expect(() => encodeStoredImageRef('a'.repeat(40))).toThrow();
  });
});
