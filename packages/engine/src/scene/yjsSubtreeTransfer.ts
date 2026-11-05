import type * as Y from 'yjs';
import type { BaseNode } from '../nodes/types';
import type { SceneGraphLike } from './SceneGraphLike';
import {
  copyTextBodyCarrier,
  nodeTextBodyCarrier,
  type TextBodyCarrier,
} from './textBodyStore';

export interface TransferredYjsNode {
  readonly node: BaseNode;
  readonly body?: TextBodyCarrier;
}

/** Separate page maps retain a text body's own binary history, not a PM-JSON recreation. */
export function prepareYjsSubtreeTransfer(
  target: SceneGraphLike,
  source: SceneGraphLike,
  sourceNodes: Y.Map<Y.Map<unknown>>,
  id: string,
  parentId: string | null,
): readonly TransferredYjsNode[] {
  const subtree: TransferredYjsNode[] = [];
  const pending = [{ id, parentId }];
  while (pending.length) {
    const next = pending.pop()!;
    const node = source.getNode(next.id);
    if (!node) throw new Error(`Cannot transfer missing node "${next.id}"`);
    if (target.getNode(node.id))
      throw new Error(`Cannot transfer existing node "${node.id}"`);
    const body = nodeTextBodyCarrier(sourceNodes.get(node.id));
    subtree.push({
      node: { ...node, parentId: next.parentId },
      ...(body ? { body: copyTextBodyCarrier(body) } : {}),
    });
    const children = source.getChildIds(node.id);
    for (let at = children.length - 1; at >= 0; at--)
      pending.push({ id: children[at]!, parentId: node.id });
  }
  return subtree;
}
