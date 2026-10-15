import type {
  CanonicalFlexState,
  CanonicalFlexItemState,
  FlexAlignment,
  FlexDistribution,
  FlexGeometry,
  FlexFlowReservation,
  FlexLayoutResolution,
  FlexSolverDiagnostic,
} from './types';
import { resolveTransformedFlowReservation } from './resolveTransformedFlowReservation';

const ZERO_GEOMETRY: Readonly<FlexGeometry> = {
  x: 0,
  y: 0,
  width: 0,
  height: 0,
};

function normalized(value: number): number {
  return Object.is(value, -0) ? 0 : value;
}

function normalizedGeometry(
  geometry: Readonly<FlexGeometry>,
): Readonly<FlexGeometry> {
  return {
    ...geometry,
    x: normalized(geometry.x),
    y: normalized(geometry.y),
    width: normalized(geometry.width),
    height: normalized(geometry.height),
    ...(geometry.rotation === undefined
      ? {}
      : { rotation: normalized(geometry.rotation) }),
    ...(geometry.skew === undefined ? {} : { skew: normalized(geometry.skew) }),
  };
}

function finiteGeometry(value: Readonly<FlexGeometry>): boolean {
  return (
    Number.isFinite(value.x) &&
    Number.isFinite(value.y) &&
    Number.isFinite(value.width) &&
    Number.isFinite(value.height) &&
    value.width >= 0 &&
    value.height >= 0 &&
    (value.rotation === undefined || Number.isFinite(value.rotation)) &&
    (value.skew === undefined || Number.isFinite(value.skew)) &&
    (value.flipHorizontal === undefined ||
      typeof value.flipHorizontal === 'boolean')
  );
}

interface PrimaryPlacement {
  readonly offset: number;
  readonly spacing: number;
}

interface AxisItem {
  readonly item: CanonicalFlexItemState;
  readonly inset: number;
  readonly min: number;
  readonly max: number;
  size: number;
  crossSize: number;
  reservation: Readonly<FlexFlowReservation>;
}

const SYNTHETIC_BASELINE_RATIO = 0.8;
// Private bounds have no caller-owned data and are never mutated by the solver.
const UNBOUNDED_AXIS_BOUNDS = Object.freeze({
  min: 0,
  max: Number.POSITIVE_INFINITY,
});

function baselineOffset(entry: AxisItem, horizontal: boolean): number {
  const crossSize = reservationCrossSize(entry, horizontal);
  return Math.max(
    0,
    Math.min(
      crossSize,
      entry.item.baselineOffset ?? crossSize * SYNTHETIC_BASELINE_RATIO,
    ),
  );
}

function baselineLineExtent(line: readonly AxisItem[], horizontal: boolean) {
  let ascent = 0;
  let descent = 0;
  for (const entry of line) {
    const size = reservationCrossSize(entry, horizontal);
    const baseline = baselineOffset(entry, horizontal);
    ascent = Math.max(ascent, baseline);
    descent = Math.max(descent, size - baseline);
  }
  return { ascent, extent: ascent + descent };
}

function transformedGeometry(
  geometry: Readonly<FlexGeometry>,
  x: number,
  y: number,
  width: number,
  height: number,
): FlexGeometry {
  // Presence follows the first read; a getter may change its second value.
  const hasRotation = geometry.rotation !== undefined;
  const rotation = hasRotation ? geometry.rotation : undefined;
  const hasSkew = geometry.skew !== undefined;
  const skew = hasSkew ? geometry.skew : undefined;
  const hasFlip = geometry.flipHorizontal !== undefined;
  const flipHorizontal = hasFlip ? geometry.flipHorizontal : undefined;
  // Build the common five/six-field shape without per-field spread objects.
  if (hasRotation && !hasSkew)
    return hasFlip
      ? { x, y, width, height, rotation, flipHorizontal }
      : { x, y, width, height, rotation };
  return {
    x,
    y,
    width,
    height,
    ...(hasRotation ? { rotation } : {}),
    ...(hasSkew ? { skew } : {}),
    ...(hasFlip ? { flipHorizontal } : {}),
  };
}

