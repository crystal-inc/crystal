import { FigImportError } from './FigImportError';
import {
  getAutoLayoutConfig,
  hasComponent,
  type BaseNode,
} from '@repo/engine/nodes';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  MAX_FLEX_MAGNITUDE,
  resolveCurrentLayoutBox,
  resolveTransformedFlowReservation,
  type FlexItemLayout,
  type FlexLayout,
} from '@repo/engine/layout';
import { expandSideValue } from '@repo/shared';
import {
  convertLayout,
  convertLayoutChild,
  decodeFigmaPositionalChildAlignment,
  decodeFigmaPrimaryFields,
} from './convertLayout';
import type { PushWarning } from './importWarnings';
import type { FigmaNodeChange as NodeChange } from './parseFigFile';
import { resolveFigmaStrokeWeight } from './convertPaint';

const EPSILON = 1e-6;
/** How exactly a saved place is compared with a computed one, in pixels. */
const PLACE_TOLERANCE = 0.01;

export interface NormalizedFigmaAutoLayout {
  readonly flexLayout: FlexLayout;
  readonly childLayoutPatches: ReadonlyMap<string, FlexItemLayout>;
}

export type FigmaAutoLayoutNormalizationInput =
  | {
      readonly kind: 'figma-source';
      readonly nodeChange: NodeChange;
      readonly children: readonly BaseNode[];
      readonly sourceByNodeId?: ReadonlyMap<string, NodeChange>;
    }
  | {
      readonly kind: 'current-authored';
      readonly flexLayout: FlexLayout;
    };

function reduceInsetsToFit(
  leading: number,
  trailing: number,
  available: number,
): readonly [number, number] {
  const positive = Math.max(0, leading) + Math.max(0, trailing);
  const negative = Math.min(0, leading) + Math.min(0, trailing);
  const allowedPositive = Math.max(0, available - negative);
  if (positive <= allowedPositive || positive === 0) return [leading, trailing];
  const scale = allowedPositive / positive;
  const nextLeading = leading > 0 ? leading * scale : leading;
  const nextTrailing = trailing > 0 ? trailing * scale : trailing;
  return [
    nextLeading === 0 ? 0 : nextLeading,
    nextTrailing === 0 ? 0 : nextTrailing,
  ];
}

function itemFor(
  child: BaseNode,
  patches: ReadonlyMap<string, FlexItemLayout>,
): FlexItemLayout {
  return (
    patches.get(child.id) ??
    child.components.layoutChild ??
    DEFAULT_FLEX_ITEM_LAYOUT
  );
}

function flowChildren(
  children: readonly BaseNode[],
  patches: ReadonlyMap<string, FlexItemLayout>,
): readonly BaseNode[] {
  return children.filter(
    (child) =>
      getAutoLayoutConfig(child).participates &&
      child.components.appearance.visible &&
      itemFor(child, patches).participation !== 'absolute',
  );
}

function absoluteSnapshotPatch(
  child: BaseNode,
  patches: ReadonlyMap<string, FlexItemLayout>,
): FlexItemLayout {
  return { ...itemFor(child, patches), participation: 'absolute' };
}

function retainSnapshotAsAbsolute(
  layout: FlexLayout,
  children: readonly BaseNode[],
  patches: Map<string, FlexItemLayout>,
): void {
  layout.distribution = { ...layout.distribution, mode: 'packed' };
  layout.sizing = { horizontal: 'fixed', vertical: 'fixed' };
  for (const child of flowChildren(children, patches)) {
    patches.set(child.id, absoluteSnapshotPatch(child, patches));
  }
}

