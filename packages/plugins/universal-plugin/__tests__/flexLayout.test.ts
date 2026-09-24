import { describe, expect, it } from 'vitest';
import {
  InvalidFlexLayoutError,
  flexChildLayout,
  flexLayout,
} from '../src/flexLayout';

describe('neutral flex-layout values', () => {
  it('builds the canonical Crystal-compatible container default', () => {
    expect(flexLayout()).toEqual({
      direction: 'vertical',
      sizing: { horizontal: 'hug', vertical: 'hug' },
      alignment: { horizontal: 'start', vertical: 'start' },
      distribution: { mode: 'packed', gap: 0 },
      wrap: false,
      counterAxis: { mode: 'auto' },
      stacking: 'last-on-top',
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
      strokesIncludedInLayout: true,
    });
  });

  it('rejects invalid container geometry and baseline outside a horizontal row', () => {
    expect(() =>
      flexLayout({ distribution: { mode: 'packed', gap: Number.NaN } }),
    ).toThrow(InvalidFlexLayoutError);
    expect(() =>
      flexLayout({ padding: { top: 0, right: 0, bottom: 0, left: -1 } }),
    ).toThrow(InvalidFlexLayoutError);
    expect(() =>
      flexLayout({
        direction: 'vertical',
        alignment: { horizontal: 'start', vertical: 'baseline' },
      }),
    ).toThrow(InvalidFlexLayoutError);
  });

  it('builds a canonical child value and validates grow/min-max relationships', () => {
    expect(flexChildLayout()).toEqual({
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
      participation: 'flow',
      bounds: { horizontal: {}, vertical: {} },
    });
    expect(
      flexChildLayout({
        sizing: { horizontal: 'fill', vertical: 'fixed' },
        bounds: { horizontal: { min: 10, max: 20 }, vertical: {} },
      }),
    ).toMatchObject({
      sizing: { horizontal: 'fill' },
      bounds: { horizontal: { min: 10, max: 20 } },
    });
    expect(() =>
      flexChildLayout({
        bounds: { horizontal: {}, vertical: { min: 20, max: 10 } },
      }),
    ).toThrow(InvalidFlexLayoutError);
  });
});
