import { sha256 } from '@repo/shared';
import { canonicalString } from '../model/canonical';
import type { CrystalNode, CrystalToken } from '../model/types';

/** Read an ordered subtree, preserving the root's proof when it moves. */
export function codeSyncNodeFingerprint(
  root: CrystalNode,
  childrenOf: (node: CrystalNode) => readonly CrystalNode[],
): string {
  const content: string[] = [];
  const stack = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    const children = childrenOf(node);
    const attrs = { ...node.attrs };
    if (node === root) {
      delete attrs.x;
      delete attrs.y;
    }
    content.push(
      sha256(canonicalString([node.type, attrs, node.text, children.length])),
    );
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]!);
  }
  return sha256('crystal-code-node-v1:' + content.join(''));
}

export function codeSyncTokenFingerprint(
  token: Pick<CrystalToken, 'type' | 'value'>,
): string {
  return sha256(
    canonicalString(['crystal-code-token-v1', token.type, token.value]),
  );
}
