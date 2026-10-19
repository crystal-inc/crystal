import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FLEX_LAYOUT,
  canonicalizeFlexState,
  resolveFlexLayout,
  type AuthoredFlexState,
} from '../../src/layout';

function state(): AuthoredFlexState {
  return {
    provenance: { surface: 'test', revision: '1' },
    container: {
      ...DEFAULT_FLEX_LAYOUT,
      geometry: { x: 0, y: 0, width: 160, height: 100 },
      sizing: { horizontal: 'fixed', vertical: 'hug' },
      wrap: true,
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
      distribution: { mode: 'packed', gap: 10 },
      counterAxis: { mode: 'auto', gap: 10 },
    },
    items: [0, 1, 2].map((index) => ({
      id: `card-${index}`,
      participation: 'flow',
      sizing: { horizontal: 'fill', vertical: 'fixed' },
      geometry: { x: 0, y: 0, width: 30, height: 30 },
      wrapBasis: 60,
    })),
  };
}

describe('wrapped Fill retains its source line basis', () => {
  it('uses source basis rather than the previously allocated width and converges on the next pass', () => {
    const authored = state();
    const first = resolveFlexLayout(canonicalizeFlexState(authored).state);
    expect(first.items.get('card-0')).toMatchObject({ width: 75, y: 0 });
    expect(first.items.get('card-2')).toMatchObject({ width: 160, y: 40 });
    const again = resolveFlexLayout(
      canonicalizeFlexState({
        ...authored,
        container: { ...authored.container, geometry: first.container },
        items: authored.items.map((item) => ({
          ...item,
          geometry: first.items.get(item.id)!,
        })),
      }).state,
    );
    expect(again.items).toEqual(first.items);
    expect(again.container).toEqual(first.container);
  });
});
