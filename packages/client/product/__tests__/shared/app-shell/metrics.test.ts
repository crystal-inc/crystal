import { describe, expect, it } from 'vitest';
import {
  APP_SHELL_BAR_HEIGHT,
  CANVAS_SIDEBAR_DEFAULT_WIDTH,
  CONTROL_HEIGHT,
  HISTORY_PANEL_DEFAULT_WIDTH,
  NAVIGATION_PANEL_DEFAULT_WIDTH,
  PROPERTIES_PANEL_DEFAULT_WIDTH,
  RIGHT_CONTROLS_TOP,
  RIGHT_PANEL_MODULE_RADIUS,
  RIGHT_PANEL_OFFSET,
  RIGHT_PANEL_TOP,
  RIGHT_TRACK_CONTROLS_TOP,
  RIGHT_TRACK_PANEL_OFFSET,
  rightOverlayReachIntoWorkSurface,
  WORK_SURFACE_CORNER_RADIUS,
  WORK_SURFACE_GUTTER,
} from '@/shared/app-shell';

describe('AppShell metrics', () => {
  it('owns the product-global shell geometry', () => {
    expect(APP_SHELL_BAR_HEIGHT).toBe(42);
    expect(WORK_SURFACE_GUTTER).toBe(6);
    expect(WORK_SURFACE_CORNER_RADIUS).toBe(10);
    expect(NAVIGATION_PANEL_DEFAULT_WIDTH).toBe(208);
    expect(CANVAS_SIDEBAR_DEFAULT_WIDTH).toBe(240);
    expect(HISTORY_PANEL_DEFAULT_WIDTH).toBe(240);
    expect(PROPERTIES_PANEL_DEFAULT_WIDTH).toBe(264);
    expect(RIGHT_PANEL_OFFSET).toBe(12);
    expect(RIGHT_TRACK_PANEL_OFFSET + WORK_SURFACE_GUTTER).toBe(
      RIGHT_PANEL_OFFSET,
    );
    expect(RIGHT_TRACK_PANEL_OFFSET).toBeGreaterThanOrEqual(0);
    expect(RIGHT_PANEL_MODULE_RADIUS).toBe(10);
  });

  it('measures a right overlay panel from the work surface it covers', () => {
    // The panel is placed against the SHELL and the surface holds a gutter at
    // the same edge, so the surface has that much of the trip already made.
    expect(
      rightOverlayReachIntoWorkSurface(PROPERTIES_PANEL_DEFAULT_WIDTH),
    ).toBe(
      PROPERTIES_PANEL_DEFAULT_WIDTH + RIGHT_PANEL_OFFSET - WORK_SURFACE_GUTTER,
    );
    // A panel with no width of its own still stands off the shell's edge, and
    // what shows past the surface's gutter is the track offset itself.
    expect(rightOverlayReachIntoWorkSurface(0)).toBe(RIGHT_TRACK_PANEL_OFFSET);
    // The floor: a reach can be nothing, never a negative inset that would push
    // the surface's chrome back OUT past its own edge.
    expect(rightOverlayReachIntoWorkSurface(-100)).toBe(0);
  });

  it('derives right-side vertical positions from the shared bar height', () => {
    expect(RIGHT_CONTROLS_TOP).toBe(
      APP_SHELL_BAR_HEIGHT + (APP_SHELL_BAR_HEIGHT - CONTROL_HEIGHT) / 2,
    );
    expect(RIGHT_TRACK_CONTROLS_TOP).toBe(
      (APP_SHELL_BAR_HEIGHT - CONTROL_HEIGHT) / 2,
    );
    expect(RIGHT_PANEL_TOP).toBe(APP_SHELL_BAR_HEIGHT * 2);
  });
});
