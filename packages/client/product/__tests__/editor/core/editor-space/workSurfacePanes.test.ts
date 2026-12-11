import { describe, expect, it } from 'vitest';
import {
  mainPaneInsets,
  workSurfacePanes,
} from '@/features/editor/core/editor-space/workSurfacePanes';

describe('workSurfacePanes', () => {
  it('nests Main in the work area, inset from every edge', () => {
    expect(workSurfacePanes(1018, 700, 6)).toEqual({
      main: { left: 6, top: 6, width: 1006, height: 688 },
    });
  });

  it('never produces negative sizes in a degenerate work area', () => {
    const { main } = workSurfacePanes(10, 5, 6);
    expect(main.width).toBe(0);
    expect(main.height).toBe(0);
  });
});

describe('mainPaneInsets', () => {
  it("keeps canvas chrome at Main's own margins", () => {
    expect(mainPaneInsets(1018, 700, workSurfacePanes(1018, 700, 6))).toEqual({
      top: 6,
      left: 6,
      right: 6,
      bottom: 6,
    });
  });
});
