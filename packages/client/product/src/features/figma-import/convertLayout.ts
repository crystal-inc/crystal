import { FigImportError } from './FigImportError';
import type {
  FigmaNodeChange as NodeChange,
  FigmaOptionalVector,
} from './parseFigFile';
import type { PushWarning } from './importWarnings';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
  MAX_FLEX_MAGNITUDE,
  type FlexAlignment,
  type FlexDirection,
  type FlexDistribution,
  type FlexItemLayout,
  type FlexLayout,
} from '@repo/engine/layout';

export type FigmaLayoutSurface =
  'fig-legacy' | 'fig-current' | 'plugin-current' | 'rest-current' | 'unknown';

export interface FigmaAlignmentProvenance {
  readonly surface: FigmaLayoutSurface;
  readonly revision: string;
  readonly rawValue: unknown;
}

export interface FigmaAlignmentDiagnostic {
  readonly code: 'ambiguous-token' | 'unknown-token';
  readonly provenance: FigmaAlignmentProvenance;
}

export type FigmaPrimaryAxisValue = FlexAlignment | FlexDistribution;
export type FigmaCurrentPrimaryAxisValue = Exclude<
  FigmaPrimaryAxisValue,
  'baseline' | 'packed'
>;
export interface FigmaAlignmentDecodeResult {
  readonly value: FigmaPrimaryAxisValue | null;
  readonly diagnostics: readonly FigmaAlignmentDiagnostic[];
}

export function encodeFigmaCurrentPrimaryAxisAlignment(
  value: FigmaCurrentPrimaryAxisValue,
):
  'MIN' | 'CENTER' | 'MAX' | 'SPACE_BETWEEN' | 'SPACE_AROUND' | 'SPACE_EVENLY' {
  switch (value) {
    case 'start':
      return 'MIN';
    case 'center':
      return 'CENTER';
    case 'end':
      return 'MAX';
    case 'between':
      return 'SPACE_BETWEEN';
    case 'around':
      return 'SPACE_AROUND';
    case 'evenly':
      return 'SPACE_EVENLY';
  }
}

export interface FigmaPrimaryFieldDecode {
  readonly current: FigmaAlignmentDecodeResult | null;
  readonly legacy: FigmaAlignmentDecodeResult | null;
  readonly selected: FigmaAlignmentDecodeResult | null;
}

function invalidEnum(field: string, value: unknown): never {
  throw new FigImportError(
    'invalid-layout',
    `Invalid Figma Auto Layout ${field}: ${String(value)}`,
  );
}

function mapStackSizing(
  value: unknown,
  field: string,
): 'fixed' | 'hug' | undefined {
  if (value === undefined) return undefined;
  if (
    value === 'AUTO' ||
    value === 'HUG' ||
    value === 'RESIZE_TO_FIT' ||
    value === 'RESIZE_TO_FIT_WITH_IMPLICIT_SIZE'
  ) {
    return 'hug';
  }
  if (value === 'FIXED') return 'fixed';
  return invalidEnum(field, value);
}

function mapPhysicalContainerSizing(
  value: unknown,
  field: string,
): 'fixed' | 'hug' | undefined {
  if (value === undefined) return undefined;
  if (value === 'HUG') return 'hug';
  // A nested auto-layout frame that fills its parent is necessarily fixed for
  // its own child layout on that physical axis; Fill itself is persisted on
  // the frame's layoutChild component by convertLayoutChild.
  if (value === 'FIXED' || value === 'FILL') return 'fixed';
  return invalidEnum(field, value);
}

function mapPhysicalItemSizing(
  value: unknown,
  field: string,
): 'fixed' | 'hug' | 'fill' | undefined {
  if (value === undefined) return undefined;
  if (value === 'FIXED') return 'fixed';
  if (value === 'HUG') return 'hug';
  if (value === 'FILL') return 'fill';
  return invalidEnum(field, value);
}

