import type { LayoutChildConfig, LayoutConfig } from './types';

/**
 * Single source of truth for the default LayoutConfig used when:
 * - the user toggles auto-layout on a frame for the first time
 * - the .fig importer encounters a frame with auto-layout but missing fields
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

/** Canonical state materialized when a laid-out node receives its first
 * per-child layout property. */
export const DEFAULT_LAYOUT_CHILD_CONFIG: LayoutChildConfig = {
  sizingAlongPrimary: 'fixed',
  sizingAlongCross: 'fixed',
  isAbsolute: false,
};
