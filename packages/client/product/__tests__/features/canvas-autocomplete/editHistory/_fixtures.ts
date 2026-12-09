import type { CrystalAttrs, CrystalNode } from '@repo/crystal-format';
import type { NodeType } from '@repo/engine/nodes';

/** A `.crystal` node named after its id, with its box and any extra attributes. */
export function node(
  id: string,
  type: NodeType,
  parentId: string | null,
  box: { x: number; y: number; w: number; h: number },
  extra: CrystalAttrs = {},
  pageId = 'p1',
): CrystalNode {
  return {
    id,
    type,
    pageId,
    parentId,
    attrs: { name: id, ...box, ...extra },
    text: null,
  };
}
