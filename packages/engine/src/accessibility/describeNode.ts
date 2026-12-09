import { hasComponent, type BaseNode } from '../nodes';
import { getAccessibilityConfig, getEditingConfig } from '../nodes/typeConfig';
import type { AccessibilityRuntimeState, AccessibleSceneNode } from './types';

export function describeAccessibleNode(
  node: BaseNode,
  runtime: AccessibilityRuntimeState,
): AccessibleSceneNode {
  const config = getAccessibilityConfig(node);

  return {
    id: node.id,
    parentId: node.parentId,
    name: node.name,
    role: config.role,
    // `exposure` is single-valued today ('when-visible'); this comparison is the
    // extension point for future 'always'/'never' modes, not a redundant guard.
    hidden:
      config.exposure === 'when-visible' && !node.components.appearance.visible,
    disabled: node.components.appearance.locked,
    selected: runtime.selected,
    editing: runtime.editing,
    textEditable: getEditingConfig(node).textEditable,
    clipsChildren:
      hasComponent(node, 'children') &&
      node.components.children.clipContent === true,
    localTransform: node.components.transform,
  };
}
