import type { SvgSceneWalkBudget } from './walkSafety';

export interface MarkupTreeNode<Node> {
  readonly key: string;
  readonly node: Node;
  /** Kept lazy so adapting a deeply nested scene never recurses on the JS stack. */
  readonly children: () => readonly MarkupTreeNode<Node>[];
}

export interface MarkupTreeParts {
  readonly prefix: string;
  readonly suffix: string;
  readonly visible: boolean;
}

/** Iteratively emit prefix → children → suffix for arbitrarily deep trees. */
export function emitMarkupTree<Node>(
  roots: readonly MarkupTreeNode<Node>[],
  parts: ReadonlyMap<string, MarkupTreeParts>,
  budget?: SvgSceneWalkBudget,
): string {
  const tokens: string[] = [];
  budget?.allocate(roots.length);
  const output: Array<
    | { readonly kind: 'node'; readonly node: MarkupTreeNode<Node> }
    | { readonly kind: 'token'; readonly value: string }
  > = roots
    .map(
      (
        node,
      ): { readonly kind: 'node'; readonly node: MarkupTreeNode<Node> } => ({
        kind: 'node',
        node,
      }),
    )
    .reverse();

  while (output.length > 0) {
    const item = output.pop()!;
    if (item.kind === 'token') {
      tokens.push(item.value);
      continue;
    }
    budget?.visit();
    const nodeParts = parts.get(item.node.key);
    if (!nodeParts?.visible) continue;
    if (nodeParts.suffix)
      output.push({ kind: 'token', value: nodeParts.suffix });
    const children = item.node.children();
    for (let index = children.length - 1; index >= 0; index -= 1) {
      output.push({ kind: 'node', node: children[index]! });
    }
    if (nodeParts.prefix)
      output.push({ kind: 'token', value: nodeParts.prefix });
  }

  return tokens.join('');
}
