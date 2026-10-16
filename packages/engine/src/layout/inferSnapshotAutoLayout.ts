import type { BaseNode } from '../nodes/types';
import { DEFAULT_FLEX_ITEM_LAYOUT, DEFAULT_FLEX_LAYOUT } from './defaults';
import {
  canonicalizeFlexState,
  createAuthoredFlexState,
  isCurrentFlexFlowChild,
  MAX_FLEX_ITEMS,
  resolveFlexLayout,
  resolveTransformedFlowReservation,
  type FlexAlignment,
  type FlexDirection,
  type FlexFlowReservation,
  type FlexGeometry,
  type FlexItemLayout,
  type FlexLayout,
} from './flex';

/** A proposal, never a geometry write. Paint order is preserved, including a reversed flow order. */
export interface SnapshotAutoLayout {
  readonly layout: FlexLayout;
  readonly items: ReadonlyMap<string, FlexItemLayout>;
  readonly flowIds: readonly string[];
  readonly childOrder: readonly string[];
}

const EPSILON = 1e-6;
const PROVENANCE = { surface: 'snapshot-inference', revision: '1' };
const ALIGNMENTS = ['start', 'center', 'end'] as const;

interface Entry {
  readonly node: BaseNode;
  readonly box: Readonly<FlexFlowReservation>;
}
interface Chain {
  readonly entry: Entry;
  readonly previous?: Chain;
  readonly length: number;
}

function key(value: number): number {
  return Math.round(value / EPSILON);
}
function mainStart(box: Readonly<FlexFlowReservation>, horizontal: boolean) {
  return horizontal ? box.x : box.y;
}
function mainSize(box: Readonly<FlexFlowReservation>, horizontal: boolean) {
  return horizontal ? box.width : box.height;
}
function crossAnchor(
  box: Readonly<FlexFlowReservation>,
  horizontal: boolean,
  alignment: FlexAlignment,
) {
  const start = horizontal ? box.y : box.x;
  const size = horizontal ? box.height : box.width;
  return (
    start + (alignment === 'center' ? size / 2 : alignment === 'end' ? size : 0)
  );
}

/** Bounded number of spacing hypotheses; never average or round source gaps. */
function gapCandidates(
  entries: readonly Entry[],
  horizontal: boolean,
  alignment: FlexAlignment,
): number[] {
  const previousByBand = new Map<number, Entry>();
  const gaps = new Map<number, { value: number; count: number }>();
  for (const entry of entries) {
    const band = key(crossAnchor(entry.box, horizontal, alignment));
    const previous = previousByBand.get(band);
    if (previous) {
      const value =
        mainStart(entry.box, horizontal) -
        mainStart(previous.box, horizontal) -
        mainSize(previous.box, horizontal);
      const gapKey = key(value);
      const existing = gaps.get(gapKey);
      if (existing) existing.count += 1;
      else gaps.set(gapKey, { value, count: 1 });
    }
    previousByBand.set(band, entry);
  }
  return [...gaps.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 3)
    .map((gap) => gap.value)
    .concat(0);
}

/** Longest regular chain in source order, with irregular siblings left absolute. */
function regularChain(
  entries: readonly Entry[],
  horizontal: boolean,
  alignment: FlexAlignment,
  gap: number,
): Entry[] {
  const tails = new Map<string, Chain>();
  let best: Chain | undefined;
  for (const entry of entries) {
    const band = key(crossAnchor(entry.box, horizontal, alignment));
    const start = mainStart(entry.box, horizontal);
    const previous = tails.get(`${band}:${key(start)}`);
    const chain: Chain = {
      entry,
      previous,
      length: (previous?.length ?? 0) + 1,
    };
    const endKey = `${band}:${key(start + mainSize(entry.box, horizontal) + gap)}`;
    if ((tails.get(endKey)?.length ?? 0) < chain.length)
      tails.set(endKey, chain);
    if (!best || chain.length > best.length) best = chain;
  }
  const result: Entry[] = [];
  while (best) {
    result.push(best.entry);
    best = best.previous;
  }
  return result.reverse();
}

