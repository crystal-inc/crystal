import { describe, it, expect } from 'vitest';
import { convertText } from '../convertText';
import type { FigmaNodeChange } from '../parseFigFile';

function makeTextNode(overrides: Partial<FigmaNodeChange> = {}): FigmaNodeChange {
  return {
    textData: { characters: 'hello' },
    fontSize: 16,
    fontName: { family: 'Inter', style: 'Regular', postscript: 'Inter-Regular' },
    ...overrides,
  };
}

describe('convertText — lineHeight', () => {
  it('returns "auto" when lineHeight is missing', () => {
    expect(convertText(makeTextNode()).lineHeight).toBe('auto');
  });

  it('returns "auto" when units is AUTO', () => {
    const nc = makeTextNode({ lineHeight: { value: 0, units: 'AUTO' } });
    expect(convertText(nc).lineHeight).toBe('auto');
  });

  it('returns ratio when units is PIXELS (engine renders lineHeight as fontSize multiplier)', () => {
    // fontSize defaults to 16 in makeTextNode; 24px / 16px = 1.5
    const nc = makeTextNode({ lineHeight: { value: 24, units: 'PIXELS' } });
    expect(convertText(nc).lineHeight).toBe(1.5);
  });

  it('returns ratio relative to the imported fontSize, not the default', () => {
    const nc = makeTextNode({ fontSize: 12, lineHeight: { value: 18, units: 'PIXELS' } });
    expect(convertText(nc).lineHeight).toBe(1.5);
  });

  it('returns "auto" when units is PERCENT (engine has no relative line-height)', () => {
    const nc = makeTextNode({ lineHeight: { value: 150, units: 'PERCENT' } });
    expect(convertText(nc).lineHeight).toBe('auto');
  });

  it('returns "auto" when fontSize is 0 (avoid divide-by-zero)', () => {
    const nc = makeTextNode({ fontSize: 0, lineHeight: { value: 24, units: 'PIXELS' } });
    expect(convertText(nc).lineHeight).toBe('auto');
  });
});

describe('convertText — letterSpacing', () => {
  it('returns 0 when letterSpacing is missing', () => {
    expect(convertText(makeTextNode()).letterSpacing).toBe(0);
  });

  it('returns numeric pixel value when units is PIXELS', () => {
    const nc = makeTextNode({ letterSpacing: { value: 2.5, units: 'PIXELS' } });
    expect(convertText(nc).letterSpacing).toBe(2.5);
  });

  it('returns 0 when units is PERCENT (engine has no relative letter-spacing)', () => {
    const nc = makeTextNode({ letterSpacing: { value: 10, units: 'PERCENT' } });
    expect(convertText(nc).letterSpacing).toBe(0);
  });
});

describe('convertText — verticalAlign', () => {
  it('defaults to "top" when textAlignVertical is missing', () => {
    expect(convertText(makeTextNode()).verticalAlign).toBe('top');
  });

  it('maps CENTER to "center"', () => {
    expect(convertText(makeTextNode({ textAlignVertical: 'CENTER' })).verticalAlign).toBe('center');
  });

  it('maps BOTTOM to "bottom"', () => {
    expect(convertText(makeTextNode({ textAlignVertical: 'BOTTOM' })).verticalAlign).toBe('bottom');
  });

  it('maps TOP to "top"', () => {
    expect(convertText(makeTextNode({ textAlignVertical: 'TOP' })).verticalAlign).toBe('top');
  });
});

describe('convertText — paragraphSpacing', () => {
  it('defaults to 0 when paragraphSpacing is missing', () => {
    expect(convertText(makeTextNode()).paragraphSpacing).toBe(0);
  });

  it('returns the numeric value when present', () => {
    expect(convertText(makeTextNode({ paragraphSpacing: 12 })).paragraphSpacing).toBe(12);
  });
});

describe('convertText — textDecoration', () => {
  it('defaults to "none"', () => {
    expect(convertText(makeTextNode()).textDecoration).toBe('none');
  });

  it('maps UNDERLINE to "underline"', () => {
    expect(convertText(makeTextNode({ textDecoration: 'UNDERLINE' })).textDecoration).toBe('underline');
  });

  it('maps STRIKETHROUGH to "strikethrough"', () => {
    expect(convertText(makeTextNode({ textDecoration: 'STRIKETHROUGH' })).textDecoration).toBe('strikethrough');
  });

  it('maps unknown values to "none"', () => {
    expect(convertText(makeTextNode({ textDecoration: 'WAVY' })).textDecoration).toBe('none');
  });
});

describe('convertText — textTransform (Figma textCase)', () => {
  it('defaults to "none"', () => {
    expect(convertText(makeTextNode()).textTransform).toBe('none');
  });

  it('maps UPPER to "uppercase"', () => {
    expect(convertText(makeTextNode({ textCase: 'UPPER' })).textTransform).toBe('uppercase');
  });

  it('maps LOWER to "lowercase"', () => {
    expect(convertText(makeTextNode({ textCase: 'LOWER' })).textTransform).toBe('lowercase');
  });

  it('maps TITLE to "capitalize"', () => {
    expect(convertText(makeTextNode({ textCase: 'TITLE' })).textTransform).toBe('capitalize');
  });

  it('maps SMALL_CAPS to "none" (engine has no small-caps)', () => {
    expect(convertText(makeTextNode({ textCase: 'SMALL_CAPS' })).textTransform).toBe('none');
  });
});

describe('convertText — fontWeight (substring matching order)', () => {
  function withStyle(style: string): Partial<FigmaNodeChange> {
    return { fontName: { family: 'Inter', style, postscript: `Inter-${style}` } };
  }

  it('Regular → 400', () => {
    expect(convertText(makeTextNode(withStyle('Regular'))).fontWeight).toBe(400);
  });

  it('Bold → 700', () => {
    expect(convertText(makeTextNode(withStyle('Bold'))).fontWeight).toBe(700);
  });

  it('ExtraBold → 800 (must not short-circuit on "Bold")', () => {
    expect(convertText(makeTextNode(withStyle('ExtraBold'))).fontWeight).toBe(800);
  });

  it('UltraBold → 800', () => {
    expect(convertText(makeTextNode(withStyle('UltraBold'))).fontWeight).toBe(800);
  });

  it('SemiBold Italic → 600 (composite style)', () => {
    expect(convertText(makeTextNode(withStyle('SemiBold Italic'))).fontWeight).toBe(600);
  });

  it('ExtraLight → 200 (must not short-circuit on "Light")', () => {
    expect(convertText(makeTextNode(withStyle('ExtraLight'))).fontWeight).toBe(200);
  });

  it('unknown style → 400', () => {
    expect(convertText(makeTextNode(withStyle('Foo'))).fontWeight).toBe(400);
  });
});
