export interface AutoLayoutInsertionItem {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface AutoLayoutVisualLine {
  readonly start: number;
  readonly items: readonly AutoLayoutInsertionItem[];
  readonly mainStart: number;
  readonly mainEnd: number;
  readonly crossStart: number;
  readonly crossEnd: number;
}

function distanceToBand(value: number, start: number, end: number): number {
  if (value < start) return start - value;
  if (value > end) return value - end;
  return 0;
}

/** Shared classification of already resolved flow reservation boxes. */
export function classifyAutoLayoutLines(
  items: readonly AutoLayoutInsertionItem[],
  direction: 'horizontal' | 'vertical',
  wrapped: boolean,
  lineItemCounts?: readonly number[],
): readonly AutoLayoutVisualLine[] {
  const horizontal = direction === 'horizontal';
  const mainStart = (item: AutoLayoutInsertionItem) =>
    horizontal ? item.x : item.y;
  const mainEnd = (item: AutoLayoutInsertionItem) =>
    mainStart(item) + (horizontal ? item.width : item.height);
  const crossStart = (item: AutoLayoutInsertionItem) =>
    horizontal ? item.y : item.x;
  const crossEnd = (item: AutoLayoutInsertionItem) =>
    crossStart(item) + (horizontal ? item.height : item.width);
  // Exact solver membership wins over the positional fallback: signed gaps can
  // make distinct rows coincide, or make one aligned row appear to reset X/Y.
  const counts =
    lineItemCounts?.every((count) => Number.isInteger(count) && count > 0) &&
    lineItemCounts.reduce((sum, count) => sum + count, 0) === items.length
      ? lineItemCounts
      : undefined;
  const result: AutoLayoutVisualLine[] = [];
  let current: AutoLayoutInsertionItem[] = [];
  let start = 0;
  const flush = () => {
    if (current.length === 0) return;
    result.push({
      start,
      items: current,
      mainStart: Math.min(...current.map(mainStart)),
      mainEnd: Math.max(...current.map(mainEnd)),
      crossStart: Math.min(...current.map(crossStart)),
      crossEnd: Math.max(...current.map(crossEnd)),
    });
  };
  for (const item of items) {
    const previous = current.at(-1);
    const itemMain = item.x;
    const previousMain = previous ? previous.x : null;
    // A wrapped row starts when structural flow order stops advancing on the
    // main axis and moves on the cross axis. Checking both axes distinguishes
    // equal-x one-item rows from signed main-axis overlap on the same row.
    if (
      wrapped &&
      horizontal &&
      (counts
        ? current.length === counts[result.length]
        : previous &&
          previousMain !== null &&
          itemMain <= previousMain &&
          item.y !== previous.y)
    ) {
      flush();
      start += current.length;
      current = [];
    }
    current.push(item);
  }
  flush();
  return result;
}

/** A flow slot plus the visual line that chose it. At a Wrap boundary the
 * flat index alone cannot tell the end of row k from the start of row k+1. */
export interface AutoLayoutInsertionSlot {
  readonly index: number;
  readonly line: number;
}

const REORDER_TRAVEL_FRACTION = 0.4;

/** Reorder one contiguous run in a single line. Distances are measured from
 * the original arrangement so live reflow cannot move a boundary mid-drag. */
export function resolveAutoLayoutReorderSlot(
  items: readonly AutoLayoutInsertionItem[],
  carried: ReadonlySet<string>,
  direction: 'horizontal' | 'vertical',
  delta: number,
): number | null {
  const first = items.findIndex(({ id }) => carried.has(id));
  if (first < 0 || !Number.isFinite(delta)) return null;
  const rest = items.filter(({ id }) => !carried.has(id));
  const runLength = items.length - rest.length;
  if (items.slice(first, first + runLength).some(({ id }) => !carried.has(id)))
    return null;
  if (rest.length === 0) return 0;
  const start = (item: AutoLayoutInsertionItem) =>
    direction === 'horizontal' ? item.x : item.y;
  const size = (item: AutoLayoutInsertionItem) =>
    direction === 'horizontal' ? item.width : item.height;
  // The solved line already reflects packed gaps or automatic distribution.
  const gap = start(items[1]!) - start(items[0]!) - size(items[0]!);
  const steps = rest.map((item) => size(item) + gap);
  // When overlap makes slots coincide or reverse, keep the spatial pick rule.
  if (steps.some((step) => !Number.isFinite(step) || step <= 0)) return null;
  const directionStep = delta < 0 ? -1 : 1;
  const travel = Math.abs(delta);
  let slot = first;
  let passed = 0;
  for (
    let index = directionStep < 0 ? first - 1 : first;
    index >= 0 && index < steps.length;
    index += directionStep
  ) {
    const step = steps[index]!;
    if (travel < passed + REORDER_TRAVEL_FRACTION * step) break;
    slot += directionStep;
    passed += step;
  }
  return slot;
}

/**
 * Public gesture policy for an Auto Layout drop slot. Wrapped
 * layouts choose a visual line first, then a midpoint within that line; an
 * unwrapped layout retains the ordinary flat midpoint rule.
 */
export function resolveAutoLayoutInsertionSlot(
  items: readonly AutoLayoutInsertionItem[],
  localX: number,
  localY: number,
  direction: 'horizontal' | 'vertical',
  wrapped: boolean,
  lineItemCounts?: readonly number[],
): AutoLayoutInsertionSlot {
  const main = direction === 'horizontal' ? localX : localY;
  const cross = direction === 'horizontal' ? localY : localX;
  const mainStart = (item: AutoLayoutInsertionItem) =>
    direction === 'horizontal' ? item.x : item.y;
  const mainSize = (item: AutoLayoutInsertionItem) =>
    direction === 'horizontal' ? item.width : item.height;
  // Current contract supports wrapping only in the horizontal direction.
  if (!wrapped || direction === 'vertical') {
    const index = items.findIndex(
      (item) => main < mainStart(item) + mainSize(item) / 2,
    );
    return { index: index === -1 ? items.length : index, line: 0 };
  }
  if (items.length === 0) return { index: 0, line: 0 };

  const lines = classifyAutoLayoutLines(
    items,
    direction,
    wrapped,
    lineItemCounts,
  );
  // Nearest line by cross-axis distance; an exact tie keeps the earlier line.
  let lineIndex = 0;
  let lineDistance = Infinity;
  for (const [index, candidate] of lines.entries()) {
    const distance = distanceToBand(
      cross,
      candidate.crossStart,
      candidate.crossEnd,
    );
    if (distance < lineDistance) {
      lineIndex = index;
      lineDistance = distance;
    }
  }
  const line = lines[lineIndex]!;
  const withinLine = line.items.findIndex(
    (item) => main < mainStart(item) + mainSize(item) / 2,
  );
  return {
    index: line.start + (withinLine === -1 ? line.items.length : withinLine),
    line: lineIndex,
  };
}

/** The slot directly before flow item `index`, on that item's own line: where
 * an item already placed in the order reads as inserted, even at a Wrap start. */
export function autoLayoutSlotBefore(
  lines: readonly AutoLayoutVisualLine[],
  index: number,
): AutoLayoutInsertionSlot {
  const line = lines.findIndex(
    ({ start, items }) => index >= start && index < start + items.length,
  );
  return { index, line: line === -1 ? Math.max(0, lines.length - 1) : line };
}

/**
 * Translate a slot among visible flow children into the full structural child
 * order. Excluded siblings retain their slots: insertion occurs immediately
 * before the next flow child, immediately after the last one, or at the end
 * when the parent currently has no flow children.
 */
export function resolveAutoLayoutStructuralIndex(
  structuralIds: readonly string[],
  flowIds: readonly string[],
  flowSlot: number,
): number {
  if (flowIds.length === 0) return structuralIds.length;
  const slot = Math.max(0, Math.min(flowSlot, flowIds.length));
  const before = slot < flowIds.length;
  const anchor = flowIds[before ? slot : slot - 1]!;
  const index = structuralIds.indexOf(anchor);
  if (index >= 0) return before ? index : index + 1;

  // The chosen sibling can disappear before a queued creation is admitted.
  // Insert before the next surviving flow child, or after the last survivor.
  const positions = new Map(structuralIds.map((id, i) => [id, i]));
  for (let i = slot + 1; i < flowIds.length; i++) {
    const next = positions.get(flowIds[i]!);
    if (next !== undefined) return next;
  }
  for (let i = slot - 1; i >= 0; i--) {
    const previous = positions.get(flowIds[i]!);
    if (previous !== undefined) return previous + 1;
  }
  return structuralIds.length;
}