function layoutFor(
  container: BaseNode,
  flow: readonly Entry[],
  direction: FlexDirection,
  crossAlignment: FlexAlignment,
  gap: number,
  wrap = false,
  counterGap = gap,
): FlexLayout {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const { box } of flow) {
    left = Math.min(left, box.x);
    top = Math.min(top, box.y);
    right = Math.max(right, box.x + box.width);
    bottom = Math.max(bottom, box.y + box.height);
  }
  const { width, height } = container.components.transform;
  return {
    ...DEFAULT_FLEX_LAYOUT,
    direction,
    sizing: { horizontal: 'fixed', vertical: 'fixed' },
    alignment:
      direction === 'horizontal'
        ? { horizontal: 'start', vertical: crossAlignment }
        : { horizontal: crossAlignment, vertical: 'start' },
    distribution: { mode: 'packed', gap },
    wrap,
    counterAxis: { mode: 'auto', gap: counterGap },
    padding: flow.length
      ? { left, top, right: width - right, bottom: height - bottom }
      : { left: 0, top: 0, right: 0, bottom: 0 },
    // Painted borders already exist in the snapshot; don't inset it a second time.
    strokesIncludedInLayout: false,
  };
}

function sameGeometry(
  left: Readonly<FlexGeometry>,
  right: Readonly<FlexGeometry>,
): boolean {
  return (
    (['x', 'y', 'width', 'height', 'rotation', 'skew'] as const).every(
      (field) => Math.abs((left[field] ?? 0) - (right[field] ?? 0)) <= EPSILON,
    ) && (left.flipHorizontal ?? false) === (right.flipHorizontal ?? false)
  );
}

function validated(
  container: BaseNode,
  children: readonly BaseNode[],
  layout: FlexLayout,
  flow: readonly Entry[],
): SnapshotAutoLayout | null {
  const flowIds = flow.map((entry) => entry.node.id);
  const flowSet = new Set(flowIds);
  const items = new Map(
    children.map((child) => [
      child.id,
      {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
        participation: flowSet.has(child.id)
          ? ('flow' as const)
          : ('absolute' as const),
        bounds: child.components.layoutChild?.bounds ?? {
          horizontal: {},
          vertical: {},
        },
      },
    ]),
  );
  const proposedContainer = {
    ...container,
    components: {
      ...container.components,
      children: { ...container.components.children!, flexLayout: layout },
    },
  };
  const proposedChildren = children.map((child) => ({
    ...child,
    components: { ...child.components, layoutChild: items.get(child.id)! },
  }));
  const authored = createAuthoredFlexState(
    proposedContainer,
    proposedChildren,
    PROVENANCE,
  );
  if (!authored) return null;
  const canonical = canonicalizeFlexState(authored);
  if (canonical.diagnostics.length || canonical.truncatedDiagnosticCount)
    return null;
  const resolved = resolveFlexLayout(canonical.state);
  if (
    resolved.diagnostics.length ||
    !sameGeometry(resolved.container, container.components.transform)
  )
    return null;
  for (const child of children) {
    const geometry = resolved.items.get(child.id);
    if (
      flowSet.has(child.id) &&
      (!geometry || !sameGeometry(geometry, child.components.transform))
    )
      return null;
  }
  return {
    layout,
    items,
    flowIds,
    childOrder: children.map((child) => child.id),
  };
}

/**
 * Infer editable Flex from a measured local snapshot, admitting only proposals
 * the real solver reproduces. Fixed boxes, subpixel gaps, asymmetric padding,
 * local transforms and paint order survive; incompatible children stay absolute.
 * A null result means no safe proposal (invalid geometry or solver limits).
 */
