/** Neutral hand-off between a transform gesture and the stateful constraint pass. */
type Size = { width: number; height: number };

type Mark = { size: Size; token: number };
const committedSizes = new WeakMap<object, Map<string, Mark>>();
let nextToken = 1;

export function markConstraintSizesCommitted(
  graph: object,
  sizes: ReadonlyMap<string, Size>,
): void {
  const pending = committedSizes.get(graph) ?? new Map<string, Mark>();
  for (const [id, size] of sizes) pending.set(id, { size, token: nextToken++ });
  committedSizes.set(graph, pending);
}

export function committedConstraintSizeToken(
  graph: object,
  frameId: string,
  current: Size,
): number | undefined {
  const mark = committedSizes.get(graph)?.get(frameId);
  if (
    !mark ||
    mark.size.width !== current.width ||
    mark.size.height !== current.height
  ) {
    return undefined;
  }
  return mark.token;
}
