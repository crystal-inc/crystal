import {
  hasComponent,
  resolveTargetEditDecision,
  type BaseNode,
  type EditDecision,
  type EditTargetContext,
} from '@repo/engine/nodes';
import { countedResolveSceneTarget } from '../interactions/helpers/countedResolveSceneTarget';
import type { Bounds } from '@repo/engine/geometry';
import {
  SceneGraph,
  isTargetLockedOnCanvas,
  type ComponentIndexReader,
  type EffectiveNodeBox,
  type ResolvedSceneTarget,
  type ResolveInstanceTreeInput,
  type SceneGraphLike,
  type SceneTarget,
  type SceneTargetKey,
} from '@repo/engine/scene';
import { resolvedTargetVisualBounds } from './resolvedSelectionGeometry';

export { isLinearSegmentNode } from './linearSegmentSelection';

/** Renderer-facing read model; Product owns mutation and ordering semantics. */
export interface RendererSceneSelection {
  /** Immutable between selection writes; hover and drop-target changes retain it. */
  readonly targets: ReadonlyMap<SceneTargetKey, SceneTarget>;
  readonly hoveredTarget: SceneTarget | null;
  readonly dropTargetFrameId: string | null;
}

export interface RendererSceneRead {
  readonly pageId: string;
  readonly graph: SceneGraphLike;
  readonly components: ComponentIndexReader;
  readonly projectLayoutNode?: ResolveInstanceTreeInput['projectLayoutNode'];
  /** Resolutions shared with the canvas's other readers. */
  readonly memo?: ResolveInstanceTreeInput['memo'];
}

export type SelectionEligibility<T> =
  | { readonly eligible: true; readonly values: readonly T[] }
  | { readonly eligible: false; readonly unsupportedTarget: SceneTarget };

/**
 * Project an exact selection only when every member can be represented by the
 * target consumer. Legacy node-only actions must not silently operate on the
 * representable subset of a mixed exact selection.
 */
export function projectSelectionEligibility<T>(
  selection: Pick<RendererSceneSelection, 'targets'>,
  project: (target: SceneTarget) => T | undefined,
): SelectionEligibility<T> {
  const values: T[] = [];
  for (const target of selection.targets.values()) {
    const value = project(target);
    if (value === undefined) {
      return { eligible: false, unsupportedTarget: target };
    }
    values.push(value);
  }
  return { eligible: true, values };
}

/** All-or-nothing projection for legacy actions that address concrete nodes. */
export function selectedNodeIdsEligibility(
  selection: Pick<RendererSceneSelection, 'targets'>,
): SelectionEligibility<string> {
  return projectSelectionEligibility(selection, (target) =>
    target.kind === 'node' ? target.nodeId : undefined,
  );
}

/**
 * The selection target map is immutable between selection writes. Its weak
 * identity owns this projection: hover and chrome can reuse one large set
 * without retaining a page or document after the selection is replaced.
 */
const nodeIdsBySelection = new WeakMap<
  ReadonlyMap<SceneTargetKey, SceneTarget>,
  ReadonlySet<string>
>();

/** Local projection for legacy algorithms that operate on materialized nodes. */
export function selectedNodeIds(
  selection: RendererSceneSelection,
): ReadonlySet<string> {
  const cached = nodeIdsBySelection.get(selection.targets);
  if (cached) return cached;
  const ids = new Set<string>();
  for (const target of selection.targets.values()) {
    if (target.kind === 'node') ids.add(target.nodeId);
  }
  nodeIdsBySelection.set(selection.targets, ids);
  return ids;
}

/** The exact selected target when and only when selection has one member. */
export function singleSelectedTarget(
  selection: RendererSceneSelection,
): SceneTarget | null {
  if (selection.targets.size !== 1) return null;
  return selection.targets.values().next().value ?? null;
}

export function selectionHasInstanceLayers(
  selection: RendererSceneSelection,
): boolean {
  for (const target of selection.targets.values()) {
    if (target.kind === 'instance-layer') return true;
  }
  return false;
}

export interface SelectedTargetProjection {
  /** Every existing selected target, in selection order, for property policy. */
  readonly contexts: readonly EditTargetContext[];
  /** Targets whose instance geometry must be projected for canvas consumers. */
  readonly resolvedInstances: readonly ResolvedSceneTarget[];
}

/**
 * Project selection properties without calculating world geometry for ordinary
 * concrete nodes. Instance roots and virtual layers still use the canonical
 * resolver so their effective variant properties and placement stay intact.
 */
function projectSelectedTargetsInner(
  selection: Pick<RendererSceneSelection, 'targets'>,
  input: RendererSceneRead,
  withContexts: boolean,
): SelectedTargetProjection {
  const contexts: EditTargetContext[] = [];
  const resolvedInstances: ResolvedSceneTarget[] = [];
  for (const target of selection.targets.values()) {
    if (target.kind === 'node') {
      const node = input.graph.getNode(target.nodeId);
      if (!node) continue;
      if (!hasComponent(node, 'instance')) {
        if (withContexts) contexts.push({ target, node });
        continue;
      }
    }
    const value = countedResolveSceneTarget({ ...input, target });
    if (!value) continue;
    resolvedInstances.push(value);
    if (withContexts) contexts.push({ target, node: value.node });
  }
  return { contexts, resolvedInstances };
}

