import { describe, expect, it } from 'vitest';
import {
  DragTracker,
  exceedsDragThreshold,
} from '../../../src/interactions/helpers/DragTracker';

describe('exceedsDragThreshold', () => {
  it('measures the screen distance, so the answer does not depend on zoom', () => {
    // 50 world units is 5 screen px at 10% zoom, 1 px is 5 at 500%.
    expect(exceedsDragThreshold(49, 0, 0.1)).toBe(false);
    expect(exceedsDragThreshold(50, 0, 0.1)).toBe(true);
    expect(exceedsDragThreshold(4, 0, 1)).toBe(false);
    expect(exceedsDragThreshold(3, 4, 1)).toBe(true);
    expect(exceedsDragThreshold(1, 0, 5)).toBe(true);
  });

  it('keeps the one-world-unit floor however far in the camera is', () => {
    expect(exceedsDragThreshold(0.9, 0, 20)).toBe(false);
    expect(exceedsDragThreshold(1, 0, 20)).toBe(true);
    // Per axis, as before: a diagonal under one unit on both axes is no drag.
    expect(exceedsDragThreshold(0.8, 0.8, 20)).toBe(false);
  });
});

describe('DragTracker', () => {
  it('stays past the threshold once crossed, even when the pointer returns', () => {
    const tracker = new DragTracker();
    tracker.begin({ x: 0, y: 0 });
    expect(tracker.update({ x: 2, y: 0 }, 1)?.pastThreshold).toBe(false);
    expect(tracker.update({ x: 6, y: 0 }, 1)?.pastThreshold).toBe(true);
    expect(tracker.update({ x: 0, y: 0 }, 1)?.pastThreshold).toBe(true);
  });
});
