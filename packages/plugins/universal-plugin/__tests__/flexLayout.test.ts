import { describe, expect, it } from 'vitest';
import {
  InvalidFlexLayoutError,
  flexChildLayout,
  flexLayout,
} from '../src/flexLayout';

describe('neutral flex-layout values', () => {
  it('builds the canonical Crystal-compatible container default', () => {
    expect(flexLayout()).toEqual({
      mode: 'vertical',
      primaryAxisAlign: 'min',
      crossAxisAlign: 'min',
      paddingTop: 0,
      paddingRight: 0,
      paddingBottom: 0,
      paddingLeft: 0,
      gap: 0,
      itemReverseZIndex: false,
      widthSizing: 'hug',
      heightSizing: 'hug',
    });
  });

  it('rejects invalid container geometry and baseline outside a horizontal row', () => {
    expect(() => flexLayout({ gap: Number.NaN })).toThrow(InvalidFlexLayoutError);
    expect(() => flexLayout({ paddingLeft: -1 })).toThrow(InvalidFlexLayoutError);
    expect(() => flexLayout({ mode: 'vertical', crossAxisAlign: 'baseline' })).toThrow(InvalidFlexLayoutError);
  });

  it('builds a canonical child value and validates grow/min-max relationships', () => {
    expect(flexChildLayout()).toEqual({
      sizingAlongPrimary: 'fixed',
      sizingAlongCross: 'fixed',
      isAbsolute: false,
    });
    expect(flexChildLayout({ sizingAlongPrimary: 'fill', primaryGrow: 2, minWidth: 10, maxWidth: 20 }))
      .toMatchObject({ sizingAlongPrimary: 'fill', primaryGrow: 2, minWidth: 10, maxWidth: 20 });
    expect(() => flexChildLayout({ primaryGrow: 1 })).toThrow(InvalidFlexLayoutError);
    expect(() => flexChildLayout({ minHeight: 20, maxHeight: 10 })).toThrow(InvalidFlexLayoutError);
  });
});
