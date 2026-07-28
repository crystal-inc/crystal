import { describe, expect, it } from 'vitest';
import * as editorMetrics from '@/features/editor/templates/primary/shell/metrics';
import * as appShellMetrics from '@/shared/app-shell/metrics';

describe('AppShell metrics', () => {
  it('preserves the established editor shell geometry as its base metrics', () => {
    expect({
      TITLEBAR_HEIGHT: appShellMetrics.TITLEBAR_HEIGHT,
      TRAFFIC_LIGHT_RESERVE: appShellMetrics.TRAFFIC_LIGHT_RESERVE,
      TITLEBAR_CONTROLS_WIDTH: appShellMetrics.TITLEBAR_CONTROLS_WIDTH,
      SIDEBAR_WIDTH: appShellMetrics.SIDEBAR_WIDTH,
      INSPECTOR_WIDTH: appShellMetrics.INSPECTOR_WIDTH,
      SIDEBAR_OFFSET: appShellMetrics.SIDEBAR_OFFSET,
      INSPECTOR_OFFSET: appShellMetrics.INSPECTOR_OFFSET,
      INSPECTOR_MODULE_RADIUS: appShellMetrics.INSPECTOR_MODULE_RADIUS,
      CANVAS_CORNER_RADIUS: appShellMetrics.CANVAS_CORNER_RADIUS,
      CANVAS_GUTTER: appShellMetrics.CANVAS_GUTTER,
      CONTROL_HEIGHT: appShellMetrics.CONTROL_HEIGHT,
      INSPECTOR_CONTROLS_TOP: appShellMetrics.INSPECTOR_CONTROLS_TOP,
      INSPECTOR_TOP_OFFSET: appShellMetrics.INSPECTOR_TOP_OFFSET,
    }).toEqual({
      TITLEBAR_HEIGHT: editorMetrics.TITLEBAR_HEIGHT,
      TRAFFIC_LIGHT_RESERVE: editorMetrics.TRAFFIC_LIGHT_RESERVE,
      TITLEBAR_CONTROLS_WIDTH: editorMetrics.TITLEBAR_CONTROLS_WIDTH,
      SIDEBAR_WIDTH: editorMetrics.SIDEBAR_WIDTH,
      INSPECTOR_WIDTH: editorMetrics.INSPECTOR_WIDTH,
      SIDEBAR_OFFSET: editorMetrics.SIDEBAR_OFFSET,
      INSPECTOR_OFFSET: editorMetrics.INSPECTOR_OFFSET,
      INSPECTOR_MODULE_RADIUS: editorMetrics.INSPECTOR_MODULE_RADIUS,
      CANVAS_CORNER_RADIUS: editorMetrics.CANVAS_CORNER_RADIUS,
      CANVAS_GUTTER: editorMetrics.CANVAS_GUTTER,
      CONTROL_HEIGHT: editorMetrics.CONTROL_HEIGHT,
      INSPECTOR_CONTROLS_TOP: editorMetrics.INSPECTOR_CONTROLS_TOP,
      INSPECTOR_TOP_OFFSET: editorMetrics.INSPECTOR_TOP_OFFSET,
    });
  });
});
