export {
  MENU_SURFACE_RADIUS as TOOLBAR_SURFACE_RADIUS,
  MENU_SURFACE_PADDING_CLASS_NAME as TOOLBAR_SURFACE_PADDING_CLASS_NAME,
} from '@repo/ui-kit/overlays/menuSurfaceMetrics';

export const TOOLBAR_EDGE_GAP = 12;
export const TOOLBAR_MENU_GAP = 8;
export const TOOLBAR_SURFACE_VERTICAL_INSET = 4;

const TOOLBAR_COMPACT_CONTROL_CLASS_NAME =
  'h-5 w-8 [&_svg]:!h-3.5 [&_svg]:!w-3.5';
const TOOLBAR_UNIFIED_CONTROL_CLASS_NAME =
  'h-10 w-10 [&_svg]:!h-[18px] [&_svg]:!w-[18px]';
const TOOLBAR_LEGACY_CONTROL_CLASS_NAME = 'h-8 w-8';

export function toolbarControlGeometryClassName(
  compact: boolean,
  unifiedHorizontal: boolean,
): string {
  if (compact) return TOOLBAR_COMPACT_CONTROL_CLASS_NAME;
  return unifiedHorizontal
    ? TOOLBAR_UNIFIED_CONTROL_CLASS_NAME
    : TOOLBAR_LEGACY_CONTROL_CLASS_NAME;
}
