import { describe, it, expect } from 'vitest';
import { parseFontFamily } from '../../src/svg-import/parseFontFamily';

describe('parseFontFamily', () => {
  it('returns the fallback for absent and blank family lists', () => {
    const inputs = [undefined, '', '  ', ',,'];
    expect(inputs.map((input) => parseFontFamily(input, 'Inter'))).toEqual([
      'Inter',
      'Inter',
      'Inter',
      'Inter',
    ]);
  });

  it('takes the first named family and preserves spaces inside a name', () => {
    const inputs = [
      'Inter',
      '"Bebas Neue"',
      "'Bebas Neue'",
      'Inter, Arial, Helvetica',
      '"Custom Font", Arial, sans-serif',
      '  "Bebas Neue"  ,   sans-serif  ',
      'Bebas Neue',
    ];
    expect(inputs.map((input) => parseFontFamily(input, 'Fallback'))).toEqual([
      'Inter',
      'Bebas Neue',
      'Bebas Neue',
      'Inter',
      'Custom Font',
      'Bebas Neue',
      'Bebas Neue',
    ]);
  });

  it('keeps a generic-only family and otherwise bypasses conventional and modern generic names', () => {
    expect(parseFontFamily('serif', 'Inter')).toBe('serif');
    expect(parseFontFamily('sans-serif, monospace', 'Inter')).toBe(
      'sans-serif',
    );
    const inputs = [
      'sans-serif, "Bebas Neue"',
      'SANS-SERIF, "Bebas Neue"',
      'system-ui, "Inter"',
      'ui-monospace, "Fira Code"',
    ];
    expect(inputs.map((input) => parseFontFamily(input, 'Fallback'))).toEqual([
      'Bebas Neue',
      'Bebas Neue',
      'Inter',
      'Fira Code',
    ]);
  });
});
