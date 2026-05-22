import { hasComponent } from '../guards';
import type { BaseNode, NodeType } from '../types';
import type { SceneGraphLike } from '../../scene/SceneGraphLike';
import {
  COMPONENT_CONFIG,
  COMPONENTS_SUPPRESSING_HOVER_OVERRIDE,
  COMPONENTS_WITH_HOVER_OVERRIDE,
  COMPONENTS_WITH_VALIDATORS,
  INERT_COMPONENTS,
  PARENT_RESTRICTING_COMPONENTS,
} from './componentRegistry';
import { NODE_TYPE_CONFIG } from './typeRegistry';
import type {
  AutoLayoutConfig,
  ComponentSystemConfig,
  CreationConfig,
  DisplayConfig,
  EditingConfig,
  GeometryConfig,
  HitTestConfig,
  ParentingConfig,
} from './types';

// ── NodeTypeConfig accessors ────────────────────────────────────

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

export function getAutoLayoutConfigByType(type: NodeType): AutoLayoutConfig {
  return NODE_TYPE_CONFIG[type].autoLayout;
}

export function getCreationConfigByType(type: NodeType): CreationConfig {
  return NODE_TYPE_CONFIG[type].creation;
}

export function getEditingConfig(node: BaseNode): EditingConfig {
  return NODE_TYPE_CONFIG[node.type].editing;
}

export function getEditingConfigByType(type: NodeType): EditingConfig {
  return NODE_TYPE_CONFIG[type].editing;
}

export function getParentingConfigByType(type: NodeType): ParentingConfig {
  return NODE_TYPE_CONFIG[type].parenting;
}

/**
 * Resolve the effective hover behavior for a specific node in a specific
 * graph, applying overrides that depend on graph state, position, or
 * component flags:
 *
 * - Component-anchored overrides (`COMPONENT_CONFIG[*].hoverBehaviorOverride`)
 *   force the result when present (e.g. `instance` → `'body'`,
 *   `component` → `'body'`). A sibling `suppressesHoverOverride` flag
 *   (carried by `componentSet`) carves out the componentSet root so it falls
 *   through to the type-config rule instead.
 * - Otherwise, use `getParentingConfig(node).hoverBehavior`:
 *     - `'body'`        → always body.
 *     - `'label-only'`  → always label (sections at any depth).
 *     - `'body-when-empty'` (frames):
 *         - no children          → body (empty container, leaf-like).
 *         - top-level + children → label-only (outermost container body acts
 *           as workspace background — users select via the name label).
 *         - nested + children    → body (nested frames are drilled into via
 *           their body, mirroring step-by-step navigation through scope).
 *
 * Returns either `'body'` (hover on cursor anywhere inside the node) or
 * `'label-only'` (hover only when the cursor is on the name label above the
 * bounding box; body is "see-through" for hover).
 */
export function getHoverBehavior(
  graph: SceneGraphLike,
  node: BaseNode,
): 'body' | 'label-only' {
  let overrideSuppressed = false;
  for (const key of COMPONENTS_SUPPRESSING_HOVER_OVERRIDE) {
    if (hasComponent(node, key)) { overrideSuppressed = true; break; }
  }
  if (!overrideSuppressed) {
    for (const key of COMPONENTS_WITH_HOVER_OVERRIDE) {
      if (hasComponent(node, key)) {
        return COMPONENT_CONFIG[key].hoverBehaviorOverride!;
      }
    }
  }

  const cfg = getParentingConfig(node).hoverBehavior;
  if (cfg === 'body') return 'body';
  if (cfg === 'label-only') return 'label-only';
  // 'body-when-empty'
  if (graph.getChildIds(node.id).length === 0) return 'body';
  return node.parentId === null ? 'label-only' : 'body';
}

export function getComponentSystemConfig(node: BaseNode): ComponentSystemConfig {
  return NODE_TYPE_CONFIG[node.type].componentSystem;
}

export function getDisplayConfig(node: BaseNode): DisplayConfig {
  return NODE_TYPE_CONFIG[node.type].display;
}

// ── Derived predicates ──────────────────────────────────────────

export function isInertContainer(node: BaseNode): boolean {
  for (const key of INERT_COMPONENTS) {
    if (hasComponent(node, key)) return true;
  }
  return false;
}

/**
 * Convenience wrapper around `canAcceptChild` that wires the graph as the
 * source of ancestor + descendant getters. Prefer this over `canAcceptChild`
 * whenever you have a graph in scope — it ensures cycle-prevention and other
 * relational validators run correctly. Plain `canAcceptChild` is for callers
 * that intentionally skip relational checks (rare).
 */
export function canAcceptChildInGraph(
  graph: { getAncestors(id: string): BaseNode[]; getDescendants(id: string): BaseNode[] },
  parent: BaseNode,
  child: BaseNode,
): boolean {
  return canAcceptChild(
    parent,
    child,
    () => graph.getAncestors(parent.id),
    (id) => graph.getDescendants(id),
  );
}

export function canAcceptChild(
  parent: BaseNode,
  child: BaseNode,
  getAncestors?: () => BaseNode[],
  getDescendants?: (id: string) => BaseNode[],
): boolean {
  // 1. Type-static rules (NodeTypeConfig)
  const parentP = getParentingConfig(parent);
  const childP = getParentingConfig(child);
  if (!parentP.acceptsChildren) return false;
  if (childP.rootOnly) return false;
  const allowed = childP.allowedParentTypes;
  if (allowed !== null && !allowed.includes(parent.type)) return false;

  // 2. Parent-side component flags (acceptsChildren: 'none' = read-only)
  for (const key of PARENT_RESTRICTING_COMPONENTS) {
    if (hasComponent(parent, key)) return false;
  }

  // 3. Component-anchored validators (insertion rules + relational checks)
  for (const key of COMPONENTS_WITH_VALIDATORS) {
    if (COMPONENT_CONFIG[key].validate!({ parent, child, getAncestors, getDescendants })) {
      return false;
    }
  }
  return true;
}
