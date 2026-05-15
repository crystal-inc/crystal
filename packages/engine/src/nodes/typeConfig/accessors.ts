import { hasComponent } from '../guards';
import type { BaseNode, NodeComponents, NodeType } from '../types';
import { CHILD_RULES } from './childRules';
import {
  COMPONENT_CONFIG,
  INERT_COMPONENTS,
  PARENT_RESTRICTING_COMPONENTS,
  PARENT_REQUIRING_COMPONENTS,
} from './componentRegistry';
import { NODE_TYPE_CONFIG } from './typeRegistry';
import type {
  AutoLayoutConfig,
  ComponentConfig,
  CreationConfig,
  EditingConfig,
  GeometryConfig,
  HitTestConfig,
  NodeTypeConfig,
  ParentingConfig,
} from './types';

// ── NodeTypeConfig accessors ────────────────────────────────────

export function getNodeConfig(node: BaseNode): NodeTypeConfig {
  return NODE_TYPE_CONFIG[node.type];
}

export function getNodeConfigByType(type: NodeType): NodeTypeConfig {
  return NODE_TYPE_CONFIG[type];
}

export function getHitTestConfig(node: BaseNode): HitTestConfig {
  return NODE_TYPE_CONFIG[node.type].hitTest;
}

export function getParentingConfig(node: BaseNode): ParentingConfig {
  return NODE_TYPE_CONFIG[node.type].parenting;
}

export function getGeometryConfig(node: BaseNode): GeometryConfig {
  return NODE_TYPE_CONFIG[node.type].geometry;
}

export function getAutoLayoutConfig(node: BaseNode): AutoLayoutConfig {
  return NODE_TYPE_CONFIG[node.type].autoLayout;
}

export function getCreationConfig(type: NodeType): CreationConfig {
  return NODE_TYPE_CONFIG[type].creation;
}

export function getEditingConfig(node: BaseNode): EditingConfig {
  return NODE_TYPE_CONFIG[node.type].editing;
}

export function getEditingConfigByType(type: NodeType): EditingConfig {
  return NODE_TYPE_CONFIG[type].editing;
}

// ── ComponentConfig accessor ───────────────────────────────────

export function getComponentConfig(key: keyof NodeComponents): ComponentConfig {
  return COMPONENT_CONFIG[key];
}

// ── Derived predicates ──────────────────────────────────────────

export function isInertContainer(node: BaseNode): boolean {
  for (const key of INERT_COMPONENTS) {
    if (hasComponent(node, key)) return true;
  }
  return false;
}

export function canAcceptChild(
  parent: BaseNode,
  child: BaseNode,
  getAncestors?: () => BaseNode[],
  getDescendants?: (id: string) => BaseNode[],
): boolean {
  // 1. Type-static rules (NodeTypeConfig)
  if (!getParentingConfig(parent).acceptsChildren) return false;
  if (getParentingConfig(child).rootOnly) return false;

  // 2. Parent-side component rules (inertContainer, acceptsChildren)
  for (const key of PARENT_RESTRICTING_COMPONENTS) {
    if (!hasComponent(parent, key)) continue;
    const cc = COMPONENT_CONFIG[key];
    if (cc.acceptsChildren === 'none') return false;
    if (cc.acceptsChildren === 'own-variants' && child.parentId !== parent.id) return false;
  }

  // 3. Child-side component rules (requiresParent + skipIfSelfHas exception)
  for (const key of PARENT_REQUIRING_COMPONENTS) {
    if (!hasComponent(child, key)) continue;
    const req = COMPONENT_CONFIG[key].requiresParent!;
    const exceptionApplies = !!req.skipIfSelfHas && hasComponent(child, req.skipIfSelfHas);
    if (!exceptionApplies && !hasComponent(parent, req.hasComponent)) return false;
  }

  // 4. Relational rules (cycle prevention — walks graph)
  return !CHILD_RULES.some((r) => r.block({ parent, child, getAncestors, getDescendants }));
}
