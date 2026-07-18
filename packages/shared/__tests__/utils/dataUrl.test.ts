import { describe, expect, it } from 'vitest';
import { decodeDataUrl } from '../../src/utils/dataUrl';

/** A 1×1 transparent PNG data URL — a minimal valid base64 asset payload. */
const PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC';

describe('decodeDataUrl', () => {
  it('decodes a base64 data URL body to bytes (ok result)', () => {
    const result = decodeDataUrl(PNG_DATA_URL);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.bytes).toBeInstanceOf(Uint8Array);
      expect(result.bytes.length).toBeGreaterThan(0);
      // PNG magic number — proves the base64 decoded correctly.
      expect(Array.from(result.bytes.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
    }
  });

  it('decodes a percent-encoded (non-base64) data URL body to bytes', () => {
    const result = decodeDataUrl('data:text/plain,hello%20world');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(new TextDecoder().decode(result.bytes)).toBe('hello world');
    }
  });

  it('returns an err (never throws) for a data URL missing the "," separator', () => {
    const result = decodeDataUrl('data:image/png;base64');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(/separator/i);
  });

  it('returns an err (never throws) for an invalid base64 payload', () => {
    // `@` is outside the base64 alphabet — `atob` throws; the decoder must catch
    // it and report, not crash the caller.
    const result = decodeDataUrl('data:image/png;base64,@@@not-base64@@@');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(/base64/i);
  });

  it('returns an err for a non-data URL scheme (e.g. a blob URL)', () => {
    const result = decodeDataUrl('blob:https://example.com/abc-123');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(/data:/i);
  });
});
