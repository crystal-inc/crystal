/**
 * Visit a scene forest in sibling order without putting its depth on the JS
 * call stack. The visitor returns the children to enter. An optional exit
 * callback runs once all of a node's descendants have been visited.
 */
export function visitSceneHierarchy<T>(
  roots: Iterable<T>,
  enter: (node: T, parent: T | undefined) => Iterable<T> | void,
  exit?: (node: T) => void,
): void {
  const inOrder = (nodes: Iterable<T>): readonly T[] =>
    Array.isArray(nodes) ? nodes : Array.from(nodes);
  const levels: { nodes: readonly T[]; index: number; parent?: T }[] = [
    { nodes: inOrder(roots), index: 0 },
  ];
  while (levels.length) {
    const level = levels[levels.length - 1]!;
    if (level.index === level.nodes.length) {
      levels.pop();
      if (level.parent !== undefined) exit?.(level.parent);
      continue;
    }
    const node = level.nodes[level.index++]!;
    const next = enter(node, level.parent);
    const children = next && inOrder(next);
    if (children?.length)
      levels.push({ nodes: children, index: 0, parent: node });
    else exit?.(node);
  }
}