function assertImportNumber(value: unknown, field: string): void {
  if (value === undefined) return;
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    Math.abs(value) > MAX_FLEX_MAGNITUDE
  ) {
    throw new FigImportError(
      'invalid-layout',
      `Invalid Figma Auto Layout ${field}`,
    );
  }
}

function assertImportNonNegativeNumber(
  value: unknown,
  field: string,
  nullable = false,
): void {
  if (value === null && nullable) return;
  assertImportNumber(value, field);
  if (typeof value === 'number' && value < 0) {
    throw new FigImportError(
      'invalid-layout',
      `Invalid Figma Auto Layout ${field}`,
    );
  }
}

function normalizeImportedBoundMax(
  min: number | null | undefined,
  max: number | null | undefined,
  axis: 'horizontal' | 'vertical',
  push?: PushWarning,
): number | null | undefined {
  if (typeof min !== 'number' || typeof max !== 'number' || min <= max) {
    return max;
  }
  push?.(
    'Auto Layout child bounds',
    `${axis} max ${String(max)} was raised to min ${String(min)} to satisfy the current sizing contract`,
  );
  return min;
}

export function decodeFigmaPrimaryAxisAlignment(
  provenance: FigmaAlignmentProvenance,
): FigmaAlignmentDecodeResult {
  const { rawValue, surface } = provenance;
  if (rawValue === 'MIN') return { value: 'start', diagnostics: [] };
  if (rawValue === 'CENTER') return { value: 'center', diagnostics: [] };
  if (rawValue === 'MAX') return { value: 'end', diagnostics: [] };
  if (rawValue === 'SPACE_BETWEEN')
    return { value: 'between', diagnostics: [] };
  if (rawValue === 'SPACE_AROUND') {
    if (
      surface === 'fig-current' ||
      surface === 'plugin-current' ||
      surface === 'rest-current'
    ) {
      return { value: 'around', diagnostics: [] };
    }
    return {
      value: null,
      diagnostics: [{ code: 'unknown-token', provenance }],
    };
  }
  if (rawValue === 'SPACE_EVENLY') {
    if (surface === 'fig-legacy') return { value: 'between', diagnostics: [] };
    if (
      surface === 'fig-current' ||
      surface === 'plugin-current' ||
      surface === 'rest-current'
    ) {
      return { value: 'evenly', diagnostics: [] };
    }
    return {
      value: null,
      diagnostics: [{ code: 'ambiguous-token', provenance }],
    };
  }
  return { value: null, diagnostics: [{ code: 'unknown-token', provenance }] };
}

function reportDecodeDiagnostics(
  result: FigmaAlignmentDecodeResult,
  push?: PushWarning,
): void {
  for (const diagnostic of result.diagnostics) {
    const { surface, revision, rawValue } = diagnostic.provenance;
    push?.(
      'Auto Layout alignment',
      diagnostic.code === 'ambiguous-token'
        ? `ambiguous ${String(rawValue)} without source provenance (${surface}@${revision}); snapshot geometry was retained`
        : `unknown alignment ${String(rawValue)} from ${surface}@${revision}; snapshot geometry was retained`,
    );
  }
}

export function decodeFigmaPrimaryFields(
  nc: NodeChange,
): FigmaPrimaryFieldDecode {
  const currentRaw = nc.primaryAxisAlignItems ?? nc.stackPrimaryAlignItems;
  const current =
    currentRaw === undefined
      ? null
      : decodeFigmaPrimaryAxisAlignment({
          surface: 'fig-current',
          revision:
            nc.primaryAxisAlignItems !== undefined
              ? 'primaryAxisAlignItems'
              : 'stackPrimaryAlignItems',
          rawValue: currentRaw,
        });
  const legacy =
    nc.stackJustify === undefined
      ? null
      : decodeFigmaPrimaryAxisAlignment({
          surface: 'fig-legacy',
          revision: 'stackJustify',
          rawValue: nc.stackJustify,
        });
  return { current, legacy, selected: current ?? legacy };
}