export function projectSelectedTargets(
  selection: Pick<RendererSceneSelection, 'targets'>,
  input: RendererSceneRead,
): SelectedTargetProjection {
  return projectSelectedTargetsInner(selection, input, true);
}

/** Geometry-only callers do not allocate property contexts for every node. */
export function resolveSelectedInstanceTargets(
  selection: Pick<RendererSceneSelection, 'targets'>,
  input: RendererSceneRead,
): readonly ResolvedSceneTarget[] {
  return projectSelectedTargetsInner(selection, input, false).resolvedInstances;
}

/** Effective instance roots keyed by their concrete selected node id. */
export function resolvedInstanceRootTargets(
  targets: readonly ResolvedSceneTarget[],
): ReadonlyMap<string, ResolvedSceneTarget> {
  const roots = new Map<string, ResolvedSceneTarget>();
  for (const target of targets) {
    if (target.target.kind === 'node' && target.rootInstance !== undefined) {
      roots.set(target.target.nodeId, target);
    }
  }
  return roots;
}

/** Only instance roots need the full effective-target resolver. */
function resolveInstanceRoot(
  input: RendererSceneRead,
  nodeId: string,
  node = input.graph.getNode(nodeId),
): ResolvedSceneTarget | undefined {
  if (node === undefined || !hasComponent(node, 'instance')) return undefined;
  const resolved = countedResolveSceneTarget({
    ...input,
    target: { kind: 'node', nodeId },
  });
  return resolved?.rootInstance === undefined ? undefined : resolved;
}

/** Add canonical effective instance geometry to any node-bounds consumer. */
export function instanceAwareNodeBounds(
  input: RendererSceneRead,
  fallback: (nodeId: string, node: BaseNode | undefined) => Bounds,
): (nodeId: string) => Bounds {
  // Only a native graph guarantees that the instance check and the visual
  // box read the same row. Keep independent reads on projected readers.
  const stable = SceneGraph.readNativeRevision(input.graph)?.complete;
  return (nodeId) => {
    const node = input.graph.getNode(nodeId);
    const resolved = node && resolveInstanceRoot(input, nodeId, node);
    return resolved === undefined
      ? fallback(nodeId, stable ? node : undefined)
      : resolvedTargetVisualBounds(resolved);
  };
}

/**
 * The same canonical effective instance geometry as {@link instanceAwareNodeBounds},
 * for the consumer that measures a PLACED box rather than an axis-aligned one.
 *
 * Broad-phase indexing and the marquee want an AABB and read the function above.
 * The hit test does not: an instance turned 45° is clickable where it is drawn,
 * and its AABB is a rectangle it shares only the middle of. So this hands over
 * the two halves of the box itself, the effective root's size and the affine
 * that places it, which is exactly the pair
 * `collectResolvedTargetChrome` draws the hover outline from.
 *
 * `null` for anything that is not an instance: its own transform is the truth,
 * and the hit test already knows how to read that.
 */
export function instanceEffectiveHitBox(
  input: RendererSceneRead,
): (nodeId: string) => EffectiveNodeBox | null {
  return (nodeId) => resolveInstanceRoot(input, nodeId) ?? null;
}

/** Local projection for hover chrome that currently draws concrete nodes. */
export function hoveredNodeId(
  selection: RendererSceneSelection,
): string | null {
  return selection.hoveredTarget?.kind === 'node'
    ? selection.hoveredTarget.nodeId
    : null;
}

/**
 * Permission for a COMMAND on the selection (a keyboard shortcut, a canvas
 * menu, a clipboard act). Check at execution, not keydown capture. It is the
 * property permission (read-only) plus the canvas lock rule: a layer that is
 * locked, or inside a locked layer (`isTargetLockedOnCanvas`), is protected
 * from accidental changes from the canvas, so a nudge, a delete or any other
 * command refuses it. `allowLocked` is for a command that edits only the lock
 * itself, so a locked layer can always be unlocked. A property edit in the
 * panel asks the engine's property decision instead, which a lock never
 * refuses.
 */
export function resolveSelectionEditDecision(
  selection: Pick<RendererSceneSelection, 'targets'>,
  input: RendererSceneRead,
  readOnly = false,
  allowLocked = false,
): EditDecision {
  if (readOnly) return { enabled: false, reason: 'read-only' };
  const { contexts } = projectSelectedTargets(selection, input);
  if (contexts.length === 0) return { enabled: false, reason: 'unsupported' };
  for (const context of contexts) {
    const decision = resolveTargetEditDecision(context);
    if (!decision.enabled) return decision;
    if (!allowLocked && isTargetLockedOnCanvas(input.graph, context.target))
      return { enabled: false, reason: 'locked' };
  }
  return { enabled: true };
}
