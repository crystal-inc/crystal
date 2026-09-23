export interface AutoLayoutInsertionItem {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface VisualLine {
  readonly start: number;
  readonly items: readonly AutoLayoutInsertionItem[];
  readonly top: number;
  readonly bottom: number;
}

function distanceToBand(value: number, start: number, end: number): number {
  if (value < start) return start - value;
  if (value > end) return value - end;
  return 0;
}

function visualLines(
  items: readonly AutoLayoutInsertionItem[],
): readonly VisualLine[] {
  const result: VisualLine[] = [];
  let current: AutoLayoutInsertionItem[] = [];
  let start = 0;
  const flush = () => {
    if (current.length === 0) return;
    result.push({
      start,
      items: current,
      top: Math.min(...current.map((item) => item.y)),
      bottom: Math.max(...current.map((item) => item.y + item.height)),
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
      previous &&
      previousMain !== null &&
      itemMain <= previousMain &&
      item.y !== previous.y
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

/**
 * Public gesture policy for an Auto Layout drop slot. Wrapped
 * layouts choose a visual line first, then a midpoint within that line; an
 * unwrapped layout retains the ordinary flat midpoint rule.
 */
export function resolveAutoLayoutInsertionIndex(
  items: readonly AutoLayoutInsertionItem[],
  localX: number,
  localY: number,
  direction: 'horizontal' | 'vertical',
  wrapped: boolean,
): number {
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
    return index === -1 ? items.length : index;
  }
  if (items.length === 0) return 0;

  const lines = visualLines(items);
  const line = lines.reduce((nearest, candidate) => {
    const nearestDistance = distanceToBand(cross, nearest.top, nearest.bottom);
    const candidateDistance = distanceToBand(
      cross,
      candidate.top,
      candidate.bottom,
    );
    return candidateDistance < nearestDistance ? candidate : nearest;
  });
  const withinLine = line.items.findIndex(
    (item) => main < mainStart(item) + mainSize(item) / 2,
  );
  return line.start + (withinLine === -1 ? line.items.length : withinLine);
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
  const nextFlowId = flowIds[slot];
  if (nextFlowId !== undefined) {
    const nextIndex = structuralIds.indexOf(nextFlowId);
    return nextIndex === -1 ? structuralIds.length : nextIndex;
  }
  const lastIndex = structuralIds.indexOf(flowIds[flowIds.length - 1]!);
  return lastIndex === -1 ? structuralIds.length : lastIndex + 1;
}
