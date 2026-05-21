import { hasComponent } from '../guards';
import type { BaseNode, NodeType } from '../types';
import {
  COMPONENT_CONFIG,
  COMPONENTS_WITH_VALIDATORS,
  INERT_COMPONENTS,
  PARENT_RESTRICTING_COMPONENTS,
} from './componentRegistry';
import { NODE_TYPE_CONFIG } from './typeRegistry';
import type {
  AutoLayoutConfig,
  CleanupConfig,
  ComponentSystemConfig,
  CreationConfig,
  DisplayConfig,
  EditingConfig,
  GeometryConfig,
  HitTestConfig,
  ParentingConfig,
  SelectionConfig,
  SelectionVisualState,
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

export function getComponentSystemConfig(node: BaseNode): ComponentSystemConfig {
  return NODE_TYPE_CONFIG[node.type].componentSystem;
}

export function getSelectionConfig(node: BaseNode): SelectionConfig {
  return NODE_TYPE_CONFIG[node.type].selection;
}

export function getCleanupConfig(node: BaseNode): CleanupConfig {
  return NODE_TYPE_CONFIG[node.type].cleanup;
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
 * Capability predicate: does this node type allow inline text editing?
 *
 * Reads `getEditingConfig(node).textEditable` — the canonical typeConfig flag.
 * Today only `'text'` returns true; other node types (rect, frame, …) are
 * false. Null-safe so call sites can pass `graph.getNode(id)` directly.
 *
 * This is a CAPABILITY check, not a runtime state check. Use this when
 * asking "can this node be text-edited?" — typically before triggering
 * `enterEditing`, or to gate UI affordances (double-click handlers, edit
 * action items). For "is this node currently being edited?", combine with
 * the editing-state lookup (see `isTextEditingActive` in scene/editingState).
 */
export function isTextEditable(node: BaseNode | null | undefined): boolean {
  return !!node && getEditingConfig(node).textEditable;
}

/**
 * High-level predicate: should the selection renderer SKIP drawing resize
 * handles for this node right now?
 *
 * Reads through `getSelectionConfig` and evaluates the optional
 * `hideHandles` callback against the supplied runtime state. Returns
 * `false` (show handles) when no callback is registered — so all node
 * types that don't set `hideHandles` keep their current behaviour with
 * no code changes in the renderer.
 *
 * Pattern mirrors `isTextEditable` — a thin adapter over the declarative
 * typeConfig so renderers never branch on `node.type` directly.
 */
export function shouldHideSelectionHandles(state: SelectionVisualState): boolean {
  const cfg = getSelectionConfig(state.node);
  return cfg.hideHandles?.(state) ?? false;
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