export function inferSnapshotAutoLayout(
  container: BaseNode,
  children: readonly BaseNode[],
  preferredDirection?: FlexDirection,
): SnapshotAutoLayout | null {
  if (!container.components.children || children.length > MAX_FLEX_ITEMS)
    return null;
  // Intrinsic text boxes depend on font measurements outside this pure seam.
  // Keep their resize/line-wrap mode, but do not let unverified metrics move
  // measured neighbours. Fixed text and fixed containing frames can flow.
  const entries = children
    .filter(
      (node) =>
        isCurrentFlexFlowChild(node) &&
        (!node.components.text || node.components.text.autoResize === 'fixed'),
    )
    .map((node) => ({
      node,
      box: resolveTransformedFlowReservation(node.components.transform),
    }));
  const candidates: {
    layout: FlexLayout;
    flow: readonly Entry[];
    children: readonly BaseNode[];
  }[] = [];
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const { box } of entries) {
    const x = box.x + box.width / 2,
      y = box.y + box.height / 2;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const directions: readonly FlexDirection[] = preferredDirection
    ? [preferredDirection]
    : maxY - minY > maxX - minX
      ? ['vertical', 'horizontal']
      : ['horizontal', 'vertical'];
  for (const reversed of [false, true]) {
    const orderedEntries = reversed ? [...entries].reverse() : entries;
    const orderedChildren = reversed ? [...children].reverse() : children;
    const add = (layout: FlexLayout, flow: readonly Entry[]) => {
      const candidate = {
        layout: {
          ...layout,
          stacking: reversed
            ? ('first-on-top' as const)
            : ('last-on-top' as const),
        },
        flow,
        children: orderedChildren,
      };
      // No later proposal can have more flow content. Generation order is
      // the stable tie breaker, so the first valid maximum is final.
      if (flow.length === entries.length) {
        return validated(
          container,
          orderedChildren,
          candidate.layout,
          flow,
        );
      }
      candidates.push(candidate);
      return null;
    };
    // Captures frequently flatten decoration into the same painter list as
    // grid tiles. Try a bounded set of equally sized tile populations as well.
    const bySize = new Map<string, Entry[]>();
    for (const entry of orderedEntries) {
      const size = `${key(entry.box.width)}:${key(entry.box.height)}`;
      const group = bySize.get(size) ?? [];
      group.push(entry);
      bySize.set(size, group);
    }
    const gridGroups = [
      orderedEntries,
      ...[...bySize.values()]
        .filter((group) => group.length > 2 && group.length < entries.length)
        .sort((a, b) => b.length - a.length)
        .slice(0, 3),
    ];
    for (const direction of directions) {
      const horizontal = direction === 'horizontal';
      for (const alignment of ALIGNMENTS) {
        for (const gap of gapCandidates(
          orderedEntries,
          horizontal,
          alignment,
        )) {
          const flow = regularChain(orderedEntries, horizontal, alignment, gap);
          const result = add(
            layoutFor(container, flow, direction, alignment, gap),
            flow,
          );
          if (result) return result;
        }
        if (!horizontal) continue;
        for (const group of gridGroups) {
          const bands = new Map<number, Entry[]>();
          for (const entry of group) {
            const band = key(crossAnchor(entry.box, true, alignment));
            const row = bands.get(band) ?? [];
            row.push(entry);
            bands.set(band, row);
          }
          const rows = [...bands.values()];
          if (rows.length <= 1 || !rows.some((row) => row.length > 1)) continue;
          const first = rows[0]!,
            second = rows[1]!;
          const counterGap =
            Math.min(...second.map((entry) => entry.box.y)) -
            Math.max(...first.map((entry) => entry.box.y + entry.box.height));
          for (const gap of gapCandidates(group, true, alignment)) {
            if (gap >= 0) {
              const result = add(
                layoutFor(
                  container,
                  group,
                  direction,
                  alignment,
                  gap,
                  true,
                  counterGap,
                ),
                group,
              );
              if (result) return result;
            }
          }
        }
      }
    }
  }
  // Stable preference: most editable flow content, then source axis/alignment.
  candidates.sort((a, b) => b.flow.length - a.flow.length);
  for (const candidate of candidates) {
    const result = validated(
      container,
      candidate.children,
      candidate.layout,
      candidate.flow,
    );
    if (result) return result;
  }
  return validated(
    container,
    children,
    layoutFor(container, [], preferredDirection ?? 'horizontal', 'start', 0),
    [],
  );
}
