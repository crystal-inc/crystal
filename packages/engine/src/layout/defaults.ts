import type { LayoutConfig } from './types';

/**
 * Single source of truth for the default LayoutConfig used when:
 * - the user toggles auto-layout on a frame for the first time
 * - the Figma importer encounters a frame with auto-layout but missing fields
 * - any operation needs to spread "factory defaults" before customizing
 */
export const DEFAULT_LAYOUT_CONFIG: LayoutConfig = {
  mode: 'vertical',
  primaryAxisAlign: 'min',
  crossAxisAlign: 'min',
  paddingTop: 0,
  paddingRight: 0,
  paddingBottom: 0,
  paddingLeft: 0,
  gap: 0,
  itemReverseZIndex: false,
  widthSizing: 'hug',
  heightSizing: 'hug',
};
