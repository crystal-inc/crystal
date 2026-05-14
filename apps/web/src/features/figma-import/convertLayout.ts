import type { FigmaNodeChange as NodeChange } from './parseFigFile';
import type { LayoutConfig, LayoutChildConfig, ContainerSizingMode } from '@repo/engine/layout';

function mapStackSizing(value: unknown): ContainerSizingMode {
  // Figma uses 'FIXED' for fixed and 'AUTO' for hug on primary/counter sizing.
  return value === 'FIXED' ? 'fixed' : 'hug';
}

/**
 * Convert Figma .fig stackMode/stackSpacing/etc. into our LayoutConfig.
 * Returns null when the frame has no auto-layout (stackMode is NONE or absent).
 */
export function convertLayout(nc: NodeChange): LayoutConfig | null {
  const mode = nc.stackMode;
  if (!mode || mode === 'NONE') return null;

  const layoutMode = mode === 'HORIZONTAL' ? 'horizontal' : 'vertical';

  // Primary axis alignment
  const primary = nc.stackPrimaryAlignItems ?? nc.stackJustify;
  let primaryAxisAlign: LayoutConfig['primaryAxisAlign'] = 'min';
  if (primary === 'CENTER') primaryAxisAlign = 'center';
  else if (primary === 'MAX') primaryAxisAlign = 'max';
  else if (primary === 'SPACE_EVENLY') primaryAxisAlign = 'space-between'; // engine has no space-around/space-evenly

  // Cross axis alignment
  const cross = nc.stackCounterAlignItems ?? nc.stackAlign;
  let crossAxisAlign: LayoutConfig['crossAxisAlign'] = 'min';
  if (cross === 'CENTER') crossAxisAlign = 'center';
  else if (cross === 'MAX') crossAxisAlign = 'max';

  // Padding — Figma evolved its fields over time, resolve with fallbacks
  const uniformPad = nc.stackPadding ?? 0;
  const hPad = nc.stackHorizontalPadding ?? uniformPad;
  const vPad = nc.stackVerticalPadding ?? uniformPad;

  // Container sizing: Figma stores primary + counter axis sizing. Map them
  // back to width/height based on layout direction.
  const primarySizing = mapStackSizing(nc.stackPrimarySizing);
  const counterSizing = mapStackSizing(nc.stackCounterSizing);
  const widthSizing = layoutMode === 'horizontal' ? primarySizing : counterSizing;
  const heightSizing = layoutMode === 'horizontal' ? counterSizing : primarySizing;

  return {
    mode: layoutMode,
    primaryAxisAlign,
    crossAxisAlign,
    paddingTop: vPad,
    paddingRight: nc.stackPaddingRight ?? hPad,
    paddingBottom: nc.stackPaddingBottom ?? vPad,
    paddingLeft: hPad,
    gap: nc.stackSpacing ?? 0,
    itemReverseZIndex: nc.stackReverseZIndex ?? false,
    widthSizing,
    heightSizing,
  };
}

/**
 * Convert Figma per-child layout properties into our LayoutChildConfig.
 * Returns null when the child has no layout-specific properties
 * (i.e., all defaults — fixed sizing, auto positioning).
 */
export function convertLayoutChild(nc: NodeChange): LayoutChildConfig | null {
  const isAbsolute = nc.stackPositioning === 'ABSOLUTE';
  // engine sizing is fill|fixed|hug, no numeric flex-grow
  const sizingAlongPrimary = (nc.stackChildPrimaryGrow && nc.stackChildPrimaryGrow > 0) ? 'fill' as const : 'fixed' as const;
  const sizingAlongCross = nc.stackChildAlignSelf === 'STRETCH' ? 'fill' as const : 'fixed' as const;

  // Only create the component if something differs from defaults
  if (!isAbsolute && sizingAlongPrimary === 'fixed' && sizingAlongCross === 'fixed') {
    return null;
  }

  return { sizingAlongPrimary, sizingAlongCross, isAbsolute };
}