function updateReservation(entry: AxisItem, horizontal: boolean): void {
  entry.reservation = resolveTransformedFlowReservation(
    transformedGeometry(
      entry.item.geometry,
      0,
      0,
      horizontal ? entry.size : entry.crossSize,
      horizontal ? entry.crossSize : entry.size,
    ),
  );
}

function reservationMainSize(entry: AxisItem, horizontal: boolean): number {
  return horizontal ? entry.reservation.width : entry.reservation.height;
}

function reservationCrossSize(entry: AxisItem, horizontal: boolean): number {
  return horizontal ? entry.reservation.height : entry.reservation.width;
}

interface DecimalTerm {
  coefficient: bigint;
  scale: number;
}

function normalizedDecimalTerm(
  coefficient: bigint,
  scale: number,
): DecimalTerm {
  while (coefficient !== 0n && coefficient % 10n === 0n) {
    coefficient /= 10n;
    scale -= 1;
  }
  return { coefficient, scale };
}

function decimalTerm(value: number): DecimalTerm {
  const [mantissa = '0', exponentText] = value.toString().split('e');
  const exponent = exponentText === undefined ? 0 : Number(exponentText);
  const negative = mantissa.startsWith('-');
  const unsigned = negative ? mantissa.slice(1) : mantissa;
  const [whole = '0', fraction = ''] = unsigned.split('.');
  let coefficient = BigInt(`${whole}${fraction}` || '0');
  if (negative) coefficient = -coefficient;
  return normalizedDecimalTerm(coefficient, fraction.length - exponent);
}

function scaleDecimalTerm(term: DecimalTerm, scale: number): bigint {
  return term.coefficient * 10n ** BigInt(scale - term.scale);
}

function addDecimalTerms(left: DecimalTerm, right: DecimalTerm): DecimalTerm {
  const scale = Math.max(left.scale, right.scale);
  return normalizedDecimalTerm(
    scaleDecimalTerm(left, scale) + scaleDecimalTerm(right, scale),
    scale,
  );
}

function compareDecimalTerms(left: DecimalTerm, right: DecimalTerm): number {
  const scale = Math.max(left.scale, right.scale);
  const leftCoefficient = scaleDecimalTerm(left, scale);
  const rightCoefficient = scaleDecimalTerm(right, scale);
  return leftCoefficient < rightCoefficient
    ? -1
    : leftCoefficient > rightCoefficient
      ? 1
      : 0;
}

function buildLines(
  items: readonly AxisItem[],
  horizontal: boolean,
  wrap: boolean,
  gap: number,
  available: number,
  equalTracks: boolean,
): AxisItem[][] {
  if (!wrap || items.length === 0)
    return items.length === 0 ? [] : [[...items]];
  const lines: AxisItem[][] = [];
  let line: AxisItem[] = [];
  const exactGap = decimalTerm(gap);
  const exactAvailable = decimalTerm(available);
  let exactUsed = decimalTerm(0);
  for (const item of items) {
    // A Fill allocation is derived geometry, not a new authored wrap threshold.
    // Captured/inferred bases keep row membership stable across resize histories.
    const basis =
      item.item.sizing.horizontal === 'fill' ? item.item.wrapBasis : undefined;
    const lineSize =
      basis === undefined
        ? reservationMainSize(item, horizontal)
        : resolveTransformedFlowReservation({
            ...item.item.geometry,
            x: 0,
            y: 0,
            // A grid track minimum is independent from the card painted in it.
            width: equalTracks
              ? basis
              : clampAxisSize(basis, item.min, item.max),
            height: item.crossSize,
          }).width;
    const exactItemSize = decimalTerm(lineSize);
    const exactAdvance =
      line.length === 0
        ? exactItemSize
        : addDecimalTerms(exactGap, exactItemSize);
    const exactNext = addDecimalTerms(exactUsed, exactAdvance);
    if (line.length > 0 && compareDecimalTerms(exactNext, exactAvailable) > 0) {
      lines.push(line);
      line = [item];
      exactUsed = exactItemSize;
    } else {
      line.push(item);
      exactUsed = exactNext;
    }
  }
  if (line.length > 0) lines.push(line);
  return lines;
}

