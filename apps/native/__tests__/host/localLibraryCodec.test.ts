import { describe, expect, it } from 'vitest';
import {
  decodeLibraryFrame,
  encodeLibraryFrame,
  LIBRARY_FRAME_MAX_BODY,
} from '../../src/host/local-library/localLibraryCodec';
describe('local-library raw IPC framing', () => {
  it('round-trips arbitrary bytes without a JSON number array', () => {
    const bytes = Uint8Array.from({ length: 4096 }, (_, index) => index % 256);
    const encoded = encodeLibraryFrame(
      {
        operation: 'append',
        handleId: 'handle-one',
        operationId: 'operation-one',
      },
      bytes,
    );
    expect(encoded).toBeInstanceOf(Uint8Array);
    const decoded = decodeLibraryFrame(encoded.buffer);
    expect(decoded.header).toEqual({
      operation: 'append',
      handleId: 'handle-one',
      operationId: 'operation-one',
    });
    expect(decoded.body).toEqual(bytes);
  });
  it('rejects malformed lengths, versions, JSON arrays and oversized bodies', () => {
    const encoded = encodeLibraryFrame({
      operation: 'flush',
      handleId: 'handle-one',
    });
    const badVersion = encoded.slice();
    badVersion[3] = 99;
    expect(() => decodeLibraryFrame(badVersion)).toThrow();
    expect(() => decodeLibraryFrame(encoded.slice(0, -1))).toThrow();
    expect(() => decodeLibraryFrame([...encoded])).toThrow();
    expect(() =>
      encodeLibraryFrame(
        { operation: 'append' },
        new Uint8Array(LIBRARY_FRAME_MAX_BODY + 1),
      ),
    ).toThrow();
  });
});
