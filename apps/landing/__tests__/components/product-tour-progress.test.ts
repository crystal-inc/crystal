import { describe, expect, it } from 'vitest';
import {
  getProductTourState,
  getProductTourStepProgress,
  PRODUCT_TOUR_END,
} from '../../src/components/product-tour-progress';

describe('product tour scroll progression', () => {
  it('opens the complete first point as soon as the hero is left', () => {
    expect(getProductTourState(0)).toEqual({
      expansion: 0,
      step: 0,
      active: false,
    });
    const entering = getProductTourState(0.3);
    expect(entering.expansion).toBe(1);
    expect(entering.active).toBe(true);
  });

  it('visits three points in order and returns to earlier points when scrolling back', () => {
    for (const step of [0, 1, 2] as const) {
      expect(getProductTourState(getProductTourStepProgress(step))).toEqual({
        expansion: 1,
        step,
        active: true,
      });
    }
    expect(getProductTourState(getProductTourStepProgress(1)).step).toBe(1);
    expect(getProductTourState(getProductTourStepProgress(0)).step).toBe(0);
  });

  it('releases the presentation after the third point without collapsing its outgoing panel', () => {
    expect(getProductTourState(PRODUCT_TOUR_END - 0.01)).toEqual({
      expansion: 1,
      step: 2,
      active: true,
    });
    expect(getProductTourState(PRODUCT_TOUR_END + 0.01)).toEqual({
      expansion: 1,
      step: 2,
      active: false,
    });
  });

  it('keeps the hero state before the section begins', () => {
    expect(getProductTourState(-1)).toEqual(getProductTourState(0));
  });
});