function axisBounds(
  item: CanonicalFlexItemState,
  horizontal: boolean,
): { readonly min: number; readonly max: number } {
  const bounds = horizontal ? item.bounds.horizontal : item.bounds.vertical;
  const inset = horizontal
    ? item.nonContentInsets.horizontal
    : item.nonContentInsets.vertical;
  const min = Math.max(0, inset, bounds.min ?? 0);
  const max = Math.max(min, bounds.max ?? Number.POSITIVE_INFINITY);
  return min === 0 && max === Number.POSITIVE_INFINITY
    ? UNBOUNDED_AXIS_BOUNDS
    : { min, max };
}

function clampAxisSize(value: number, min: number, max: number): number {
  return normalized(Math.max(min, Math.min(max, value)));
}

function containerAxisBounds(
  state: CanonicalFlexState,
  horizontal: boolean,
): { readonly min: number; readonly max: number } {
  const bounds = horizontal
    ? state.container.bounds.horizontal
    : state.container.bounds.vertical;
  const min = bounds.min ?? 0;
  return {
    min,
    max: Math.max(min, bounds.max ?? Number.POSITIVE_INFINITY),
  };
}

function resolveContainerAxisSize(
  candidate: number,
  bounds: { readonly min: number; readonly max: number },
  hardMinimum: number,
): number {
  return normalized(
    Math.max(hardMinimum, clampAxisSize(candidate, bounds.min, bounds.max)),
  );
}

/** Equal-content Fill allocation for one line. Every constraining pass freezes
 * at least one item, hence at most N + 1 passes including the accepting pass. */
function allocateFillLine(items: AxisItem[], outerSpace: number): number {
  const unfrozen = new Set(items);
  let remaining = outerSpace;
  let passes = 0;
  while (unfrozen.size > 0) {
    passes += 1;
    const insetTotal = [...unfrozen].reduce((sum, item) => sum + item.inset, 0);
    const contentShare = (remaining - insetTotal) / unfrozen.size;
    const freezes: AxisItem[] = [];
    for (const item of unfrozen) {
      const proposal = contentShare + item.inset;
      if (proposal < item.min || proposal > item.max) {
        item.size = clampAxisSize(proposal, item.min, item.max);
        freezes.push(item);
      }
    }
    if (freezes.length === 0) {
      for (const item of unfrozen) {
        item.size = normalized(contentShare + item.inset);
      }
      break;
    }
    for (const item of freezes) {
      unfrozen.delete(item);
      remaining -= item.size;
    }
  }
  return passes;
}

function packedOffset(alignment: FlexAlignment, freeSpace: number): number {
  if (alignment === 'center') return freeSpace / 2;
  if (alignment === 'end') return freeSpace;
  return 0;
}

function primaryPlacement(
  distribution: FlexDistribution,
  alignment: FlexAlignment,
  flowCount: number,
  freeSpace: number,
  explicitGap: number,
): PrimaryPlacement {
  if (distribution === 'packed') {
    return {
      offset: packedOffset(alignment, freeSpace),
      spacing: explicitGap,
    };
  }

  const distributable = Math.max(0, freeSpace);
  if (distribution === 'between') {
    return {
      offset: 0,
      spacing: flowCount > 1 ? distributable / (flowCount - 1) : 0,
    };
  }
  if (distribution === 'around') {
    const spacing = flowCount > 0 ? distributable / flowCount : 0;
    return { offset: spacing / 2, spacing };
  }
  const spacing = distributable / (flowCount + 1);
  return { offset: spacing, spacing };
}

