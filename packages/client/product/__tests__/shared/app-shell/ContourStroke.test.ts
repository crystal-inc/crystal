import { describe, expect, it } from 'vitest';
import { windowStops } from '@/shared/app-shell/components/work-surface-frame/ContourStroke';

describe('windowStops', () => {
  it('keeps both gradient ends outside the window when the strip has no fade', () => {
    // A fade of 0 used to double the END stops, and WebKit padded past them
    // with the wrong one: the frame's edge vanished left of the strip.
    const stops = windowStops({ left: 297, right: 439 }, -1, 1202);

    expect(stops[0]).toEqual({ offset: 0, opacity: 0 });
    expect(stops.at(-1)).toEqual({ offset: 1, opacity: 0 });
    expect(stops.slice(1, -1).map(({ opacity }) => opacity)).toEqual([
      0, 1, 1, 0,
    ]);
    for (const stop of stops.slice(1, -1)) {
      expect(stop.offset).toBeGreaterThan(0);
      expect(stop.offset).toBeLessThan(1);
    }
  });

  it('ramps over each fade and never runs backwards', () => {
    const stops = windowStops(
      { left: 100, right: 200, fadeLeft: 20, fadeRight: 200 },
      0,
      1000,
    );
    const offsets = stops.map(({ offset }) => offset);

    expect(offsets).toEqual([...offsets].sort((a, b) => a - b));
    expect(offsets.slice(1, 3)).toEqual([0.1, 0.12]);
  });
});
