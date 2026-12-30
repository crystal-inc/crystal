import { hasComponent } from '../guards';
import type { BaseNode, NodeComponents, NodeType } from '../types';
import type { PageComponentSources } from '../../scene/ComponentIndexReader';
import type { SceneGraphLike } from '../../scene/SceneGraphLike';
import {
  AUTO_FITTING_COMPONENTS,
  COMPONENT_CONFIG,
  COMPONENTS_WITHOUT_CHILD_CONSTRAINTS,
  COMPONENTS_SUPPRESSING_HOVER_OVERRIDE,
  COMPONENTS_WITH_HOVER_OVERRIDE,
  COMPONENTS_WITH_VALIDATORS,
  INERT_COMPONENTS,
  NON_REPARENTABLE_COMPONENTS,
  PARENT_RESTRICTING_COMPONENTS,
} from './componentRegistry';
import { NODE_TYPE_DEFINITIONS } from './nodeDefinitions';
import { carriesComponentCycle } from './wouldCreateComponentCycle';
import type {
  CreationPropertiesFor,
  NodeCreationPropertySnapshot,
  NodeCreationContentByType,
  NodeDefaultsDefinition,
  WrappingDefinition,
} from './creationPropertyTypes';
import type {
  AccessibilityConfig,
  AutoLayoutConfig,
  CleanupConfig,
  ComponentSystemConfig,
  CreationDefinition,
  DisplayConfig,
  EditingConfig,
  ExportConfig,
  GeometryConfig,
  HitTestConfig,
  ParentingConfig,
  SelectionConfig,
  SelectionCapabilityVisibility,
  SelectionVisualState,
  ValidatorContext,
  ValidatorFn,
} from './types';

// ── Node type definition accessors ──────────────────────────────

export function getAccessibilityConfig(node: BaseNode): AccessibilityConfig {
  return NODE_TYPE_DEFINITIONS[node.type].accessibility;
}

export function getHitTestConfig(node: BaseNode): HitTestConfig {
  return NODE_TYPE_DEFINITIONS[node.type].hitTest;
}

export function getParentingConfig(node: BaseNode): ParentingConfig {
  const config = NODE_TYPE_DEFINITIONS[node.type].parenting;
  if (!config.constrainsChildren) return config;
  for (const key of COMPONENTS_WITHOUT_CHILD_CONSTRAINTS) {
    if (hasComponent(node, key))
      // A constraint-less marker (a component set) keeps scaling on resize,
      // as it did when that was implied by `constrainsChildren: false`.
      return {
        ...config,
        constrainsChildren: false,
        resizeScalesContents: true,
      };
  }
  return config;
}

/** Whether a move may change this node's parent; a variant stays in its set. */
export function canReparentNode(node: BaseNode): boolean {
  for (const key of NON_REPARENTABLE_COMPONENTS) {
    if (hasComponent(node, key)) return false;
  }
  return true;
}

export function getGeometryConfig(node: BaseNode): GeometryConfig {
  return NODE_TYPE_DEFINITIONS[node.type].geometry;
}

export function getExportConfig(node: BaseNode): ExportConfig {
  return NODE_TYPE_DEFINITIONS[node.type].exporting;
}

export function getGeometryConfigByType(type: NodeType): GeometryConfig {
  return NODE_TYPE_DEFINITIONS[type].geometry;
}

export function getAutoLayoutConfig(node: BaseNode): AutoLayoutConfig {
  return NODE_TYPE_DEFINITIONS[node.type].autoLayout;
}

/**
 * Should this node's transform always snap to whole pixels on commit, even
 * when the user's pixel-grid preference is off? True for container types
 * (frame, section) so they stay pixel-aligned regardless of the toggle.
 * Reads `getGeometryConfig(node).alwaysPixelSnaps`: never branch on
 * `node.type` in the caller.
 */
export function shouldAlwaysPixelSnap(node: BaseNode): boolean {
  return NODE_TYPE_DEFINITIONS[node.type].geometry.alwaysPixelSnaps;
}

export function shouldWriteExactTransform(node: BaseNode): boolean {
  return getGeometryConfig(node).transformWritePrecision === 'exact';
}