function physicalAlignment(
  state: CanonicalFlexState,
  horizontal: boolean,
): { readonly main: FlexAlignment; readonly cross: FlexAlignment } {
  return horizontal
    ? {
        main: state.container.alignment.horizontal,
        cross: state.container.alignment.vertical,
      }
    : {
        main: state.container.alignment.vertical,
        cross: state.container.alignment.horizontal,
      };
}

/** Direct current-contract solver for current Flex lines and tracks. */
export function resolveFlexLayout(
  state: CanonicalFlexState,
): FlexLayoutResolution {
  const items = new Map<string, Readonly<FlexGeometry>>();
  const diagnostics: FlexSolverDiagnostic[] = [];
  const fail = (
    code: FlexSolverDiagnostic['code'],
    path: string,
  ): FlexLayoutResolution => ({
    container: finiteGeometry(state.container.geometry)
      ? normalizedGeometry(state.container.geometry)
      : ZERO_GEOMETRY,
    items: new Map(),
    diagnostics: [{ code, path }],
    stats: { lines: [] },
  });
  if (!finiteGeometry(state.container.geometry)) {
    return fail('invalid-canonical-state', 'container.geometry');
  }
  const horizontal = state.container.direction === 'horizontal';
  const alignment = physicalAlignment(state, horizontal);
  if (
    alignment.main === 'baseline' ||
    (alignment.cross === 'baseline' && !horizontal)
  ) {
    return fail('unsupported-configuration', 'container');
  }
  const { contentInsets, hardMinimum } = state.container.layoutBox;
  const mainStart = horizontal ? contentInsets.left : contentInsets.top;
  const crossStart = horizontal ? contentInsets.top : contentInsets.left;
  const mainEnd = horizontal ? contentInsets.right : contentInsets.bottom;
  const crossEnd = horizontal ? contentInsets.bottom : contentInsets.right;
  const authoredMainSize = horizontal
    ? state.container.geometry.width
    : state.container.geometry.height;
  const authoredCrossSize = horizontal
    ? state.container.geometry.height
    : state.container.geometry.width;
  if (
    !Number.isFinite(mainStart) ||
    !Number.isFinite(crossStart) ||
    !Number.isFinite(mainEnd) ||
    !Number.isFinite(crossEnd) ||
    !Number.isFinite(authoredMainSize) ||
    !Number.isFinite(authoredCrossSize) ||
    !Number.isFinite(state.container.distribution.gap)
  ) {
    return fail('invalid-canonical-state', 'container.spacing');
  }

  const flowItems: AxisItem[] = [];
  let measuredMainTotal = 0;
  for (const [index, item] of state.items.entries()) {
    if (item.participation !== 'flow') continue;
    if (!finiteGeometry(item.geometry)) {
      return fail('invalid-canonical-state', `items[${index}].geometry`);
    }
    const mainBounds = axisBounds(item, horizontal);
    const authoredMain = horizontal
      ? item.geometry.width
      : item.geometry.height;
    const mainSize = clampAxisSize(
      authoredMain,
      mainBounds.min,
      mainBounds.max,
    );
    const crossBounds = axisBounds(item, !horizontal);
    const authoredCross = horizontal
      ? item.geometry.height
      : item.geometry.width;
    const crossSize = clampAxisSize(
      authoredCross,
      crossBounds.min,
      crossBounds.max,
    );
    const entry: AxisItem = {
      item,
      inset: horizontal
        ? item.nonContentInsets.horizontal
        : item.nonContentInsets.vertical,
      min: mainBounds.min,
      max: mainBounds.max,
      size: mainSize,
      crossSize,
      reservation: ZERO_GEOMETRY,
    };
    updateReservation(entry, horizontal);
    if (!finiteGeometry(entry.reservation)) {
      return fail('numeric-overflow', `items[${index}].reservation`);
    }
    const nextTotal =
      measuredMainTotal + reservationMainSize(entry, horizontal);
    if (!Number.isFinite(nextTotal)) {
      return fail('numeric-overflow', `items[${index}].main-size`);
    }
    const spacingBeforeNext =
      state.container.distribution.mode === 'packed'
        ? flowItems.length * state.container.distribution.gap
        : 0;
    if (!Number.isFinite(mainStart + nextTotal + spacingBeforeNext)) {
      return fail('numeric-overflow', `items[${index}].cursor`);
    }
    measuredMainTotal = nextTotal;
    flowItems.push(entry);
  }

  const flowCount = flowItems.length;
  const mainContainerSizing = horizontal
    ? state.container.sizing.horizontal
    : state.container.sizing.vertical;
  const crossContainerSizing = horizontal
    ? state.container.sizing.vertical
    : state.container.sizing.horizontal;
  const mainContainerBounds = containerAxisBounds(state, horizontal);
  const mainHardMinimum = horizontal ? hardMinimum.width : hardMinimum.height;
  const resolvedFixedMainSize = resolveContainerAxisSize(
    authoredMainSize,
    mainContainerBounds,
    mainHardMinimum,
  );
  const fixedMainAvailable = resolvedFixedMainSize - mainStart - mainEnd;
  const authoredCrossAvailable = authoredCrossSize - crossStart - crossEnd;
  if (
    !Number.isFinite(fixedMainAvailable) ||
    !Number.isFinite(authoredCrossAvailable)
  ) {
    return fail('numeric-overflow', 'container.available-space');
  }

  const wraps =
    state.container.wrap && horizontal && mainContainerSizing === 'fixed';
  const lineGap =
    state.container.distribution.mode === 'packed'
      ? state.container.distribution.gap
      : 0;
  const equalTracks = wraps && state.container.wrapTrackSizing === 'equal';
  const lines = buildLines(
    flowItems,
    horizontal,
    wraps,
    lineGap,
    fixedMainAvailable,
    equalTracks,
  );
  if (
    wraps &&
    lines.some((line) =>
      line.some(({ item }) => item.sizing.vertical === 'fill'),
    )
  ) {
    return fail('unsupported-configuration', 'items.cross-fill-with-wrap');
  }

  if (
    equalTracks &&
    flowItems.some(
      ({ item }) =>
        item.sizing.horizontal !== 'fill' ||
        (item.geometry.rotation ?? 0) % 180 !== 0 ||
        (item.geometry.skew ?? 0) !== 0,
    )
  )
    return fail('unsupported-configuration', 'container.wrapTrackSizing');
  const trackCount = lines.reduce(
    (count, line) => Math.max(count, line.length),
    0,
  );
  const equalTrackWidth =
    equalTracks && trackCount > 0
      ? (fixedMainAvailable - Math.max(0, trackCount - 1) * lineGap) /
        trackCount
      : undefined;
  const lineStats: {
    itemCount: number;
    flexibleItemCount: number;
    allocationPasses: number;
  }[] = [];
  const naturalLineCrossExtents: number[] = [];
  const naturalLineBaselineAscents: number[] = [];
  const packedLineMainSizes: number[] = [];
  for (const line of lines) {
    const explicitGapTotal = Math.max(0, line.length - 1) * lineGap;
    const fillItems = line.filter(({ item }) =>
      horizontal
        ? item.sizing.horizontal === 'fill'
        : item.sizing.vertical === 'fill',
    );
    let allocationPasses = 0;
    if (fillItems.length > 0 && mainContainerSizing === 'fixed') {
      if (equalTrackWidth !== undefined) {
        // A partial final row retains the same outer tracks as a full row.
        for (const entry of fillItems)
          entry.size = clampAxisSize(equalTrackWidth, entry.min, entry.max);
        allocationPasses = 1;
      } else {
        const fillSet = new Set(fillItems);
        const fixedTotal = line
          .filter((entry) => !fillSet.has(entry))
          .reduce(
            (sum, entry) => sum + reservationMainSize(entry, horizontal),
            0,
          );
        allocationPasses = allocateFillLine(
          fillItems,
          fixedMainAvailable - explicitGapTotal - fixedTotal,
        );
      }
      for (const entry of fillItems) updateReservation(entry, horizontal);
    }
    const packedMain =
      equalTrackWidth !== undefined
        ? equalTrackWidth * trackCount + Math.max(0, trackCount - 1) * lineGap
        : line.reduce(
            (sum, item) => sum + reservationMainSize(item, horizontal),
            0,
          ) + explicitGapTotal;
    // Fill consumes the resolved cross extent; its previous allocation is not
    // an intrinsic input to Hug. Including it feeds rotated Fill back into
    // the parent measurement and makes repeated projections keep resizing.
    const intrinsicLine =
      crossContainerSizing === 'hug'
        ? line.filter(({ item }) =>
            horizontal
              ? item.sizing.vertical !== 'fill'
              : item.sizing.horizontal !== 'fill',
          )
        : line;
    const baselineMetrics =
      alignment.cross === 'baseline'
        ? baselineLineExtent(intrinsicLine, horizontal)
        : undefined;
    const crossExtent = baselineMetrics
      ? baselineMetrics.extent
      : intrinsicLine.reduce(
          (extent, item) =>
            Math.max(extent, reservationCrossSize(item, horizontal)),
          0,
        );
    if (!Number.isFinite(packedMain) || !Number.isFinite(crossExtent)) {
      return fail('numeric-overflow', 'container.line-extents');
    }
    packedLineMainSizes.push(packedMain);
    naturalLineCrossExtents.push(crossExtent);
    naturalLineBaselineAscents.push(baselineMetrics?.ascent ?? 0);
    lineStats.push({
      itemCount: line.length,
      flexibleItemCount: fillItems.length,
      allocationPasses,
    });
  }

  const linkedCounterGap =
    state.container.counterAxis.gap ?? state.container.distribution.gap;
  const intrinsicCounterGap =
    state.container.counterAxis.mode === 'auto' ? linkedCounterGap : 0;
  const intrinsicMainContent =
    packedLineMainSizes.length === 0 ? 0 : Math.max(...packedLineMainSizes);
  const intrinsicCrossContent =
    naturalLineCrossExtents.reduce((sum, extent) => sum + extent, 0) +
    Math.max(0, lines.length - 1) * intrinsicCounterGap;

  // With no flow content the authored transform is the explicit sticky size.
  // Once content returns, Hug immediately resumes intrinsic solving.
  let intrinsicWidth = state.container.geometry.width;
  let intrinsicHeight = state.container.geometry.height;
  if (flowCount > 0) {
    const mainSize = mainStart + intrinsicMainContent + mainEnd;
    const crossSize = crossStart + intrinsicCrossContent + crossEnd;
    if (!Number.isFinite(mainSize) || !Number.isFinite(crossSize)) {
      return fail('numeric-overflow', 'container.geometry');
    }
    intrinsicWidth = horizontal ? mainSize : crossSize;
    intrinsicHeight = horizontal ? crossSize : mainSize;
  }
  const horizontalBounds = containerAxisBounds(state, true);
  const verticalBounds = containerAxisBounds(state, false);
  const widthCandidate =
    state.container.sizing.horizontal === 'hug'
      ? intrinsicWidth
      : state.container.geometry.width;
  const heightCandidate =
    state.container.sizing.vertical === 'hug'
      ? intrinsicHeight
      : state.container.geometry.height;
  const container = normalizedGeometry({
    ...state.container.geometry,
    width: resolveContainerAxisSize(
      widthCandidate,
      horizontalBounds,
      hardMinimum.width,
    ),
    height: resolveContainerAxisSize(
      heightCandidate,
      verticalBounds,
      hardMinimum.height,
    ),
  });

  const resolvedMainSize = horizontal ? container.width : container.height;
  const resolvedCrossSize = horizontal ? container.height : container.width;
  const mainAvailable = resolvedMainSize - mainStart - mainEnd;
  const crossAvailable = resolvedCrossSize - crossStart - crossEnd;
  if (!Number.isFinite(mainAvailable) || !Number.isFinite(crossAvailable)) {
    return fail('numeric-overflow', 'container.resolved-space');
  }
  const placedLineExtents = wraps
    ? naturalLineCrossExtents
    : lines.length === 0
      ? []
      : [crossAvailable];
  const trackExtentTotal = placedLineExtents.reduce(
    (sum, extent) => sum + extent,
    0,
  );
  const counterFreeWithoutGaps = crossAvailable - trackExtentTotal;
  const counterGap =
    state.container.counterAxis.mode === 'space-between'
      ? lines.length > 1
        ? Math.max(0, counterFreeWithoutGaps) / (lines.length - 1)
        : 0
      : linkedCounterGap;
  const trackBlockExtent =
    trackExtentTotal + Math.max(0, lines.length - 1) * counterGap;
  let crossCursor =
    crossStart +
    packedOffset(alignment.cross, crossAvailable - trackBlockExtent);
  if (!Number.isFinite(crossCursor) || !Number.isFinite(counterGap)) {
    return fail('numeric-overflow', 'container.counter-placement');
  }

  let flowIndex = 0;
  for (const [lineIndex, line] of lines.entries()) {
    const packedMainSize = packedLineMainSizes[lineIndex]!;
    const placement = primaryPlacement(
      state.container.distribution.mode,
      alignment.main,
      equalTrackWidth !== undefined ? trackCount : line.length,
      mainAvailable - packedMainSize,
      state.container.distribution.gap,
    );
    let cursor = mainStart + placement.offset;
    const lineExtent = placedLineExtents[lineIndex]!;
    for (const entry of line) {
      const { item } = entry;
      const mainSize = entry.size;
      const crossBounds = axisBounds(item, !horizontal);
      const authoredCross = horizontal
        ? item.geometry.height
        : item.geometry.width;
      const crossSizing = horizontal
        ? item.sizing.vertical
        : item.sizing.horizontal;
      const crossSize = clampAxisSize(
        crossSizing === 'fill' ? lineExtent : authoredCross,
        crossBounds.min,
        crossBounds.max,
      );
      entry.crossSize = crossSize;
      updateReservation(entry, horizontal);
      const mainReservationSize = reservationMainSize(entry, horizontal);
      const crossReservationSize = reservationCrossSize(entry, horizontal);
      const crossReservationPosition =
        alignment.cross === 'baseline'
          ? crossCursor +
            naturalLineBaselineAscents[lineIndex]! -
            baselineOffset(entry, horizontal)
          : crossCursor +
            packedOffset(alignment.cross, lineExtent - crossReservationSize);
      const originMain =
        cursor - (horizontal ? entry.reservation.x : entry.reservation.y);
      const originCross =
        crossReservationPosition -
        (horizontal ? entry.reservation.y : entry.reservation.x);
      if (
        !Number.isFinite(originMain) ||
        !Number.isFinite(originCross) ||
        !Number.isFinite(mainReservationSize)
      ) {
        return fail('numeric-overflow', `items[${flowIndex}].cross-position`);
      }
      items.set(
        item.id,
        transformedGeometry(
          item.geometry,
          normalized(horizontal ? originMain : originCross),
          normalized(horizontal ? originCross : originMain),
          normalized(horizontal ? mainSize : crossSize),
          normalized(horizontal ? crossSize : mainSize),
        ),
      );
      const next =
        cursor + (equalTrackWidth ?? mainReservationSize) + placement.spacing;
      if (!Number.isFinite(next)) {
        return fail('numeric-overflow', `items[${flowIndex}].cursor`);
      }
      cursor = normalized(next);
      flowIndex += 1;
    }
    crossCursor = normalized(crossCursor + lineExtent + counterGap);
  }

  return {
    container,
    items,
    diagnostics,
    stats: {
      lines: lineStats,
    },
  };
}
