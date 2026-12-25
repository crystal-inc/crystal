import { describe, expect, it } from 'vitest';
import {
  mainPaneInsets,
  workSurfacePanes,
} from '@/features/editor/core/editor-space/workSurfacePanes';

const HEADER_ONLY = { top: 44, right: 0, bottom: 0, left: 0 };

describe('workSurfacePanes', () => {
  it('gives Main what the header row leaves of the work area', () => {
    expect(workSurfacePanes(1018, 700, HEADER_ONLY)).toEqual({
      main: { left: 0, top: 44, width: 1018, height: 656 },
    });
  });

  it('takes each edge its own inset', () => {
    expect(
      workSurfacePanes(1018, 700, { top: 1, right: 2, bottom: 3, left: 4 }),
    ).toEqual({ main: { left: 4, top: 1, width: 1012, height: 696 } });
  });

  it('never produces negative sizes in a degenerate work area', () => {
    const { main } = workSurfacePanes(10, 5, {
      top: 6,
      right: 6,
      bottom: 6,
      left: 6,
    });
    expect(main.width).toBe(0);
    expect(main.height).toBe(0);
  });
});

describe('mainPaneInsets', () => {
  it("keeps canvas chrome in Main's box", () => {
    expect(
      mainPaneInsets(1018, 700, workSurfacePanes(1018, 700, HEADER_ONLY)),
    ).toEqual(HEADER_ONLY);
  });
});
