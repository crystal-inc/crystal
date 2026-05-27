import { describe, it, expect, beforeEach } from 'vitest';
import { hasMsdfFont, getMsdfFontFamily, registerMsdfFont, clearMsdfRegistry } from '../../../../src/shapes/text/msdf/msdfFontRegistry';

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

  it('re-registering the same slot replaces the bitmapFontFamily', () => {
    registerMsdfFont({ family: 'Roboto', weight: 400, italic: false, bitmapFontFamily: 'Roboto-MSDF-v1' });
    registerMsdfFont({ family: 'Roboto', weight: 400, italic: false, bitmapFontFamily: 'Roboto-MSDF-v2' });
    expect(getMsdfFontFamily('Roboto', 400, false)).toBe('Roboto-MSDF-v2');
  });
});