function decodeCrossAlignment(value: unknown): FlexAlignment {
  if (value === undefined || value === 'MIN') return 'start';
  if (value === 'CENTER') return 'center';
  if (value === 'MAX') return 'end';
  if (value === 'BASELINE') return 'baseline';
  // Earliest Kiwi stored a container-wide stretch here. The tree normalizer
  // materializes it as physical Fill on every inheriting child; the sole
  // current container model therefore packs those children from cross-start.
  if (value === 'STRETCH') return 'start';
  return invalidEnum('cross alignment', value);
}

export function decodeFigmaPositionalChildAlignment(
  value: unknown,
): 'start' | 'center' | 'end' | null {
  if (value === 'MIN') return 'start';
  if (value === 'CENTER') return 'center';
  if (value === 'MAX') return 'end';
  return null;
}

/** Figma-specific boundary decoder into the sole current container contract. */
export function convertLayout(
  nc: NodeChange,
  push?: PushWarning,
): FlexLayout | null {
  const mode = nc.layoutMode ?? nc.stackMode;
  if (mode === undefined || mode === 'NONE') return null;
  // Grid is part of current Figma Design, but this implementation milestone
  // deliberately authors only the shared Flex model. Leaving flexLayout null
  // keeps the imported frame and every child's snapshot transform intact;
  // treating Grid as an invalid enum would reject the entire .fig document.
  if (mode === 'GRID') {
    push?.(
      'Figma Grid Auto Layout',
      'Grid is not supported by the current Flex importer; snapshot geometry was retained as a regular frame',
    );
    return null;
  }
  if (mode !== 'HORIZONTAL' && mode !== 'VERTICAL')
    return invalidEnum(
      nc.layoutMode !== undefined ? 'layoutMode' : 'stackMode',
      mode,
    );
  const direction: FlexDirection =
    mode === 'HORIZONTAL' ? 'horizontal' : 'vertical';
  const wrapValue = nc.layoutWrap ?? nc.stackWrap;
  const wrap = wrapValue === 'WRAP';
  if (
    wrapValue !== undefined &&
    wrapValue !== 'NO_WRAP' &&
    wrapValue !== 'WRAP'
  ) {
    invalidEnum(
      nc.layoutWrap !== undefined ? 'layoutWrap' : 'stackWrap',
      wrapValue,
    );
  }
  // Figma Design only exposes wrapping for horizontal auto-layout. Reject an
  // impossible source combination instead of persisting a dormant flag that
  // our current resolver (correctly) cannot apply to a vertical container.
  if (wrap && direction !== 'horizontal')
    invalidEnum(
      nc.layoutWrap !== undefined ? 'layoutWrap' : 'stackWrap',
      wrapValue,
    );
  const counterAlignContent =
    nc.counterAxisAlignContent ?? nc.stackCounterAlignContent;
  const counterAxisMode =
    counterAlignContent === undefined || counterAlignContent === 'AUTO'
      ? 'auto'
      : counterAlignContent === 'SPACE_BETWEEN'
        ? 'space-between'
        : invalidEnum(
            nc.counterAxisAlignContent !== undefined
              ? 'counterAxisAlignContent'
              : 'stackCounterAlignContent',
            counterAlignContent,
          );
  const { current, legacy, selected } = decodeFigmaPrimaryFields(nc);
  if (selected) reportDecodeDiagnostics(selected, push);
  if (
    current &&
    legacy &&
    (current.value !== legacy.value ||
      (current.value === null &&
        legacy.value === null &&
        (nc.primaryAxisAlignItems ?? nc.stackPrimaryAlignItems) !==
          nc.stackJustify))
  ) {
    push?.(
      'Auto Layout alignment',
      `current primary-axis alignment (${String(current.value)}) conflicts with legacy stackJustify (${String(legacy.value)}); current field won`,
    );
  }
  const currentCross = nc.counterAxisAlignItems ?? nc.stackCounterAlignItems;
  const legacyCross = nc.stackAlign ?? nc.stackCounterAlign;
  const cross = decodeCrossAlignment(currentCross ?? legacyCross);
  if (
    currentCross !== undefined &&
    legacyCross !== undefined &&
    decodeCrossAlignment(currentCross) !== decodeCrossAlignment(legacyCross)
  ) {
    push?.(
      'Auto Layout alignment',
      'current counter-axis alignment conflicts with a legacy cross-alignment field; current field won',
    );
  }
  for (const [field, value] of [
    ['stackSpacing', nc.stackSpacing],
    ['itemSpacing', nc.itemSpacing],
    ['stackPadding', nc.stackPadding],
    ['stackHorizontalPadding', nc.stackHorizontalPadding],
    ['stackVerticalPadding', nc.stackVerticalPadding],
    ['stackPaddingTop', nc.stackPaddingTop],
    ['stackPaddingRight', nc.stackPaddingRight],
    ['stackPaddingBottom', nc.stackPaddingBottom],
    ['stackPaddingLeft', nc.stackPaddingLeft],
    ['stackHorizontalGap', nc.stackHorizontalGap],
    ['stackVerticalGap', nc.stackVerticalGap],
    ['paddingTop', nc.paddingTop],
    ['paddingRight', nc.paddingRight],
    ['paddingBottom', nc.paddingBottom],
    ['paddingLeft', nc.paddingLeft],
    ['horizontalPadding', nc.horizontalPadding],
    ['verticalPadding', nc.verticalPadding],
  ] as const)
    assertImportNumber(value, field);
  // An unset raw Kiwi row gap is NaN, like an unclamped min/max axis: no value.
  const rawCounterGap = wrap
    ? nc.counterAxisSpacing !== undefined
      ? nc.counterAxisSpacing
      : nc.stackCounterSpacing
    : undefined;
  const counterGap = Number.isNaN(rawCounterGap) ? null : rawCounterGap;
  if (wrap) {
    assertImportNonNegativeNumber(
      counterGap,
      nc.counterAxisSpacing !== undefined
        ? 'counterAxisSpacing'
        : 'stackCounterSpacing',
      true,
    );
  }
  if (
    (nc.strokesIncludedInLayout !== undefined &&
      typeof nc.strokesIncludedInLayout !== 'boolean') ||
    (nc.bordersTakeSpace !== undefined &&
      typeof nc.bordersTakeSpace !== 'boolean')
  ) {
    invalidEnum(
      nc.strokesIncludedInLayout !== undefined
        ? 'strokesIncludedInLayout'
        : 'bordersTakeSpace',
      nc.strokesIncludedInLayout ?? nc.bordersTakeSpace,
    );
  }
  if (
    (nc.itemReverseZIndex !== undefined &&
      typeof nc.itemReverseZIndex !== 'boolean') ||
    (nc.stackReverseZIndex !== undefined &&
      typeof nc.stackReverseZIndex !== 'boolean')
  ) {
    invalidEnum(
      'itemReverseZIndex',
      nc.itemReverseZIndex ?? nc.stackReverseZIndex,
    );
  }
  const uniform = nc.stackPadding ?? 0;
  const horizontalPadding =
    nc.horizontalPadding ?? nc.stackHorizontalPadding ?? uniform;
  const verticalPadding =
    nc.verticalPadding ?? nc.stackVerticalPadding ?? uniform;
  const rawAxisGap =
    direction === 'horizontal'
      ? (nc.stackHorizontalGap ?? nc.stackVerticalGap)
      : (nc.stackVerticalGap ?? nc.stackHorizontalGap);
  const gap = nc.itemSpacing ?? nc.stackSpacing ?? rawAxisGap ?? 0;
  // Figma leaves out its defaults: the main axis hugs, the other one is fixed.
  const mainSizing =
    mapStackSizing(
      nc.primaryAxisSizingMode ?? nc.stackPrimarySizing,
      nc.primaryAxisSizingMode !== undefined
        ? 'primaryAxisSizingMode'
        : 'stackPrimarySizing',
    ) ?? 'hug';
  const crossSizing =
    mapStackSizing(
      nc.counterAxisSizingMode ?? nc.stackCounterSizing,
      nc.counterAxisSizingMode !== undefined
        ? 'counterAxisSizingMode'
        : 'stackCounterSizing',
      // Left out where it is the default: Figma's own files fix this axis and hug the main one,
      // its API hugs both.
    ) ?? (nc.layoutMode === undefined ? 'fixed' : 'hug');
  const horizontalSizing =
    mapPhysicalContainerSizing(
      nc.layoutSizingHorizontal,
      'layoutSizingHorizontal',
    ) ??
    mapStackSizing(nc.stackWidth, 'stackWidth') ??
    (direction === 'horizontal' ? mainSizing : crossSizing);
  const verticalSizing =
    mapPhysicalContainerSizing(
      nc.layoutSizingVertical,
      'layoutSizingVertical',
    ) ??
    mapStackSizing(nc.stackHeight, 'stackHeight') ??
    (direction === 'horizontal' ? crossSizing : mainSizing);
  const primary = selected?.value;
  const distribution: FlexDistribution =
    primary === 'between' || primary === 'around' || primary === 'evenly'
      ? primary
      : 'packed';
  const mainAlignment: FlexAlignment =
    primary === 'start' || primary === 'center' || primary === 'end'
      ? primary
      : 'start';
  return {
    ...DEFAULT_FLEX_LAYOUT,
    direction,
    sizing: { horizontal: horizontalSizing, vertical: verticalSizing },
    alignment:
      direction === 'horizontal'
        ? { horizontal: mainAlignment, vertical: cross }
        : { horizontal: cross, vertical: mainAlignment },
    distribution: { mode: distribution, gap },
    wrap,
    counterAxis: {
      mode: counterAxisMode,
      ...(counterGap === undefined || counterGap === null
        ? {}
        : { gap: counterGap }),
    },
    padding: {
      top: nc.paddingTop ?? nc.stackPaddingTop ?? verticalPadding,
      right: nc.paddingRight ?? nc.stackPaddingRight ?? horizontalPadding,
      bottom: nc.paddingBottom ?? nc.stackPaddingBottom ?? verticalPadding,
      left: nc.paddingLeft ?? nc.stackPaddingLeft ?? horizontalPadding,
    },
    strokesIncludedInLayout:
      nc.strokesIncludedInLayout ?? nc.bordersTakeSpace ?? false,
    stacking:
      (nc.itemReverseZIndex ?? nc.stackReverseZIndex)
        ? 'first-on-top'
        : 'last-on-top',
  };
}