export function shouldWriteExactTransformByType(type: NodeType): boolean {
  return getGeometryConfigByType(type).transformWritePrecision === 'exact';
}

export function getAutoLayoutConfigByType(type: NodeType): AutoLayoutConfig {
  return NODE_TYPE_DEFINITIONS[type].autoLayout;
}

export function getNodeDefaultsDefinition<Type extends NodeType>(
  type: Type,
): NodeDefaultsDefinition<Type> {
  return NODE_TYPE_DEFINITIONS[type].defaults as NodeDefaultsDefinition<Type>;
}

export function getCreationDefinitionByType<Type extends NodeType>(
  type: Type,
): CreationDefinition<Type> {
  return NODE_TYPE_DEFINITIONS[type].creation as CreationDefinition<Type>;
}

export function resolveCreationPropertiesForType<Type extends NodeType>(
  type: Type,
  properties: CreationPropertiesFor<Type> | undefined,
): CreationPropertiesFor<Type>;
export function resolveCreationPropertiesForType(
  type: NodeType,
  properties: CreationPropertiesFor<NodeType> | undefined,
): CreationPropertiesFor<NodeType> {
  const propertyMemory = NODE_TYPE_DEFINITIONS[type].creation.propertyMemory;
  if (propertyMemory === null) return null;
  return properties ?? propertyMemory.baseline;
}

export function snapshotCreationPropertiesForType<Type extends NodeType>(
  type: Type,
  properties: CreationPropertiesFor<Type>,
): CreationPropertiesFor<Type>;
export function snapshotCreationPropertiesForType(
  type: NodeType,
  properties: CreationPropertiesFor<NodeType>,
): CreationPropertiesFor<NodeType> {
  const propertyMemory = NODE_TYPE_DEFINITIONS[type].creation.propertyMemory;
  if (propertyMemory === null) return null;
  if (typeof properties !== 'object' || properties === null) {
    throw new Error(`Invalid creation properties for node type "${type}"`);
  }

  const snapshot: Record<PropertyKey, unknown> = {};
  const fields = Object.values(propertyMemory.fields) as Array<{
    readonly key: PropertyKey;
    parse(value: unknown): unknown;
  }>;

  for (const field of fields) {
    const parsed = field.parse(Reflect.get(properties, field.key));
    if (parsed === null) {
      throw new Error(
        `Invalid creation property "${String(field.key)}" for node type "${type}"`,
      );
    }
    Reflect.set(snapshot, field.key, parsed);
  }

  return snapshot as unknown as CreationPropertiesFor<NodeType>;
}

export function snapshotCreationPropertiesForNode(
  node: BaseNode,
): NodeCreationPropertySnapshot | null {
  const propertyMemory =
    NODE_TYPE_DEFINITIONS[node.type].creation.propertyMemory;
  if (
    propertyMemory === null ||
    propertyMemory.capture.kind !== 'node-snapshot'
  ) {
    return null;
  }
  const properties = propertyMemory.capture.snapshot(node);
  return { type: node.type, properties } as NodeCreationPropertySnapshot;
}

export function parseNodeCreationContent<Type extends NodeType>(
  type: Type,
  value: unknown,
): NodeCreationContentByType[Type] | undefined;
export function parseNodeCreationContent(
  type: NodeType,
  value: unknown,
): NodeCreationContentByType[NodeType] | undefined {
  const definition = NODE_TYPE_DEFINITIONS[type].defaults.creationContent;
  if (definition.kind === 'none') {
    if (value !== undefined) {
      throw new Error(
        `Creation content is not supported for node type "${type}"`,
      );
    }
    return undefined;
  }
  return definition.parse(value);
}

export function getWrappingDefinitionByType(
  type: NodeType,
): WrappingDefinition {
  return NODE_TYPE_DEFINITIONS[type].wrapping;
}

export function getEditingConfig(node: BaseNode): EditingConfig {
  return NODE_TYPE_DEFINITIONS[node.type].editing;
}

export function getEditingConfigByType(type: NodeType): EditingConfig {
  return NODE_TYPE_DEFINITIONS[type].editing;
}

export function getParentingConfigByType(type: NodeType): ParentingConfig {
  return NODE_TYPE_DEFINITIONS[type].parenting;
}

