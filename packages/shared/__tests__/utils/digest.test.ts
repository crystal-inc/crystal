import { afterEach, describe, expect, it, vi } from 'vitest';
import { bytesToHex, sha256, sha256Async } from '../../src';

const encode = (text: string) => new TextEncoder().encode(text);

describe('bytesToHex', () => {
  it('encodes an ArrayBuffer as lower-case, zero-padded hex', () => {
    expect(bytesToHex(new Uint8Array([0, 1, 15, 16, 255]).buffer)).toBe(
      '00010f10ff',
    );
  });

  it('encodes only the window of a Uint8Array view', () => {
    const backing = new Uint8Array([0xaa, 0x01, 0xab, 0xcd, 0xbb]);
    expect(bytesToHex(new Uint8Array(backing.buffer, 1, 3))).toBe('01abcd');
  });

  it('encodes empty input as an empty string', () => {
    expect(bytesToHex(new Uint8Array())).toBe('');
  });
});

describe('sha256Async', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
  ])('matches the sync sha256 for %j', async (text, expected) => {
    expect(await sha256Async(encode(text))).toBe(expected);
    expect(sha256(text)).toBe(expected);
  });

  it('hashes an ArrayBuffer and only the window of a view', async () => {
    const backing = encode('xabcx');
    const view = new Uint8Array(backing.buffer, 1, 3);
    expect(await sha256Async(view)).toBe(sha256('abc'));
    expect(await sha256Async(encode('abc').buffer)).toBe(sha256('abc'));
  });

  it('throws a stable error without Web Crypto', async () => {
    vi.stubGlobal('crypto', undefined);
    await expect(sha256Async(encode('abc'))).rejects.toThrow(
      'SHA256_DIGEST_UNAVAILABLE',
    );
  });
});
