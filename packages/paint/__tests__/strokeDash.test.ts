import { describe, expect, it } from 'vitest';
import { createDefaultStroke } from '../src/styles/defaults';
import { equalStroke } from '../src/equality';
import type { Stroke } from '../src/types';

const solid = (): Stroke => createDefaultStroke();

describe('stroke dash data model', () => {
  it('createDefaultStroke() is solid — no dash fields', () => {
    const s = createDefaultStroke();
    expect(s.dashPattern).toBeUndefined();
    expect(s.dashCap).toBeUndefined();
    expect(s.dashOffset).toBeUndefined();
  });

  it('carries an arbitrary dash pattern + cap + phase', () => {
    const s: Stroke = { ...solid(), dashPattern: [8, 4], dashCap: 'round', dashOffset: 2 };
    expect(s.dashPattern).toEqual([8, 4]);
    expect(s.dashCap).toBe('round');
    expect(s.dashOffset).toBe(2);
  });

  describe('equalStroke treats absent and empty patterns as solid', () => {
    it('absent === empty', () => {
      expect(equalStroke(solid(), { ...solid(), dashPattern: [] })).toBe(true);
    });

    it('absent cap/offset === explicit butt/0', () => {
      expect(equalStroke(solid(), { ...solid(), dashCap: 'butt', dashOffset: 0 })).toBe(true);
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