function normalizeCurrentFlexConflicts(
  layout: FlexLayout,
  children: readonly BaseNode[],
  patches: Map<string, FlexItemLayout>,
  push?: PushWarning,
): void {
  if (
    layout.direction === 'vertical' &&
    layout.alignment.horizontal === 'baseline'
  ) {
    layout.alignment = { ...layout.alignment, horizontal: 'center' };
    push?.(
      'Auto Layout alignment',
      'vertical flow cannot use Baseline; cross alignment was normalized to Center',
    );
  }

  let flow = flowChildren(children, patches);
  if (layout.wrap) {
    let materializedCrossFill = false;
    for (const child of children) {
      const current = itemFor(child, patches);
      if (current.sizing.vertical !== 'fill') continue;
      patches.set(child.id, {
        ...current,
        sizing: { ...current.sizing, vertical: 'fixed' },
      });
      materializedCrossFill = true;
    }
    if (materializedCrossFill) {
      push?.(
        'Auto Layout Fill',
        'wrapped cross-axis Fill is not part of the current Figma contract; snapshot heights were materialized as Fixed',
      );
      flow = flowChildren(children, patches);
    }
  }

  if (flow.length === 0) return;
  const mainAxis = layout.direction;
  const crossAxis = mainAxis === 'horizontal' ? 'vertical' : 'horizontal';
  if (
    layout.sizing[mainAxis] === 'hug' &&
    flow.some((child) => itemFor(child, patches).sizing[mainAxis] === 'fill')
  ) {
    layout.sizing = { ...layout.sizing, [mainAxis]: 'fixed' };
    push?.(
      'Auto Layout Fill',
      'main-axis Fill requires a Fixed parent; the imported parent retained its snapshot size as Fixed',
    );
  }
  if (
    layout.sizing[crossAxis] === 'hug' &&
    flow.every((child) => itemFor(child, patches).sizing[crossAxis] === 'fill')
  ) {
    layout.sizing = { ...layout.sizing, [crossAxis]: 'fixed' };
    push?.(
      'Auto Layout Fill',
      'a Hug cross axis with only cross-axis Fill children has no intrinsic contributor; the imported parent retained its snapshot size as Fixed',
    );
  }
  if (
    layout.sizing[mainAxis] === 'hug' &&
    layout.distribution.mode !== 'packed'
  ) {
    layout.sizing = { ...layout.sizing, [mainAxis]: 'fixed' };
    push?.(
      'Auto Layout distribution',
      'automatic distribution requires a Fixed main axis when flow content exists; the imported parent retained its snapshot size as Fixed',
    );
  }
}

function assertSourceGeometry(
  value: unknown,
  label: string,
  nonNegative = false,
): asserts value is number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    Math.abs(value) > MAX_FLEX_MAGNITUDE ||
    (nonNegative && value < 0)
  ) {
    throw new FigImportError(
      'invalid-layout',
      `Invalid Figma Auto Layout ${label}`,
    );
  }
}

function assertCompleteSourceGeometry(
  container: NodeChange,
  children: readonly BaseNode[],
  sourceByNodeId: ReadonlyMap<string, NodeChange> | undefined,
  patches: ReadonlyMap<string, FlexItemLayout>,
): void {
  assertSourceGeometry(container.size?.x, 'container size.x', true);
  assertSourceGeometry(container.size?.y, 'container size.y', true);
  if (!container.transform)
    throw new FigImportError(
      'invalid-layout',
      'Invalid Figma Auto Layout container transform',
    );
  for (const field of ['m00', 'm01', 'm02', 'm10', 'm11', 'm12'] as const) {
    assertSourceGeometry(
      container.transform[field],
      `container transform.${field}`,
    );
  }
  if (!sourceByNodeId) return;
  for (const child of flowChildren(children, patches)) {
    const source = sourceByNodeId.get(child.id);
    if (!source && hasComponent(child, 'componentSet')) {
      const transform = child.components.transform;
      assertSourceGeometry(transform.x, `${child.id} derived transform.x`);
      assertSourceGeometry(transform.y, `${child.id} derived transform.y`);
      assertSourceGeometry(
        transform.width,
        `${child.id} derived transform.width`,
        true,
      );
      assertSourceGeometry(
        transform.height,
        `${child.id} derived transform.height`,
        true,
      );
      assertSourceGeometry(
        transform.rotation,
        `${child.id} derived transform.rotation`,
      );
      continue;
    }
    if (!source?.size || !source.transform) {
      throw new FigImportError(
        'invalid-layout',
        `Invalid Figma Auto Layout child geometry for ${child.id}: size and transform are required`,
      );
    }
    assertSourceGeometry(source.size.x, `${child.id} size.x`, true);
    assertSourceGeometry(source.size.y, `${child.id} size.y`, true);
    for (const field of ['m00', 'm01', 'm02', 'm10', 'm11', 'm12'] as const) {
      assertSourceGeometry(
        source.transform[field],
        `${child.id} transform.${field}`,
      );
    }
  }
}

