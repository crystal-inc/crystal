import type { FigmaNodeChange as NodeChange } from './parseFigFile';
import type { LayoutConfig, LayoutChildConfig, ContainerSizingMode } from '@repo/engine/layout';
import { readFigmaFlexCrossAlign, readFigmaFlexMode, readFigmaFlexPositioning, readFigmaFlexPrimaryAlign, readFigmaFlexSizing } from '@crystal/universal-plugin/vocabulary/figma';

function mapStackSizing(value: unknown): ContainerSizingMode {
  return typeof value === 'string' && readFigmaFlexSizing(value) === 'fixed' ? 'fixed' : 'hug';
}

/**
 * Convert Figma .fig stackMode/stackSpacing/etc. into our LayoutConfig.
 * Returns null when the frame has no auto-layout (stackMode is NONE or absent).
 */
export function convertLayout(nc: NodeChange): LayoutConfig | null {
  const mode = nc.stackMode;
  const readMode = mode === undefined ? undefined : readFigmaFlexMode(mode);
  if (!mode || readMode === 'none') return null;

  const layoutMode = readMode === 'horizontal' ? 'horizontal' : 'vertical';

  // Primary axis alignment. Figma's internal `StackJustify` enum carries the
  // packed modes plus a single distribution mode — spelled `SPACE_EVENLY` in
  // older `.fig` schemas and `SPACE_BETWEEN` in newer ones (the plugin API only
  // exposes `SPACE_BETWEEN`). BOTH are visually CSS `space-between`; Figma has
  // no true space-around/space-evenly, so both map to our `'space-between'`
  // (mapping SPACE_EVENLY to our new `'space-evenly'` would wrongly add end
  // pads Figma never had). The engine's extra distribution modes are
  // author-only (Penpot/CSS superset), never sourced from a Figma import.
  const primary = nc.stackPrimaryAlignItems ?? nc.stackJustify;
  const primaryAxisAlign: LayoutConfig['primaryAxisAlign'] = typeof primary === 'string' ? (readFigmaFlexPrimaryAlign(primary) ?? 'min') : 'min';

  // Cross axis alignment. `BASELINE` is a Figma horizontal-only counter-align
  // that lines children up on their first text baseline — carried straight into
  // our `'baseline'` (the engine gates it to horizontal too, so a stray BASELINE
  // on a vertical frame degrades to top/min there, matching Figma's own gating).
  const cross = nc.stackCounterAlignItems ?? nc.stackAlign;
  const crossAxisAlign: LayoutConfig['crossAxisAlign'] = typeof cross === 'string' ? (readFigmaFlexCrossAlign(cross) ?? 'min') : 'min';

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
  const isAbsolute = readFigmaFlexPositioning(nc.stackPositioning ?? '') === 'absolute';
  // Figma's `stackChildPrimaryGrow` is the backing float for the binary "Fill
  // container" toggle — the public model only emits 0 or 1. `> 0` ⇒ the child
  // fills the primary axis; the exact value is its flex-grow weight.
  const grow = nc.stackChildPrimaryGrow ?? 0;
  const sizingAlongPrimary = grow > 0 ? 'fill' as const : 'fixed' as const;
  const sizingAlongCross = nc.stackChildAlignSelf === 'STRETCH' ? 'fill' as const : 'fixed' as const;

  const hasMinMax =
    typeof nc.minWidth === 'number' ||
    typeof nc.maxWidth === 'number' ||
    typeof nc.minHeight === 'number' ||
    typeof nc.maxHeight === 'number';

  // Only create the component if something differs from defaults — a min/max
  // clamp counts (a fixed/fixed non-absolute child with a maxWidth must still
  // persist the component, or the clamp would be silently dropped).
  if (!isAbsolute && sizingAlongPrimary === 'fixed' && sizingAlongCross === 'fixed' && !hasMinMax) {
    return null;
  }

  const config: LayoutChildConfig = { sizingAlongPrimary, sizingAlongCross, isAbsolute };
  // Carry a non-trivial grow weight so it isn't silently collapsed to a plain
  // fill. grow === 1 is the equal-split default (engine treats undefined as 1),
  // so we keep the component minimal there and only persist a real weight.
  if (grow > 0 && grow !== 1) config.primaryGrow = grow;

  // Per-child ABSOLUTE min/max clamps map 1:1 (Figma `number | null`, null ⇒ no
  // clamp ⇒ we leave the field undefined). Only meaningful inside an auto-layout
  // parent, but harmless to carry regardless — the engine only reads them there.
  if (typeof nc.minWidth === 'number') config.minWidth = nc.minWidth;
  if (typeof nc.maxWidth === 'number') config.maxWidth = nc.maxWidth;
  if (typeof nc.minHeight === 'number') config.minHeight = nc.minHeight;
  if (typeof nc.maxHeight === 'number') config.maxHeight = nc.maxHeight;

  return config;
}