/** Effective selection boundary, including component roles carried by frames. */
export function createsSelectionScope(node: BaseNode): boolean {
  return (
    getParentingConfig(node).createsSelectionScope && !isInertContainer(node)
  );
}

/** Parent that owns selection entry, skipping organizational wrappers. */
export function getSelectionScopeParentId(
  graph: SceneGraphLike,
  node: BaseNode,
): string | null {
  let parentId = node.parentId;
  while (parentId !== null) {
    const parent = graph.getNode(parentId);
    // Preserve a missing id so the caller can reject a broken hierarchy.
    if (!parent || createsSelectionScope(parent)) return parentId;
    parentId = parent.parentId;
  }
  return null;
}

/**
 * Resolve the effective hover behavior for a specific node in a specific
 * graph, applying overrides that depend on graph state, position, or
 * component flags:
 *
 * - Component-anchored overrides (`COMPONENT_CONFIG[*].hoverBehaviorOverride`)
 *   force the result when present (currently `instance` → `'body'`). A
 *   sibling `suppressesHoverOverride` flag (carried by `componentSet`) carves
 *   out the component-set root so it falls through to the type-config rule.
 * - Otherwise, use `getParentingConfig(node).hoverBehavior`:
 *     - `'body'`        → always body.
 *     - `'label-only'`  → always label.
 *     - `'body-when-empty'` (frames):
 *         - no children          → body (empty container, leaf-like).
 *         - root + children + Auto Layout → body (the frame's spacing
 *           remains a surface for hover and selection).
 *         - root + children otherwise → label-only (outermost container
 *           body acts as workspace background: users select via the name label).
 *         - nested + children    → body (nested frames are drilled into via
 *           their body, mirroring step-by-step navigation through scope).
 *
 * Root here ignores organizational ancestors that do not create a selection scope.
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
    if (hasComponent(node, key)) {
      overrideSuppressed = true;
      break;
    }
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
  if (node.components.children?.flexLayout) return 'body';
  return getSelectionScopeParentId(graph, node) === null
    ? 'label-only'
    : 'body';
}

export function getComponentSystemConfig(
  node: BaseNode,
): ComponentSystemConfig {
  return NODE_TYPE_DEFINITIONS[node.type].componentSystem;
}

export function getSelectionConfig(node: BaseNode): SelectionConfig {
  return NODE_TYPE_DEFINITIONS[node.type].selection;
}

export function getCleanupConfig(node: BaseNode): CleanupConfig {
  return NODE_TYPE_DEFINITIONS[node.type].cleanup;
}

export function getDisplayConfig(node: BaseNode): DisplayConfig {
  return NODE_TYPE_DEFINITIONS[node.type].display;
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
 *  - `getParentingConfig(node).autoFitsToChildren`: node-type level (group).
 *  - any component on the node whose `COMPONENT_CONFIG` sets
 *    `autoFitsToChildren` (componentSet: a frame-typed node with the marker).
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
 * their padding values:
 *  - `getParentingConfig(node).autoFitPadding`: node-type level (group: 0).
 *  - any auto-fitting component on the node whose `COMPONENT_CONFIG` sets a
 *    non-zero `autoFitPadding` (componentSet: 20, a frame-typed node with the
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
 * Reads `getEditingConfig(node).textEditable`: the canonical typeConfig flag.
 * Today only `'text'` returns true; other node types (rect, frame, …) are
 * false. Null-safe so call sites can pass `graph.getNode(id)` directly.
 *
 * This is a CAPABILITY check, not a runtime state check. Use this when
 * asking "can this node be text-edited?": typically before triggering
 * `enterEditing`, or to gate UI affordances (double-click handlers, edit
 * action items). For "is this node currently being edited?", combine with
 * the editing-state lookup (see `isTextEditingActive` in scene/editingState).
 */
export function isTextEditable(node: BaseNode | null | undefined): boolean {
  return !!node && getEditingConfig(node).textEditable;
}

/** The existing inline editor a node can enter on its second click.
 *
 * Contour editing currently requires authored path data. Parametric shapes
 * stay in ordinary selection until their preview and write semantics support
 * editing vertices without discarding shape-specific appearance.
 */
