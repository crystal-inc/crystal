import { describe, expect, it } from 'vitest';
import { createDefaultStroke } from '../src/styles/defaults';
import { equalStroke } from '../src/equality';
import type { Stroke } from '../src/types';

const solid = (): Stroke => createDefaultStroke();

describe('stroke dash data model', () => {

  describe('equalStroke treats absent and empty patterns as solid', () => {

    it('treats omitted dash settings as their defaults', () => {
      const stroke = solid();
      expect(equalStroke(stroke, { ...stroke, dashPattern: [] })).toBe(true);
      expect(
        equalStroke(stroke, { ...stroke, dashCap: 'butt', dashOffset: 0 }),
      ).toBe(true);
    });

    it('same pattern is equal', () => {
      const a: Stroke = { ...solid(), dashPattern: [8, 4] };
      const b: Stroke = { ...solid(), dashPattern: [8, 4] };
      expect(equalStroke(a, b)).toBe(true);
    });

    it('a differing interval breaks equality', () => {
      const a: Stroke = { ...solid(), dashPattern: [8, 4] };
      const b: Stroke = { ...solid(), dashPattern: [8, 5] };
      expect(equalStroke(a, b)).toBe(false);
    });

    it('a differing length breaks equality', () => {
      const a: Stroke = { ...solid(), dashPattern: [8, 4] };
      const b: Stroke = { ...solid(), dashPattern: [8, 4, 2, 2] };
      expect(equalStroke(a, b)).toBe(false);
    });

    it('a differing cap breaks equality', () => {
      const a: Stroke = { ...solid(), dashPattern: [8, 4], dashCap: 'butt' };
      const b: Stroke = { ...solid(), dashPattern: [8, 4], dashCap: 'round' };
      expect(equalStroke(a, b)).toBe(false);
    });

    it('a differing phase breaks equality', () => {
      const a: Stroke = { ...solid(), dashPattern: [8, 4], dashOffset: 0 };
      const b: Stroke = { ...solid(), dashPattern: [8, 4], dashOffset: 3 };
      expect(equalStroke(a, b)).toBe(false);
    });
  });
});
