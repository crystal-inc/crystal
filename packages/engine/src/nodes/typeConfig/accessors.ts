import { hasComponent } from '../guards';
import type { BaseNode, NodeComponents, NodeType } from '../types';
import type { SceneGraphLike } from '../../scene/SceneGraphLike';
import {
  AUTO_FITTING_COMPONENTS,
  COMPONENT_CONFIG,
  COMPONENTS_SUPPRESSING_HOVER_OVERRIDE,
  COMPONENTS_WITH_HOVER_OVERRIDE,
  COMPONENTS_WITH_VALIDATORS,
  INERT_COMPONENTS,
  PARENT_RESTRICTING_COMPONENTS,
} from './componentRegistry';
import { NODE_TYPE_CONFIG } from './typeRegistry';
import type {
  AccessibilityConfig,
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

export function getAccessibilityConfig(node: BaseNode): AccessibilityConfig {
  return NODE_TYPE_CONFIG[node.type].accessibility;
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

/**
 * Should this node's transform always snap to whole pixels on commit, even
 * when the user's pixel-grid preference is off? True for container types
 * (frame, section) so they stay pixel-aligned regardless of the toggle.
 * Reads `getGeometryConfig(node).alwaysPixelSnaps` — never branch on
 * `node.type` in the caller.
 */
export function shouldAlwaysPixelSnap(node: BaseNode): boolean {
  return NODE_TYPE_CONFIG[node.type].geometry.alwaysPixelSnaps;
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

/**
 * May a node of `type` carry the `component` component at all? The
 * component-anchored counterpart of `canAcceptChild`: `canAcceptChild` answers
 * WHERE a node may live, this answers WHAT a node may hold.
 *
 * The single source of truth for callers that validate a components bag they
 * did not build themselves (importers, deserializers, generated-candidate
 * batches). `getNodeDefaults(type)` only says which components the engine
 * ATTACHES by default; this says which ones the type SUPPORTS.
 */
export function canNodeTypeCarryComponent(
  type: NodeType,
  component: keyof NodeComponents,
): boolean {
  const allowed = COMPONENT_CONFIG[component].allowedNodeTypes;
  return allowed === null || allowed.includes(type);
}

export function isInertContainer(node: BaseNode): boolean {
  for (const key of INERT_COMPONENTS) {
    if (hasComponent(node, key)) return true;
  }
  return false;
}

/**
 * Does this node continuously refit its bounds to the union of its children?
 *
 * ORs the two config surfaces that can carry the flag:
 *  - `getParentingConfig(node).autoFitsToChildren` — node-type level (group).
 *  - any component on the node whose `COMPONENT_CONFIG` sets
 *    `autoFitsToChildren` (componentSet — a frame-typed node with the marker).
 *
 * Mirrors `isInertContainer`. The renderer's scene-geometry projection reads
 * this single predicate for every auto-fitting container.
 */
export function isAutoFittingContainer(node: BaseNode): boolean {
  if (getParentingConfig(node).autoFitsToChildren) return true;
  for (const key of AUTO_FITTING_COMPONENTS) {
    if (hasComponent(node, key)) return true;
  }
  return false;
}

/**
 * The inset (world-units) an auto-fitting container leaves around its
 * children's union when it refits. The numeric twin of
 * `isAutoFittingContainer`: where that ORs the two config surfaces, this MAXes
 * their padding values —
 *  - `getParentingConfig(node).autoFitPadding` — node-type level (group: 0).
 *  - any auto-fitting component on the node whose `COMPONENT_CONFIG` sets a
 *    non-zero `autoFitPadding` (componentSet: 20 — a frame-typed node with the
 *    marker).
 *
 * Yields 20 for a componentSet-flagged frame (max of frame's 0 + componentSet's
 * 20) and 0 for a group. The scene geometry auto-fit stage reads this instead of
 * the former `hasComponent(node,'componentSet') ? COMPONENT_SET_PADDING : 0`
 * hardcode. Only meaningful for auto-fitting nodes (the caller gates on
 * `isAutoFittingContainer` first).
 */
export function getAutoFitPadding(node: BaseNode): number {
  let pad = getParentingConfig(node).autoFitPadding;
  for (const key of AUTO_FITTING_COMPONENTS) {
    if (hasComponent(node, key)) {
      pad = Math.max(pad, COMPONENT_CONFIG[key].autoFitPadding);
    }
  }
  return pad;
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

/**
 * Whether a parent is capable of accepting any child at all. This is
 * intentionally parent-only: child type and graph-relational constraints are
 * evaluated by `canAcceptChild` once a concrete child exists.
 */
export function canParentAcceptAnyChild(parent: BaseNode): boolean {
  if (!getParentingConfig(parent).acceptsChildren) return false;
  for (const key of PARENT_RESTRICTING_COMPONENTS) {
    if (hasComponent(parent, key)) return false;
  }
  return true;
}

export function canAcceptChild(
  parent: BaseNode,
  child: BaseNode,
  getAncestors?: () => BaseNode[],
  getDescendants?: (id: string) => BaseNode[],
): boolean {
  // 1. Type-static rules (NodeTypeConfig)
  const childP = getParentingConfig(child);
  if (!canParentAcceptAnyChild(parent)) return false;
  if (childP.rootOnly) return false;
  const allowed = childP.allowedParentTypes;
  if (allowed !== null && !allowed.includes(parent.type)) return false;

  // 2. Component-anchored validators (insertion rules + relational checks)
  for (const key of COMPONENTS_WITH_VALIDATORS) {
    if (COMPONENT_CONFIG[key].validate!({ parent, child, getAncestors, getDescendants })) {
      return false;
    }
  }
  return true;
}