export function getInlineEditMode(
  node: BaseNode | null | undefined,
): 'text' | 'contour' | null {
  if (!node) return null;
  if (isTextEditable(node)) return 'text';
  return hasComponent(node, 'path') ? 'contour' : null;
}

/**
 * Presentation-only capability visibility supplied by the node-type policy.
 * Missing keys retain the renderer's default visibility and never change
 * whether the underlying domain operation is enabled.
 */
export function getSelectionCapabilityVisibility(
  state: SelectionVisualState,
): SelectionCapabilityVisibility {
  const cfg = getSelectionConfig(state.node);
  return cfg.capabilityVisibility?.(state) ?? {};
}

/**
 * Convenience wrapper around `canAcceptChild` that wires the graph as the
 * source of ancestor + descendant getters. Prefer this over `canAcceptChild`
 * whenever you have a graph in scope. It ensures cycle-prevention and other
 * relational validators run correctly. Plain `canAcceptChild` is for callers
 * that intentionally skip relational checks (rare).
 */
export function canAcceptChildInGraph(
  graph: Pick<
    SceneGraphLike,
    | 'getNode'
    | 'getChildren'
    | 'getChildIds'
    | 'getAncestors'
    | 'getDescendants'
    | 'getComponentSources'
  >,
  parent: BaseNode,
  child: BaseNode,
): boolean {
  return canAcceptChildWithContext({
    parent,
    child,
    hasChildNodes: () => graph.getChildIds(child.id).length > 0,
    getAncestors: () => graph.getAncestors(parent.id),
    getDescendants: (id) => graph.getDescendants(id),
    getComponentSources: () => componentSourcesInGraph(graph),
  });
}

function componentSourcesInGraph(
  graph: Pick<
    SceneGraphLike,
    | 'getNode'
    | 'getChildren'
    | 'getChildIds'
    | 'getDescendants'
    | 'getComponentSources'
  >,
): PageComponentSources | null {
  const sources = graph.getComponentSources?.();
  if (!sources) return null;
  const { pageId } = sources;
  return {
    pageId,
    resolveComponentSet(reference) {
      // Reads on the active page include transaction writes and projections.
      const node =
        reference.pageId === pageId && graph.getNode(reference.nodeId);
      if (node && hasComponent(node, 'componentSet'))
        return { address: reference, node, scene: graph };
      const source = sources.resolveComponentSet(reference);
      return source?.address.pageId === pageId
        ? { ...source, scene: graph }
        : source;
    },
  };
}

/**
 * Whether the swaps a node itself carries show a component inside itself: a
 * set's swap defaults, or what an instance puts into the slots of the component
 * it shows. The parent is `canAcceptChildInGraph`'s question.
 */
export function carriesComponentCycleInGraph(
  graph: Parameters<typeof componentSourcesInGraph>[0],
  node: BaseNode,
): boolean {
  const sources = componentSourcesInGraph(graph);
  return sources !== null && carriesComponentCycle(sources, node);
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

function componentValidatorBlocks<Key extends keyof NodeComponents>(
  key: Key,
  context: Omit<ValidatorContext, 'component'>,
): boolean {
  const validate = COMPONENT_CONFIG[key].validate as ValidatorFn<Key> | null;
  return validate?.({ component: key, ...context }) ?? false;
}

export function canAcceptChild(
  parent: BaseNode,
  child: BaseNode,
  getAncestors?: () => BaseNode[],
  getDescendants?: (id: string) => BaseNode[],
): boolean {
  return canAcceptChildWithContext({
    parent,
    child,
    getAncestors,
    getDescendants,
  });
}

function canAcceptChildWithContext(
  context: Omit<ValidatorContext, 'component'>,
): boolean {
  const { parent, child } = context;
  // 1. Type-static rules (NodeTypeConfig)
  const childP = getParentingConfig(child);
  if (!canParentAcceptAnyChild(parent)) return false;
  if (childP.rootOnly) return false;
  const allowed = childP.allowedParentTypes;
  if (allowed !== null && !allowed.includes(parent.type)) return false;

  // 2. Component-anchored validators (insertion rules + relational checks)
  for (const key of COMPONENTS_WITH_VALIDATORS) {
    if (componentValidatorBlocks(key, context)) {
      return false;
    }
  }
  return true;
}
