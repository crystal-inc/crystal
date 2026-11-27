import type { WebImportLayerNode } from '@repo/api-contracts';

type Frame = Extract<WebImportLayerNode, { kind: 'frame' }>;

/** A box that may grow as the page grew: a plain, unturned frame painting no image. */
function growable(node: WebImportLayerNode): node is Frame {
  return (
    node.kind === 'frame' &&
    !node.rotation &&
    !node.fills.some((fill) => fill.type === 'image') &&
    !node.interaction?.scrollScene &&
    !node.interaction?.scrollContainer
  );
}

function holdsFixed(node: WebImportLayerNode): boolean {
  return (
    node.interaction?.position?.kind === 'fixed' ||
    (node.kind === 'frame' && node.children.some(holdsFixed))
  );
}

/**
 * Put the `travel` px a collapsed track gave up back below the story owner
 * `ownerKey` in an extracted tree, as the browser lays the page out with the
 * track restored: at every level from the owner up to `root`, what starts
 * below its bottom moves down, and the parent and what spans it grow. All or
 * nothing: answers false and leaves the tree as it was when a box that spans
 * it cannot grow, a level is turned, or a fixed layer would move.
 */
export function restoreScrollTravel(
  root: WebImportLayerNode,
  ownerKey: number,
  travel: number,
): boolean {
  const path: WebImportLayerNode[] = [];
  const find = (node: WebImportLayerNode): boolean => {
    path.push(node);
    if (node.interaction?.sourceKey === ownerKey) return true;
    if (node.kind === 'frame' && node.children.some(find)) return true;
    path.pop();
    return false;
  };
  if (!find(root) || path.length < 2) return false;
  const moves = new Set<WebImportLayerNode>();
  const grows = new Set<Frame>();
  // Everything at `parent`'s own `cut` and below it, but `skip`.
  const spread = (
    parent: Frame,
    skip: WebImportLayerNode | null,
    cut: number,
  ): boolean => {
    for (const child of parent.children) {
      if (child === skip) continue;
      const { y, height } = child.rect;
      if (y >= cut - 0.5) {
        if (holdsFixed(child)) return false;
        moves.add(child);
      } else if (y + height <= cut + 0.5) continue;
      else if (growable(child) && spread(child, null, cut - y))
        grows.add(child);
      else return false;
    }
    return true;
  };
  let chain = path.at(-1)!;
  let cut = chain.rect.y + chain.rect.height;
  let pageCut = cut;
  for (let index = path.length - 2; index >= 0; index -= 1) {
    const parent = path[index]!;
    if (chain.rotation || !growable(parent)) return false;
    if (cut > parent.rect.height + 0.5 || !spread(parent, chain, cut))
      return false;
    grows.add(parent);
    if (index > 0) pageCut += parent.rect.y;
    cut = parent.rect.y + parent.rect.height;
    chain = parent;
  }
  for (const node of moves) node.rect.y += travel;
  for (const node of grows) node.rect.height += travel;
  // A sticky header's container bottom is a document coordinate.
  const shift = (node: WebImportLayerNode): void => {
    const position = node.interaction?.position;
    if (
      position?.containerBottom !== undefined &&
      position.containerBottom > pageCut - 0.5
    )
      position.containerBottom += travel;
    if (node.kind === 'frame') node.children.forEach(shift);
  };
  shift(root);
  return true;
}
