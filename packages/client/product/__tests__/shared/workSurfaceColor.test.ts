import { describe, expect, it } from 'vitest';
import {
  DARK_WORK_SURFACE_COLOR,
  DEFAULT_WORK_SURFACE_COLOR,
  resolveWorkSurfaceColor,
} from '@/shared/work-surface';

describe('work surface color', () => {
  it.each([DEFAULT_WORK_SURFACE_COLOR, '#FAFAFA', '#f8f8f8'])(
    'follows the app theme for the saved reader default %s',
    (color) => {
      expect(resolveWorkSurfaceColor(color, 'light')).toBe('#f8f8f8');
      expect(resolveWorkSurfaceColor(color, 'dark')).toBe(
        DARK_WORK_SURFACE_COLOR,
      );
    },
  );

  it('treats a pre-existing reader colour as a light theme preference', () => {
    expect(resolveWorkSurfaceColor('#123456', 'light')).toBe('#123456');
    expect(resolveWorkSurfaceColor('#123456', 'dark')).toBe(
      DARK_WORK_SURFACE_COLOR,
    );
  });
});
