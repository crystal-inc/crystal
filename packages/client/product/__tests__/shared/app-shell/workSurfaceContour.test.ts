import { describe, expect, it } from 'vitest';
import { createWorkSurfaceContourPath } from '@/shared/app-shell/components/work-surface-frame/contour';

describe('createWorkSurfaceContourPath', () => {
  it('builds one outline around the surface and raised page tab', () => {
    expect(
      createWorkSurfaceContourPath({
        frameWidth: 900,
        frameHeight: 600,
        leftInset: 6,
        topInset: 0,
        rightInset: 6,
        bottomInset: 6,
        cornerRadius: 10,
        extension: {
          frameWidth: 900,
          frameHeight: 600,
          left: 220,
          width: 120,
          height: 36,
          shoulderRadius: 10,
          topRadius: 10,
        },
      }),
    ).toBe(
      'M 16 0 H 210 A 10 10 0 0 0 220 -10 V -26 A 10 10 0 0 1 230 -36 H 330 A 10 10 0 0 1 340 -26 V -10 A 10 10 0 0 0 350 0 H 884 A 10 10 0 0 1 894 10 V 584 A 10 10 0 0 1 884 594 H 16 A 10 10 0 0 1 6 584 V 10 A 10 10 0 0 1 16 0 Z',
    );
  });
});
