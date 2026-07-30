import { describe, expect, it } from 'vitest';
import { sha256, sha256Bytes } from '../src/canonicalJson';

describe('sha256Bytes', () => {
  it('digests bytes and the equivalent ASCII string identically', () => {
    expect(sha256Bytes(new TextEncoder().encode('abc'))).toBe(sha256('abc'));
  });

  it('digests non-UTF-8 bytes without corrupting them', () => {
    // 0xFF is not valid UTF-8. Round-tripping through a string would replace it
    // with U+FFFD and silently hash a different payload.
    const a = sha256Bytes(new Uint8Array([0xff, 0x00, 0xfe]));
    const b = sha256Bytes(new Uint8Array([0xff, 0x00, 0xfd]));
    expect(a).not.toBe(b);
  });

  it('matches a known SHA-256 vector', () => {
    expect(sha256('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});
