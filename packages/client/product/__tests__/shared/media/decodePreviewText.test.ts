import { describe, expect, it } from 'vitest';
import { fc, it as test } from '@fast-check/vitest';
import { decodePreviewText } from '@/shared/file-preview/decodePreviewText';

describe('text preview content validation', () => {
  test.prop([fc.string().filter((value) => !value.includes('\0'))])(
    'preserves UTF-8 text',
    (text) => {
      expect(decodePreviewText(new TextEncoder().encode(text).buffer)).toBe(
        text,
      );
    },
  );
  it('rejects binary content even when its bytes are valid UTF-8', () => {
    expect(
      decodePreviewText(new TextEncoder().encode('SQLite format 3\0').buffer),
    ).toBeNull();
  });
  it('rejects invalid UTF-8 instead of replacing bytes', () => {
    expect(decodePreviewText(new Uint8Array([0xc3, 0x28]).buffer)).toBeNull();
  });
  it.each([
    [0xff, 0xfe, 0x41, 0, 0x42, 0],
    [0xfe, 0xff, 0, 0x41, 0, 0x42],
  ])('supports BOM-marked UTF-16 documents (%j)', (...bytes) => {
    expect(decodePreviewText(new Uint8Array(bytes).buffer)).toBe('AB');
  });
  it('accepts an empty file', () => {
    expect(decodePreviewText(new ArrayBuffer(0))).toBe('');
  });
});
