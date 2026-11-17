import type { BaseNode } from '@repo/engine/nodes';

export function isCodeCanvasFrame(
  node: BaseNode | undefined | null,
): node is BaseNode {
  return (
    !!node &&
    node.type === 'frame' &&
    node.parentId === null &&
    !node.components.componentSet &&
    node.components.appearance.visible
  );
}
