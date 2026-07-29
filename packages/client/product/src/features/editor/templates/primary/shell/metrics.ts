/**
 * The editor established this geometry; AppShell now owns the shared source of
 * truth. Keep this compatibility module so editor-local imports do not encode a
 * second copy of the values.
 */
export {
  TITLEBAR_HEIGHT,
  TRAFFIC_LIGHT_RESERVE,
  TITLEBAR_CONTROLS_WIDTH,
  SIDEBAR_WIDTH,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_MAX_WIDTH,
  INSPECTOR_WIDTH,
  SIDEBAR_OFFSET,
  INSPECTOR_OFFSET,
  INSPECTOR_MODULE_RADIUS,
  CANVAS_CORNER_RADIUS,
  CANVAS_GUTTER,
  CONTROL_HEIGHT,
  INSPECTOR_CONTROLS_TOP,
  INSPECTOR_TOP_OFFSET,
} from '@/shared/app-shell/metrics';
