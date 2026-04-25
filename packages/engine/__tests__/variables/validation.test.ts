import { describe, it, expect } from 'vitest';
import { validateValue, validateName } from '../../src/variables/validation';

describe('validateValue', () => {
  // ------------------------------------------------------------------ color
  describe('color', () => {
    it('accepts RGBA object', () => {
      expect(validateValue('color', { r: 0.1, g: 0.2, b: 0.3, a: 1 })).toEqual({ ok: true });
    });
    it('rejects missing channel', () => {
      expect(validateValue('color', { r: 0.1, g: 0.2, b: 0.3 }).ok).toBe(false);
    });
    it('rejects number', () => {
      expect(validateValue('color', 0xff0000).ok).toBe(false);
    });
    it('rejects null', () => {
      expect(validateValue('color', null).ok).toBe(false);
    });
  });

  // --------------------------------------------------- non-negative numbers
  describe('sizing / spacing / borderRadius / borderWidth / paragraphSpacing', () => {
    const types = ['sizing', 'spacing', 'borderRadius', 'borderWidth', 'paragraphSpacing'] as const;
    for (const t of types) {
      it(`${t} accepts 0 and positive`, () => {
        expect(validateValue(t, 0)).toEqual({ ok: true });
        expect(validateValue(t, 8)).toEqual({ ok: true });
      });
      it(`${t} rejects negative`, () => {
        expect(validateValue(t, -1).ok).toBe(false);
      });
      it(`${t} rejects non-number`, () => {
        expect(validateValue(t, '8').ok).toBe(false);
      });
      it(`${t} rejects NaN / Infinity`, () => {
        expect(validateValue(t, NaN).ok).toBe(false);
        expect(validateValue(t, Infinity).ok).toBe(false);
      });
    }
  });

  // --------------------------------------------------------------- fontSize
  describe('fontSize', () => {
    it('accepts positive', () => {
      expect(validateValue('fontSize', 16)).toEqual({ ok: true });
    });
    it('rejects zero', () => {
      expect(validateValue('fontSize', 0).ok).toBe(false);
    });
    it('rejects negative', () => {
      expect(validateValue('fontSize', -1).ok).toBe(false);
    });
    it('rejects Infinity', () => {
      expect(validateValue('fontSize', Infinity).ok).toBe(false);
    });
  });

  // ------------------------------------------------ signed finite numbers
  describe('lineHeight / letterSpacing / dimension', () => {
    const types = ['lineHeight', 'letterSpacing', 'dimension'] as const;
    for (const t of types) {
      it(`${t} accepts 0`, () => expect(validateValue(t, 0)).toEqual({ ok: true }));
      it(`${t} accepts negative`, () => expect(validateValue(t, -2)).toEqual({ ok: true }));
      it(`${t} rejects NaN`, () => expect(validateValue(t, NaN).ok).toBe(false));
      it(`${t} rejects string`, () => expect(validateValue(t, 'x').ok).toBe(false));
    }
  });

  // ----------------------------------------------------------------- number
  describe('number', () => {
    it('accepts finite', () => {
      expect(validateValue('number', 42)).toEqual({ ok: true });
      expect(validateValue('number', -3.14)).toEqual({ ok: true });
    });
    it('rejects Infinity', () => {
      expect(validateValue('number', Infinity).ok).toBe(false);
    });
    it('rejects non-number', () => {
      expect(validateValue('number', '42').ok).toBe(false);
    });
  });

  // ---------------------------------------------------------------- opacity
  describe('opacity', () => {
    it('accepts 0, 0.5, 1', () => {
      expect(validateValue('opacity', 0)).toEqual({ ok: true });
      expect(validateValue('opacity', 0.5)).toEqual({ ok: true });
      expect(validateValue('opacity', 1)).toEqual({ ok: true });
    });
    it('rejects > 1', () => {
      expect(validateValue('opacity', 1.1).ok).toBe(false);
    });
    it('rejects < 0', () => {
      expect(validateValue('opacity', -0.1).ok).toBe(false);
    });
  });

  // ---------------------------------------------------------------- boolean
  describe('boolean', () => {
    it('accepts true/false', () => {
      expect(validateValue('boolean', true)).toEqual({ ok: true });
      expect(validateValue('boolean', false)).toEqual({ ok: true });
    });
    it('rejects 0/1', () => {
      expect(validateValue('boolean', 1).ok).toBe(false);
      expect(validateValue('boolean', 0).ok).toBe(false);
    });
    it('rejects strings', () => {
      expect(validateValue('boolean', 'true').ok).toBe(false);
    });
  });

  // -------------------------------- strings (string / fontFamily / asset / other)
  describe('string / fontFamily / asset / other', () => {
    const types = ['string', 'fontFamily', 'asset', 'other'] as const;
    for (const t of types) {
      it(`${t} accepts string (including empty)`, () => {
        expect(validateValue(t, 'hello')).toEqual({ ok: true });
        expect(validateValue(t, '')).toEqual({ ok: true });
      });
      it(`${t} rejects number`, () => {
        expect(validateValue(t, 1).ok).toBe(false);
      });
    }
  });

  // ------------------------------------------------------------ fontWeight
  describe('fontWeight', () => {
    it('accepts 1..1000', () => {
      expect(validateValue('fontWeight', 1)).toEqual({ ok: true });
      expect(validateValue('fontWeight', 400)).toEqual({ ok: true });
      expect(validateValue('fontWeight', 1000)).toEqual({ ok: true });
    });
    it('accepts keyword strings', () => {
      expect(validateValue('fontWeight', 'bold')).toEqual({ ok: true });
    });
    it('rejects 0', () => {
      expect(validateValue('fontWeight', 0).ok).toBe(false);
    });
    it('rejects > 1000', () => {
      expect(validateValue('fontWeight', 1001).ok).toBe(false);
    });
    it('rejects empty string', () => {
      expect(validateValue('fontWeight', '').ok).toBe(false);
    });
  });

  // -------------------------------------------------------------- textCase
  describe('textCase', () => {
    it('accepts 4 keywords', () => {
      expect(validateValue('textCase', 'none')).toEqual({ ok: true });
      expect(validateValue('textCase', 'uppercase')).toEqual({ ok: true });
      expect(validateValue('textCase', 'lowercase')).toEqual({ ok: true });
      expect(validateValue('textCase', 'capitalize')).toEqual({ ok: true });
    });
    it('rejects unknown keyword', () => {
      expect(validateValue('textCase', 'SMALL_CAPS').ok).toBe(false);
    });
    it('rejects non-string', () => {
      expect(validateValue('textCase', 0).ok).toBe(false);
    });
  });

  // --------------------------------------------------------- textDecoration
  describe('textDecoration', () => {
    it('accepts 3 keywords', () => {
      expect(validateValue('textDecoration', 'none')).toEqual({ ok: true });
      expect(validateValue('textDecoration', 'underline')).toEqual({ ok: true });
      expect(validateValue('textDecoration', 'strikethrough')).toEqual({ ok: true });
    });
    it('rejects unknown keyword', () => {
      expect(validateValue('textDecoration', 'overline').ok).toBe(false);
    });
  });

  // --------------------------------------------------------------- duration
  describe('duration', () => {
    it('accepts 0 and positive', () => {
      expect(validateValue('duration', 0)).toEqual({ ok: true });
      expect(validateValue('duration', 250)).toEqual({ ok: true });
    });
    it('rejects negative', () => {
      expect(validateValue('duration', -1).ok).toBe(false);
    });
    it('rejects Infinity', () => {
      expect(validateValue('duration', Infinity).ok).toBe(false);
    });
  });

  // ----------------------------------------------------------- cubicBezier
  describe('cubicBezier', () => {
    it('accepts [0,0,1,1]', () => {
      expect(validateValue('cubicBezier', [0, 0, 1, 1])).toEqual({ ok: true });
    });
    it('accepts out-of-range y values', () => {
      expect(validateValue('cubicBezier', [0.5, -0.5, 0.5, 1.5])).toEqual({ ok: true });
    });
    it('rejects x1 > 1', () => {
      expect(validateValue('cubicBezier', [1.1, 0, 1, 1]).ok).toBe(false);
    });
    it('rejects x2 < 0', () => {
      expect(validateValue('cubicBezier', [0, 0, -0.1, 1]).ok).toBe(false);
    });
    it('rejects wrong length', () => {
      expect(validateValue('cubicBezier', [0, 0, 1]).ok).toBe(false);
      expect(validateValue('cubicBezier', [0, 0, 1, 1, 0]).ok).toBe(false);
    });
    it('rejects non-number entry', () => {
      expect(validateValue('cubicBezier', [0, 0, '1', 1]).ok).toBe(false);
    });
    it('rejects non-array', () => {
      expect(validateValue('cubicBezier', { 0: 0, 1: 0, 2: 1, 3: 1 }).ok).toBe(false);
    });
  });

  // ---------------------------------------------------- composites (objects)
  describe('composite types', () => {
    const types = ['typography', 'boxShadow', 'border', 'gradient', 'composition'] as const;
    for (const t of types) {
      it(`${t} accepts any object`, () => {
        expect(validateValue(t, {})).toEqual({ ok: true });
      });
      it(`${t} rejects null`, () => {
        expect(validateValue(t, null).ok).toBe(false);
      });
      it(`${t} rejects non-object`, () => {
        expect(validateValue(t, 'x').ok).toBe(false);
      });
    }
  });
});

describe('validateName', () => {
  it('accepts simple name', () => {
    expect(validateName('primary')).toEqual({ ok: true });
  });
  it('accepts dot-path name', () => {
    expect(validateName('color.primary')).toEqual({ ok: true });
  });
  it('accepts hyphens, underscores, digits', () => {
    expect(validateName('color_500')).toEqual({ ok: true });
    expect(validateName('spacing-md')).toEqual({ ok: true });
  });
  it('rejects empty string', () => {
    expect(validateName('').ok).toBe(false);
  });
  it('rejects whitespace-only', () => {
    expect(validateName('   ').ok).toBe(false);
  });
  it('rejects { in name', () => {
    expect(validateName('a{b').ok).toBe(false);
  });
  it('rejects } in name', () => {
    expect(validateName('a}b').ok).toBe(false);
  });
  it('rejects / in name', () => {
    expect(validateName('a/b').ok).toBe(false);
  });
  it('rejects backslash in name', () => {
    expect(validateName('a\\b').ok).toBe(false);
  });
});
