import { hasComponent, type EditTargetContext } from '@repo/engine/nodes';
import { countedResolveSceneTarget } from '../interactions/helpers/countedResolveSceneTarget';
import type { Bounds } from '@repo/engine/geometry';
import {
  type ComponentIndexReader,
  type EffectiveNodeBox,
  type ResolvedSceneTarget,
  type SceneGraphLike,
  type SceneTarget,
  type SceneTargetKey,
} from '@repo/engine/scene';
import { resolvedTargetVisualBounds } from './resolvedSelectionGeometry';

/** Renderer-facing read model; Product owns mutation and ordering semantics. */
export interface RendererSceneSelection {
  readonly targets: ReadonlyMap<SceneTargetKey, SceneTarget>;
  readonly primaryKey: SceneTargetKey | null;
  readonly hoveredTarget: SceneTarget | null;
  readonly dropTargetFrameId: string | null;
}

export interface RendererSceneRead {
  readonly pageId: string;
  readonly graph: SceneGraphLike;
  readonly components: ComponentIndexReader;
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

/** Local projection for legacy algorithms that operate on materialized nodes. */
export function selectedNodeIds(
  selection: RendererSceneSelection,
): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const target of selection.targets.values()) {
    if (target.kind === 'node') ids.add(target.nodeId);
  }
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

/** Resolve the exact selected targets once for target-aware renderer consumers. */
export function resolveSelectedTargets(
  selection: RendererSceneSelection,
  input: {
    readonly pageId: string;
    readonly graph: SceneGraphLike;
    readonly components: ComponentIndexReader;
  },
): ResolvedSceneTarget[] {
  const resolved: ResolvedSceneTarget[] = [];
  for (const target of selection.targets.values()) {
    const value = countedResolveSceneTarget({ ...input, target });
    if (value) resolved.push(value);
  }
  return resolved;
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

/** Add canonical effective instance geometry to any node-bounds consumer. */
export function instanceAwareNodeBounds(
  input: RendererSceneRead,
  fallback: (nodeId: string) => Bounds,
): (nodeId: string) => Bounds {
  return (nodeId) => {
    const node = input.graph.getNode(nodeId);
    if (node === undefined || !hasComponent(node, 'instance'))
      return fallback(nodeId);
    const resolved = countedResolveSceneTarget({
      ...input,
      target: { kind: 'node', nodeId },
    });
    return resolved?.rootInstance === undefined
      ? fallback(nodeId)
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
 * the two halves of the box itself — the effective root's size and the affine
 * that places it — which is exactly the pair
 * `collectResolvedTargetChrome` draws the hover outline from.
 *
 * `null` for anything that is not an instance: its own transform is the truth,
 * and the hit test already knows how to read that.
 */
export function instanceEffectiveHitBox(
  input: RendererSceneRead,
): (nodeId: string) => EffectiveNodeBox | null {
  return (nodeId) => {
    const resolved = countedResolveSceneTarget({
      ...input,
      target: { kind: 'node', nodeId },
    });
    return resolved === undefined || resolved.rootInstance === undefined
      ? null
      : resolved;
  };
}

/** Domain-policy contexts projected from an already resolved selection. */
export function resolvedTargetContexts(
  targets: readonly ResolvedSceneTarget[],
): EditTargetContext[] {
  return targets.map(({ target, node }) => ({ target, node }));
}

/** Local projection for hover chrome that currently draws concrete nodes. */
export function hoveredNodeId(
  selection: RendererSceneSelection,
): string | null {
  return selection.hoveredTarget?.kind === 'node'
    ? selection.hoveredTarget.nodeId
    : null;
}