function hasMaterialStroke(source: NodeChange | undefined): boolean {
  if (!source) return false;
  const weights = expandSideValue(resolveFigmaStrokeWeight(source));
  return (
    (source.strokePaints?.some((paint) => {
      if (paint.visible === false || (paint.opacity ?? 1) <= 0) return false;
      if (paint.type === 'SOLID') return (paint.color?.a ?? 0) > 0;
      if (paint.type === 'IMAGE') return true;
      if (paint.type?.startsWith('GRADIENT_')) {
        return paint.stops?.some((stop) => stop.color.a > 0) ?? false;
      }
      return false;
    }) ??
      false) &&
    Object.values(weights).some(
      (weight) => Number.isFinite(weight) && weight > 0,
    )
  );
}

function mainReservation(
  child: BaseNode,
  horizontal: boolean,
): { readonly start: number; readonly size: number } {
  const reservation = resolveTransformedFlowReservation(
    child.components.transform,
  );
  return horizontal
    ? { start: reservation.x, size: reservation.width }
    : { start: reservation.y, size: reservation.height };
}

/** `SPACE_EVENLY` was the name of Figma's "space between" before it had both, and
 *  files still say it. Where the layers stand tells the two apart: only
 *  "between" puts the first one at the padding. */
function startsAtPadding(
  { direction, padding }: FlexLayout,
  flow: readonly BaseNode[],
): boolean {
  const horizontal = direction === 'horizontal';
  return (
    flow.length > 1 &&
    Math.abs(
      mainReservation(flow[0]!, horizontal).start -
        (horizontal ? padding.left : padding.top),
    ) < PLACE_TOLERANCE
  );
}