/**
 * One axis of a raw Kiwi min/max `OptionalVector`. Figma clamps each axis
 * independently and writes an unclamped axis as a non-finite number (a max
 * width with no max height has a non-finite `y`), so a non-finite axis means
 * "no bound", not a malformed file.
 */
function optionalVectorAxis(
  vector: FigmaOptionalVector | undefined,
  axis: 'x' | 'y',
): number | undefined {
  const value = vector?.value?.[axis] ?? vector?.[axis];
  return typeof value === 'number' && !Number.isFinite(value)
    ? undefined
    : value;
}

/** Normalize source-relative Figma child sizing at the importer boundary. */
export function convertLayoutChild(
  nc: NodeChange,
  parentDirection: FlexDirection,
  push?: PushWarning,
): FlexItemLayout | null {
  // Raw Kiwi stores these as OptionalVector.value.{x,y}; flattened x/y is an
  // adapter/older-fixture alias. A present public scalar (including null) wins
  // so it cannot be resurrected from a dormant raw field.
  const minWidth =
    nc.minWidth !== undefined
      ? nc.minWidth
      : optionalVectorAxis(nc.minSize, 'x');
  const maxWidth =
    nc.maxWidth !== undefined
      ? nc.maxWidth
      : optionalVectorAxis(nc.maxSize, 'x');
  const minHeight =
    nc.minHeight !== undefined
      ? nc.minHeight
      : optionalVectorAxis(nc.minSize, 'y');
  const maxHeight =
    nc.maxHeight !== undefined
      ? nc.maxHeight
      : optionalVectorAxis(nc.maxSize, 'y');
  const positioning = nc.layoutPositioning ?? nc.stackPositioning;
  if (
    positioning !== undefined &&
    positioning !== 'AUTO' &&
    positioning !== 'ABSOLUTE'
  ) {
    invalidEnum(
      nc.layoutPositioning !== undefined
        ? 'layoutPositioning'
        : 'stackPositioning',
      positioning,
    );
  }
  const alignSelf = nc.layoutAlign ?? nc.stackChildAlignSelf;
  const positionalAlignment = decodeFigmaPositionalChildAlignment(alignSelf);
  if (
    alignSelf !== undefined &&
    alignSelf !== 'INHERIT' &&
    alignSelf !== 'AUTO' &&
    alignSelf !== 'STRETCH' &&
    positionalAlignment === null
  ) {
    invalidEnum(
      nc.layoutAlign !== undefined ? 'layoutAlign' : 'stackChildAlignSelf',
      alignSelf,
    );
  }
  if (positionalAlignment !== null) {
    push?.(
      'Auto Layout child alignment',
      `deprecated positional child alignment ${String(alignSelf)} requires parent-level migration`,
    );
  }
  const absolute = positioning === 'ABSOLUTE';
  assertImportNonNegativeNumber(nc.layoutGrow, 'layoutGrow');
  assertImportNonNegativeNumber(
    nc.stackChildPrimaryGrow,
    'stackChildPrimaryGrow',
  );
  const grow = nc.layoutGrow ?? nc.stackChildPrimaryGrow ?? 0;
  for (const [field, value] of [
    ['minWidth', minWidth],
    ['maxWidth', maxWidth],
    ['minHeight', minHeight],
    ['maxHeight', maxHeight],
  ] as const)
    assertImportNonNegativeNumber(value, field, true);
  const normalizedMaxWidth = normalizeImportedBoundMax(
    minWidth,
    maxWidth,
    'horizontal',
    push,
  );
  const normalizedMaxHeight = normalizeImportedBoundMax(
    minHeight,
    maxHeight,
    'vertical',
    push,
  );
  const main = grow > 0 ? 'fill' : 'fixed';
  const cross = alignSelf === 'STRETCH' ? 'fill' : 'fixed';
  if (grow > 0 && grow !== 1) {
    push?.(
      'Auto Layout Fill',
      `weighted grow ${String(grow)} was normalized to current binary Fill`,
    );
  }
  const horizontal =
    mapPhysicalItemSizing(
      nc.layoutSizingHorizontal,
      'layoutSizingHorizontal',
    ) ?? (parentDirection === 'horizontal' ? main : cross);
  const vertical =
    mapPhysicalItemSizing(nc.layoutSizingVertical, 'layoutSizingVertical') ??
    (parentDirection === 'horizontal' ? cross : main);
  const hasBounds = [
    minWidth,
    normalizedMaxWidth,
    minHeight,
    normalizedMaxHeight,
  ].some((value) => typeof value === 'number');
  if (!absolute && horizontal === 'fixed' && vertical === 'fixed' && !hasBounds)
    return null;
  return {
    ...DEFAULT_FLEX_ITEM_LAYOUT,
    sizing: { horizontal, vertical },
    participation: absolute ? 'absolute' : 'flow',
    bounds: {
      horizontal: {
        ...(typeof minWidth === 'number' ? { min: minWidth } : {}),
        ...(typeof normalizedMaxWidth === 'number'
          ? { max: normalizedMaxWidth }
          : {}),
      },
      vertical: {
        ...(typeof minHeight === 'number' ? { min: minHeight } : {}),
        ...(typeof normalizedMaxHeight === 'number'
          ? { max: normalizedMaxHeight }
          : {}),
      },
    },
  };
}
