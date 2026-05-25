import { describe, it, expect, beforeEach } from 'vitest';
import { hasMsdfFont, isStaticMsdfFont, getMsdfFontFamily, registerMsdfFont, clearMsdfRegistry } from '../../../../src/shapes/text/msdf/msdfFontRegistry';

describe('msdfFontRegistry', () => {
  beforeEach(() => clearMsdfRegistry());

  it('hasMsdfFont returns false before anything is registered', () => {
    expect(hasMsdfFont('Inter', 400, false)).toBe(false);
  });

  it('register + lookup roundtrip', () => {
    registerMsdfFont({ family: 'Inter', weight: 400, italic: false, bitmapFontFamily: 'Inter-MSDF-Regular' });
    expect(hasMsdfFont('Inter', 400, false)).toBe(true);
    expect(getMsdfFontFamily('Inter', 400, false)).toBe('Inter-MSDF-Regular');
  });

  it('treats weight+italic as part of the key', () => {
    registerMsdfFont({ family: 'Inter', weight: 400, italic: false, bitmapFontFamily: 'Inter-MSDF-Regular' });
    expect(hasMsdfFont('Inter', 700, false)).toBe(false);
    expect(hasMsdfFont('Inter', 400, true)).toBe(false);
  });

  it('getMsdfFontFamily returns null for unregistered triples', () => {
    expect(getMsdfFontFamily('Roboto', 400, false)).toBeNull();
  });

  describe('isStaticMsdfFont', () => {
    it('returns false for unregistered tuples', () => {
      expect(isStaticMsdfFont('Inter', 400, false)).toBe(false);
    });

    it('returns true ONLY when source === "static"', () => {
      registerMsdfFont({ family: 'Inter', weight: 400, italic: false, bitmapFontFamily: 'Inter-Regular', source: 'static' });
      expect(isStaticMsdfFont('Inter', 400, false)).toBe(true);
      expect(hasMsdfFont('Inter', 400, false)).toBe(true);
    });

    it('returns false for dynamic-source entries (worker-baked tuples must re-bake on subset arrival)', () => {
      registerMsdfFont({ family: 'Roboto', weight: 400, italic: false, bitmapFontFamily: 'Roboto-MSDF', source: 'dynamic' });
      // hasMsdfFont sees it (registered); isStaticMsdfFont rejects it
      // (provenance is worker-baked, not bundled). This is the exact split
      // the SDF extractor relies on to decide "skip" vs "re-bake".
      expect(hasMsdfFont('Roboto', 400, false)).toBe(true);
      expect(isStaticMsdfFont('Roboto', 400, false)).toBe(false);
    });

    it('treats absent source field as non-static (legacy default = dynamic)', () => {
      registerMsdfFont({ family: 'Legacy', weight: 400, italic: false, bitmapFontFamily: 'Legacy' });
      expect(hasMsdfFont('Legacy', 400, false)).toBe(true);
      expect(isStaticMsdfFont('Legacy', 400, false)).toBe(false);
    });
  });
});