/** Source-specific Figma compatibility ends here, before current scene state. */
export function normalizeFigmaAutoLayout(
  input: FigmaAutoLayoutNormalizationInput,
  push?: PushWarning,
): NormalizedFigmaAutoLayout | null {
  if (input.kind === 'current-authored') {
    return { flexLayout: input.flexLayout, childLayoutPatches: new Map() };
  }

  const { nodeChange: source, children, sourceByNodeId } = input;
  const converted = convertLayout(source, push);
  if (!converted) return null;
  const layout: FlexLayout = {
    ...converted,
    sizing: { ...converted.sizing },
    alignment: { ...converted.alignment },
    distribution: { ...converted.distribution },
    padding: { ...converted.padding },
    counterAxis: { ...converted.counterAxis },
  };
  const patches = new Map<string, FlexItemLayout>();
  if (sourceByNodeId) {
    for (const child of children) {
      const childSource = sourceByNodeId.get(child.id);
      if (!childSource) continue;
      const item = convertLayoutChild(
        childSource,
        layout.direction,
        (feature, reason) => {
          // Positional child alignment is diagnosed once below after seeing
          // the whole sibling set, where we can distinguish a lossless lift
          // from a geometry-preserving mixed fallback.
          if (
            feature === 'Auto Layout child alignment' &&
            reason.includes('requires parent-level migration')
          ) {
            return;
          }
          push?.(feature, reason);
        },
      );
      if (item) patches.set(child.id, item);
    }
  }
  assertCompleteSourceGeometry(source, children, sourceByNodeId, patches);

  const isLegacy =
    source.stackJustify !== undefined &&
    source.stackPrimaryAlignItems === undefined &&
    source.primaryAxisAlignItems === undefined;
  const primaryDecode = decodeFigmaPrimaryFields(source).selected;
  if (
    layout.distribution.mode === 'evenly' &&
    startsAtPadding(layout, flowChildren(children, patches))
  )
    layout.distribution = { ...layout.distribution, mode: 'between' };
  let retainedSnapshot =
    primaryDecode !== null && primaryDecode.diagnostics.length > 0;
  if (retainedSnapshot) retainSnapshotAsAbsolute(layout, children, patches);

  if (sourceByNodeId) {
    const flow = flowChildren(children, patches);
    const sourceParentCross =
      source.counterAxisAlignItems ??
      source.stackCounterAlignItems ??
      source.stackAlign ??
      source.stackCounterAlign;
    if (sourceParentCross === 'STRETCH') {
      const crossAxis =
        layout.direction === 'horizontal' ? 'vertical' : 'horizontal';
      for (const child of flow) {
        const sourceChild = sourceByNodeId.get(child.id);
        const childAlignment =
          sourceChild?.layoutAlign ?? sourceChild?.stackChildAlignSelf;
        if (
          childAlignment !== undefined &&
          childAlignment !== 'AUTO' &&
          childAlignment !== 'INHERIT' &&
          childAlignment !== 'STRETCH'
        ) {
          continue;
        }
        const current = itemFor(child, patches);
        patches.set(child.id, {
          ...current,
          sizing: { ...current.sizing, [crossAxis]: 'fill' },
        });
      }
    }
    const positional = flow.map((child) =>
      decodeFigmaPositionalChildAlignment(
        sourceByNodeId.get(child.id)?.layoutAlign ??
          sourceByNodeId.get(child.id)?.stackChildAlignSelf,
      ),
    );
    if (positional.some((alignment) => alignment !== null)) {
      const first = positional[0] ?? null;
      const uniform =
        first !== null && positional.every((alignment) => alignment === first);
      if (uniform) {
        const crossAxis =
          layout.direction === 'horizontal' ? 'vertical' : 'horizontal';
        layout.alignment = { ...layout.alignment, [crossAxis]: first };
        push?.(
          'Auto Layout child alignment',
          'uniform deprecated positional child alignment was lifted to parent cross alignment',
        );
      } else {
        if (!retainedSnapshot) {
          retainSnapshotAsAbsolute(layout, children, patches);
          retainedSnapshot = true;
        }
        push?.(
          'Auto Layout child alignment',
          'mixed positional child alignment cannot be represented by current Flex; snapshot geometry was retained',
        );
      }
    }
  }

  if (isLegacy) {
    const strokesIncludedInLayout =
      source.strokesIncludedInLayout ?? source.bordersTakeSpace ?? false;
    const participatingPaint =
      strokesIncludedInLayout && hasMaterialStroke(source);
    const strokeWeight = expandSideValue(resolveFigmaStrokeWeight(source));
    if (
      participatingPaint &&
      (source.strokeAlign === 'CENTER' || source.strokeAlign === 'OUTSIDE')
    ) {
      const factor = source.strokeAlign === 'CENTER' ? 0.5 : 1;
      layout.padding = {
        top: layout.padding.top + strokeWeight.top * factor,
        right: layout.padding.right + strokeWeight.right * factor,
        bottom: layout.padding.bottom + strokeWeight.bottom * factor,
        left: layout.padding.left + strokeWeight.left * factor,
      };
      layout.strokesIncludedInLayout = false;
      push?.(
        'Auto Layout stroke',
        `legacy ${source.strokeAlign.toLowerCase()} stroke participation was materialized into padding; current layout treats that stroke as paint-only`,
      );
    }

    let insideStroke =
      participatingPaint && source.strokeAlign === 'INSIDE'
        ? strokeWeight
        : { top: 0, right: 0, bottom: 0, left: 0 };
    if (
      insideStroke.left + insideStroke.right > source.size!.x ||
      insideStroke.top + insideStroke.bottom > source.size!.y
    ) {
      layout.strokesIncludedInLayout = false;
      insideStroke = { top: 0, right: 0, bottom: 0, left: 0 };
      push?.(
        'Auto Layout stroke',
        'legacy included Inside stroke exceeded the snapshot frame; it was retained as paint-only to preserve border-box geometry',
      );
    }
    const [left, right] = reduceInsetsToFit(
      layout.padding.left,
      layout.padding.right,
      source.size!.x - insideStroke.left - insideStroke.right,
    );
    const [top, bottom] = reduceInsetsToFit(
      layout.padding.top,
      layout.padding.bottom,
      source.size!.y - insideStroke.top - insideStroke.bottom,
    );
    if (
      left !== layout.padding.left ||
      right !== layout.padding.right ||
      top !== layout.padding.top ||
      bottom !== layout.padding.bottom
    ) {
      layout.padding = { top, right, bottom, left };
      push?.(
        'Auto Layout padding',
        'legacy padding exceeded the snapshot frame; padding was reduced proportionally to preserve its border-box geometry',
      );
    }

    let flow = retainedSnapshot ? [] : flowChildren(children, patches);
    if (
      sourceByNodeId &&
      strokesIncludedInLayout &&
      flow.some((child) => {
        const childSource = sourceByNodeId.get(child.id);
        return (
          hasMaterialStroke(childSource) &&
          (childSource?.strokeAlign === 'CENTER' ||
            childSource?.strokeAlign === 'OUTSIDE')
        );
      })
    ) {
      retainSnapshotAsAbsolute(layout, children, patches);
      retainedSnapshot = true;
      flow = [];
      push?.(
        'Auto Layout stroke',
        'legacy child stroke participation cannot be represented by current flow sizing; snapshot geometry was retained',
      );
    }

    if (
      !retainedSnapshot &&
      layout.distribution.mode === 'between' &&
      flow.length === 1
    ) {
      const horizontal = layout.direction === 'horizontal';
      layout.sizing = {
        ...layout.sizing,
        [horizontal ? 'horizontal' : 'vertical']: 'fixed',
      };
      const reservation = mainReservation(flow[0]!, horizontal);
      const containerSize = horizontal ? source.size!.x : source.size!.y;
      const leading = horizontal ? layout.padding.left : layout.padding.top;
      const trailing = horizontal
        ? layout.padding.right
        : layout.padding.bottom;
      const expected =
        leading + (containerSize - leading - trailing - reservation.size) / 2;
      if (Math.abs(reservation.start - expected) < EPSILON) {
        layout.distribution = { ...layout.distribution, mode: 'around' };
      } else {
        retainSnapshotAsAbsolute(layout, children, patches);
        retainedSnapshot = true;
      }
      push?.(
        'Auto Layout distribution',
        retainedSnapshot
          ? 'lone legacy Between child could not be represented by a current distribution; snapshot geometry was retained'
          : 'lone legacy Between child was rewritten to current Around to preserve its snapshot placement',
      );
    } else if (
      !retainedSnapshot &&
      layout.distribution.mode === 'between' &&
      flow.length >= 2
    ) {
      const horizontal = layout.direction === 'horizontal';
      const reservations = flow.map((child) =>
        mainReservation(child, horizontal),
      );
      const gaps = reservations
        .slice(1)
        .map(
          (entry, index) =>
            entry.start -
            reservations[index]!.start -
            reservations[index]!.size,
        );
      const observed = gaps[0]!;
      if (observed < 0) {
        const leading = horizontal ? layout.padding.left : layout.padding.top;
        const representable =
          reservations.every((entry) =>
            Number.isFinite(entry.start + entry.size),
          ) &&
          Math.abs(reservations[0]!.start - leading) < EPSILON &&
          gaps.every((gap) => Math.abs(gap - observed) < EPSILON);
        if (representable) {
          layout.distribution = { mode: 'packed', gap: observed };
          push?.(
            'Auto Layout distribution',
            'legacy negative automatic gap was materialized as an explicit negative gap using transformed flow reservations',
          );
        } else {
          retainSnapshotAsAbsolute(layout, children, patches);
          retainedSnapshot = true;
          push?.(
            'Auto Layout distribution',
            'legacy overlapping automatic spacing was not representable by one current gap; snapshot geometry was retained',
          );
        }
      }
    }

    if (!retainedSnapshot) {
      const mainAxis = layout.direction;
      const fill = flow.filter(
        (child) => itemFor(child, patches).sizing[mainAxis] === 'fill',
      );
      if (fill.length > 1) {
        const horizontal = layout.direction === 'horizontal';
        // Fill shares space by equal content area inside padding only; an
        // Inside stroke never changes an item's outer share, so it cannot
        // break the legacy equal-outer sizes.
        const insets = fill.map((child) => {
          const box = resolveCurrentLayoutBox(child);
          if (!box) return 0;
          return horizontal
            ? box.padding.left + box.padding.right
            : box.padding.top + box.padding.bottom;
        });
        if (insets.some((value) => value !== insets[0])) {
          for (const child of fill) {
            const current = itemFor(child, patches);
            patches.set(child.id, {
              ...current,
              sizing: { ...current.sizing, [mainAxis]: 'fixed' },
            });
          }
          push?.(
            'Auto Layout Fill',
            'legacy equal-outer Fill children had unequal padding; their snapshot outer sizes were materialized as Fixed',
          );
        }
      }
    }
  }

  normalizeCurrentFlexConflicts(layout, children, patches, push);

  return { flexLayout: layout, childLayoutPatches: patches };
}

/**
 * The Auto Layout of an imported frame. One whose values this importer does not know, or that is
 * incomplete, never costs the file: the frame's layers stay where they stand.
 */
export function importFigmaAutoLayout(
  input: FigmaAutoLayoutNormalizationInput,
  push: PushWarning,
): NormalizedFigmaAutoLayout | null {
  try {
    return normalizeFigmaAutoLayout(input, push);
  } catch (error) {
    if (!(error instanceof FigImportError) || error.code !== 'invalid-layout')
      throw error;
    push(
      'Auto Layout',
      `${error.message}; snapshot geometry was retained as a regular frame`,
    );
    return null;
  }
}
