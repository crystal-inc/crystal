import { describe, it, expect } from 'vitest';
import {
  computeContainerLabelLayout,
  truncateToWidth,
} from '../../../src/rendering/helpers/containerLabelLayout';

const VIEWPORT_ID = { x: 0, y: 0, scale: 1 } as const;

describe('computeContainerLabelLayout', () => {
  it('places anchor at the unrotated top-left lifted by GAP (identity viewport)', () => {
    const layout = computeContainerLabelLayout(100, 200, 50, 30, 0, VIEWPORT_ID, 6);
    expect(layout.x).toBe(100);
    expect(layout.y).toBe(200 - 6);
    expect(layout.maxWidth).toBe(50);
  });

  it('applies viewport scale + translation', () => {
    const layout = computeContainerLabelLayout(
      100, 200, 50, 30, 0,
      { x: 10, y: 20, scale: 2 },
      6,
    );
    expect(layout.x).toBe(100 * 2 + 10);
    expect(layout.y).toBe(200 * 2 + 20 - 6);
    expect(layout.maxWidth).toBe(50 * 2);
  });

  it('uses the rotated top-left corner for rotated frames', () => {
    // 90deg rotation: centre (125, 215). TL local offset (-25, -15) rotates
    // to (15, -25). World rotated TL = (140, 190).
    const layout = computeContainerLabelLayout(100, 200, 50, 30, 90, VIEWPORT_ID, 0);
    expect(layout.x).toBeCloseTo(140);
    expect(layout.y).toBeCloseTo(190);
  });
});

describe('truncateToWidth', () => {
  const measure = (s: string) => s.length;

  it('returns text unchanged when it fits comfortably', () => {
    expect(truncateToWidth('hello', 10, measure)).toBe('hello');
  });

  it('truncates with ellipsis when over maxWidth', () => {
    expect(truncateToWidth('hello', 4, measure)).toBe('hel…');
  });

  it('returns the ellipsis alone when not even one character fits with ellipsis', () => {
    expect(truncateToWidth('hello', 1, measure)).toBe('…');
  });

  it('respects custom ellipsis string length', () => {
    // Strict-`<` early-return: `'hello'` (length 5) at budget 5 goes into the
    // truncate path → first 2 chars + '...' = 'he...'.
    expect(truncateToWidth('hello', 5, measure, '...')).toBe('he...');
  });
});
