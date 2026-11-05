export interface InsertedRevealNode {
  readonly nodeId: string;
  /** False when hiding this subtree would also hide pre-existing content. */
  readonly canHideSubtree: boolean;
  readonly children: readonly InsertedRevealNode[];
}
export interface PlannedInsertion {
  readonly nodeId: string;
  /** Items in the same step appear together; steps follow layer order. */
  readonly revealStep: number;
}

const MINIMUM_SEQUENTIAL_ITEMS = 3;
const MAXIMUM_SEQUENTIAL_ITEMS = 4;
/** Three child levels below an insertion root (depth zero), regardless of page nesting. */
export const MAX_INSERTED_REVEAL_DEPTH = 3;

type RevealMode = 'immediate' | 'sequential' | 'together';
function revealMode(count: number): RevealMode {
  if (count > MAXIMUM_SEQUENTIAL_ITEMS) return 'immediate';
  return count >= MINIMUM_SEQUENTIAL_ITEMS ? 'sequential' : 'together';
}

/** Depth-first presentation: finish each inserted subtree before its next sibling. */
export function planInsertedContent(roots: readonly InsertedRevealNode[]) {
  const items: PlannedInsertion[] = [];
  let nextStep = 0;
  const append = (ids: readonly string[]): number | undefined => {
    if (ids.length === 0) return undefined;
    const step = nextStep++;
    for (const nodeId of ids) items.push({ nodeId, revealStep: step });
    return step;
  };
  // Stop at the highest safe subtree so pre-existing content stays visible.
  const together = (
    nodes: readonly InsertedRevealNode[],
    depth: number,
    inheritedStep?: number,
  ) => {
    const ids: string[] = [];
    const collect = (node: InsertedRevealNode, level: number) => {
      if (node.canHideSubtree) ids.push(node.nodeId);
      else if (level < MAX_INSERTED_REVEAL_DEPTH)
        for (const child of node.children) collect(child, level + 1);
    };
    for (const node of nodes) collect(node, depth);
    if (inheritedStep === undefined) return append(ids);
    for (const nodeId of ids) items.push({ nodeId, revealStep: inheritedStep });
    return inheritedStep;
  };
  // Non-staggered descendants share their ancestor's reveal instead of adding delays.
  const visit = (
    node: InsertedRevealNode,
    depth: number,
    inheritedStep?: number,
  ) => {
    if (depth >= MAX_INSERTED_REVEAL_DEPTH || node.children.length === 0) {
      if (inheritedStep === undefined && node.canHideSubtree)
        append([node.nodeId]);
      return;
    }
    switch (revealMode(node.children.length)) {
      case 'immediate':
        together(node.children, depth + 1, inheritedStep);
        break;
      case 'sequential':
        for (const child of node.children) {
          const step = child.canHideSubtree
            ? append([child.nodeId])
            : undefined;
          visit(child, depth + 1, step ?? inheritedStep);
        }
        break;
      case 'together': {
        const step =
          inheritedStep ??
          append(
            node.children
              .filter((child) => child.canHideSubtree)
              .map((child) => child.nodeId),
          );
        for (const child of node.children)
          visit(child, depth + 1, child.canHideSubtree ? step : inheritedStep);
        break;
      }
    }
  };
  switch (revealMode(roots.length)) {
    case 'immediate':
      together(roots, 0);
      break;
    case 'sequential':
      for (const root of roots) {
        const step = root.canHideSubtree ? append([root.nodeId]) : undefined;
        visit(root, 0, step);
      }
      break;
    case 'together': {
      const step =
        roots.length > 1
          ? append(
              roots
                .filter((root) => root.canHideSubtree)
                .map((root) => root.nodeId),
            )
          : undefined;
      for (const root of roots)
        visit(root, 0, root.canHideSubtree ? step : undefined);
      break;
    }
  }
  return { items, sequential: nextStep > 1 };
}
