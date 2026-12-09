import { describe, it, expect } from 'vitest';
import { neutralDashToPenpotStyle } from '../../../src/convert/penpot/strokeDash';

describe('neutralDashToPenpotStyle (degrade to preset + report, never silent)', () => {
  it('empty / absent pattern → solid (exact)', () => {
    expect(neutralDashToPenpotStyle(undefined, 2)).toEqual({
      style: 'solid',
      exact: true,
    });
    expect(neutralDashToPenpotStyle([], 2)).toEqual({
      style: 'solid',
      exact: true,
    });
  });

  it('canonical dashed [width*2, width] → dashed (exact)', () => {
    expect(neutralDashToPenpotStyle([4, 2], 2)).toEqual({
      style: 'dashed',
      exact: true,
    });
  });

  it('canonical dotted [0, width*2] → dotted (exact)', () => {
    expect(neutralDashToPenpotStyle([0, 4], 2)).toEqual({
      style: 'dotted',
      exact: true,
    });
  });

  it('an arbitrary interval array degrades to the nearest preset with exact:false (reported)', () => {
    const r = neutralDashToPenpotStyle([13, 3, 7, 3], 2);
    expect(r.style).toBe('dashed');
    expect(r.exact).toBe(false); // caller warns on the loss
  });

  it('a near-zero on-dash of the WRONG gap still classifies dotted but reports the loss', () => {
    const r = neutralDashToPenpotStyle([0, 20], 2);
    expect(r.style).toBe('dotted');
    expect(r.exact).toBe(false);
  });
});
