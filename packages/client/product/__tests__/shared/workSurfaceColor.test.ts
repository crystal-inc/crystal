import { describe, expect, it } from 'vitest';
import {
  DARK_WORK_SURFACE_COLOR,
  DEFAULT_WORK_SURFACE_COLOR,
  resolveWorkSurfaceColor,
} from '@/shared/work-surface';

describe('work surface color', () => {
  it('follows the app theme when the canvas uses the default color', () => {
    expect(resolveWorkSurfaceColor(DEFAULT_WORK_SURFACE_COLOR, 'light')).toBe(
      DEFAULT_WORK_SURFACE_COLOR,
    );
    expect(resolveWorkSurfaceColor(DEFAULT_WORK_SURFACE_COLOR, 'dark')).toBe(
      DARK_WORK_SURFACE_COLOR,
    );
  });

  it('preserves a user-selected canvas color in either theme', () => {
    expect(resolveWorkSurfaceColor('#123456', 'light')).toBe('#123456');
    expect(resolveWorkSurfaceColor('#123456', 'dark')).toBe('#123456');
  });
});
