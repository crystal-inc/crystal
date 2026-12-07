import type { BaseNode } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';

/** Walk in authored order, keeping a cursor into each list of siblings. */
export function* walkSelectionSubtree(
  graph: SceneGraphLike,
  roots: readonly string[],
  enter: (node: BaseNode) => 'branch' | 'leaf' | 'skip',
): Generator<BaseNode | undefined> {
  const ancestors = [roots[Symbol.iterator]()];
  while (ancestors.length > 0) {
    const child = ancestors[ancestors.length - 1]!.next();
    if (child.done) {
      ancestors.pop();
      continue;
    }
    const node = graph.getNode(child.value);
    const scope = node ? enter(node) : 'skip';
    // Even an invisible/missing layer consumes budget.
    yield scope === 'skip' ? undefined : node;
    if (scope === 'branch')
      ancestors.push(graph.getChildIds(child.value)[Symbol.iterator]());
  }
}

/** Synchronous domain callers and tests consume the same work as the inspector. */
export function finishSelectionWork<T>(work: Iterator<void, T>): T {
  for (let step = work.next(); ; step = work.next()) {
    if (step.done) return step.value;
  }
}
