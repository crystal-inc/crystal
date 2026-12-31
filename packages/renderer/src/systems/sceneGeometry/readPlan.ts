import {
  visitSceneHierarchy,
  type LocalSceneView,
  type LocalSceneComponentPatch,
  type OverlayOwner,
  type SceneGraphLike,
} from '@repo/engine/scene';
import { resizeNodeGeometry } from '@repo/engine/geometry';
import type { BaseNode, NodeComponents } from '@repo/engine/nodes';
import type { NodeComponentOverride } from '../../core/PresenceProvider';
import type { ResolvedInstanceGeometryGraph } from '../../rendering/helpers/effectiveSceneGraph';
import {
  type GeometryReadView,
  type GeometryStageContext,
  isCurrentFlexFractionalTransform,
  markCurrentFlexFractionalTransform,
  type SceneGeometryPlan,
} from './types';

/** Keep a box plan's baked contour in the same local coordinates as its final size. */
export function withResizedGeometry<Patch extends LocalSceneComponentPatch>(
  node: BaseNode,
  patch: Patch,
): Patch {
  if (
    !patch.transform ||
    patch.path?.subPaths !== undefined ||
    patch.points?.points !== undefined
  )
    return patch;
  const geometry = resizeNodeGeometry(node, patch.transform);
  if (!geometry) return patch;
  const result = {
    ...patch,
    ...(geometry.points && { points: { ...geometry.points, ...patch.points } }),
    ...(geometry.path && { path: { ...geometry.path, ...patch.path } }),
  };
  return isCurrentFlexFractionalTransform(patch)
    ? markCurrentFlexFractionalTransform(result)
    : result;
}

/** Complete settled box outputs once, outside the layout fixpoint passes. */
export function resizedGeometryPlan(
  read: GeometryReadView,
  plan: SceneGeometryPlan,
): SceneGeometryPlan {
  const result = new Map<string, NodeComponentOverride>();
  for (const [id, patch] of plan) {
    const node = read.getNode(id);
    result.set(id, node ? withResizedGeometry(node, patch) : patch);
  }
  return result;
}

function mergeComponents(
  components: BaseNode['components'],
  patch: LocalSceneComponentPatch,
): BaseNode['components'] {
  const result: BaseNode['components'] & Record<string, unknown> = {
    ...components,
  };
  for (const [key, value] of Object.entries(patch)) {
    const previous = result[key];
    result[key] =
      previous &&
      value &&
      typeof previous === 'object' &&
      typeof value === 'object'
        ? { ...(previous as object), ...(value as object) }
        : value;
  }
  return result;
}

export function patchedGeometryRead(
  base: GeometryReadView,
  patches: ReadonlyMap<string, LocalSceneComponentPatch>,
): GeometryReadView {
  return createPatchedGeometryViews(base)(patches);
}

/** Successive stage views keep their own patch map. Within one projection,
 * repeated reads of the exact same base node and patch reuse their merge. */
export function createPatchedGeometryViews(base: GeometryReadView) {
  const merged = new Map<
    string,
    { base: BaseNode; patch: LocalSceneComponentPatch; node: BaseNode }
  >();
  return (
    patches: ReadonlyMap<string, LocalSceneComponentPatch>,
  ): GeometryReadView => ({
    getNode(id) {
      const node = base.getNode(id);
      const patch = patches.get(id);
      if (!node || !patch) return node;
      const held = merged.get(id);
      if (held && held.base === node && held.patch === patch) return held.node;
      const result = {
        ...node,
        components: mergeComponents(node.components, patch),
      };
      merged.set(id, { base: node, patch, node: result });
      return result;
    },
    getParentId: (id) => base.getParentId(id),
    getChildIds: (parentId) => base.getChildIds(parentId),
    getRootIds: () => base.getRootIds(),
    ...(base.getRevision ? { getRevision: () => base.getRevision!() } : {}),
  });
}

/** Rebase partial private transforms to the same canonical read without
 * quantizing the last resolved Flex boxes or introducing authored inputs. */
export function resumeGeometryPlan(
  read: GeometryReadView,
  previous: ReadonlyMap<string, LocalSceneComponentPatch>,
): Map<string, NodeComponentOverride> {
  const result = new Map<string, NodeComponentOverride>();
  for (const [id, patch] of previous) {
    const resumed = resumeGeometryPatch(read, id, patch);
    if (resumed) result.set(id, resumed);
  }
  return result;
}

/** One node of {@link resumeGeometryPlan}. */
export function resumeGeometryPatch(
  read: GeometryReadView,
  id: string,
  patch: LocalSceneComponentPatch | undefined,
): NodeComponentOverride | undefined {
  const node = patch?.transform && read.getNode(id);
  if (!node) return undefined;
  const resumed = {
    transform: { ...node.components.transform, ...patch.transform },
  };
  return isCurrentFlexFractionalTransform(patch)
    ? markCurrentFlexFractionalTransform(resumed)
    : resumed;
}

export function graphGeometryRead(graph: SceneGraphLike): GeometryReadView {
  // A resolved-instance view answers parents without resolving instances.
  // Asked with `in`: a strict graph proxy refuses a read of what it lacks.
  const parentOf =
    'parentIdOf' in graph
      ? (graph as ResolvedInstanceGeometryGraph).parentIdOf
      : undefined;
  return {
    getNode: (id) => graph.getNode(id),
    getParentId: parentOf ?? ((id) => graph.getNode(id)?.parentId),
    getChildIds: (parentId) => graph.getChildIds(parentId),
    getRootIds: () => graph.getRootIds(),
    getRevision: () => graph.getVersion(),
  };
}

export function localGeometryRead(
  localScene: LocalSceneView,
  excludedOwner: OverlayOwner,
): GeometryReadView {
  return {
    getNode: (id) => localScene.getEffectiveNodeExcluding(id, excludedOwner),
    getParentId: (id) =>
      localScene.getEffectiveParentExcluding(id, excludedOwner),
    getChildIds: (parentId) =>
      localScene.getEffectiveChildrenExcluding(parentId, excludedOwner),
    getRootIds: () =>
      localScene.getEffectiveChildrenExcluding(null, excludedOwner),
  };
}

function mergeComponentPatch(
  previous: NodeComponentOverride,
  next: NodeComponentOverride,
): NodeComponentOverride {
  const merged = { ...previous } as Record<string, unknown>;
  for (const [key, value] of Object.entries(next)) {
    const current = merged[key];
    merged[key] =
      current &&
      value &&
      typeof current === 'object' &&
      typeof value === 'object'
        ? { ...(current as object), ...(value as object) }
        : value;
  }
  const result = merged as NodeComponentOverride;
  const preserve =
    next.transform !== undefined
      ? isCurrentFlexFractionalTransform(next)
      : isCurrentFlexFractionalTransform(previous);
  return preserve ? markCurrentFlexFractionalTransform(result) : result;
}

export function mergeGeometryPlans(
  ...plans: readonly SceneGeometryPlan[]
): Map<string, NodeComponentOverride> {
  const result = new Map<string, NodeComponentOverride>();
  for (const plan of plans) {
    for (const [id, patch] of plan) {
      const previous = result.get(id);
      result.set(id, previous ? mergeComponentPatch(previous, patch) : patch);
    }
  }
  return result;
}

/**
 * Geometry plans carry graph-local component values, never presence/world
 * transforms. A plan is written as one transaction: a relayout touches every
 * node it moved, and each separate write is its own document update to queue,
 * inspect and send.
 */
export function writeGeometryPlan(
  graph: SceneGraphLike,
  plan: ReadonlyMap<string, LocalSceneComponentPatch>,
): void {
  if (plan.size === 0) return;
  graph.batchUpdate(() => writePlanEntries(graph, plan));
}

function writePlanEntries(
  graph: SceneGraphLike,
  plan: ReadonlyMap<string, LocalSceneComponentPatch>,
): void {
  for (const [id, sourcePatch] of plan) {
    const node = graph.getNode(id);
    if (!node) continue;
    const patch = withResizedGeometry(node, sourcePatch);
    for (const key of Object.keys(patch) as (keyof NodeComponents)[]) {
      const value = patch[key];
      if (value !== undefined)
        graph.updateComponent(
          id,
          key,
          value as never,
          key === 'transform' && isCurrentFlexFractionalTransform(patch)
            ? { preserveFractionalTransform: true }
            : undefined,
        );
    }
  }
}

export function geometryValueEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object')
    return false;
  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  const leftKeys = Object.keys(leftRecord);
  const rightKeys = Object.keys(rightRecord);
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every(
    (key) =>
      key in rightRecord &&
      geometryValueEqual(leftRecord[key], rightRecord[key]),
  );
}

export function mergeDesiredGeometry(
  baseRead: GeometryReadView,
  current: SceneGeometryPlan,
  desired: SceneGeometryPlan,
): SceneGeometryPlan {
  let result: Map<string, NodeComponentOverride> | undefined;
  for (const [id, desiredPatch] of desired) {
    const base = baseRead.getNode(id);
    if (!base) continue;
    const currentPatch = current.get(id);
    const nodePatch = { ...currentPatch } as Record<string, unknown>;
    for (const [key, value] of Object.entries(desiredPatch)) {
      const baseValue = base.components[key as keyof NodeComponents];
      if (geometryValueEqual(value, baseValue)) delete nodePatch[key];
      else nodePatch[key] = value;
    }
    if (Object.keys(nodePatch).length === 0) {
      if (currentPatch) (result ??= new Map(current)).delete(id);
    } else {
      const patch = nodePatch as NodeComponentOverride;
      const preserve =
        desiredPatch.transform !== undefined
          ? nodePatch.transform !== undefined &&
            isCurrentFlexFractionalTransform(desiredPatch)
          : isCurrentFlexFractionalTransform(currentPatch);
      if (
        preserve === isCurrentFlexFractionalTransform(currentPatch) &&
        geometryValueEqual(patch, currentPatch)
      )
        continue;
      (result ??= new Map(current)).set(
        id,
        preserve ? markCurrentFlexFractionalTransform(patch) : patch,
      );
    }
  }
  return result ?? current;
}

export function geometryPlansEqual(
  left: SceneGeometryPlan,
  right: SceneGeometryPlan,
): boolean {
  if (left === right) return true;
  if (left.size !== right.size) return false;
  for (const [id, patch] of left) {
    if (!geometryValueEqual(patch, right.get(id))) return false;
  }
  return true;
}

function collectSubtree(
  read: GeometryReadView,
  roots: readonly string[],
  result: Set<string>,
): void {
  visitSceneHierarchy(roots, (current) => {
    if (result.has(current) || !read.getNode(current)) return;
    result.add(current);
    return read.getChildIds(current);
  });
}

export function collectGeometryInvalidation(
  read: GeometryReadView,
  invalidatedIds?: readonly string[],
  compareIds?: (left: string, right: string) => number,
): Set<string> {
  const result = new Set<string>();
  if (!invalidatedIds || invalidatedIds.length === 0) {
    collectSubtree(read, read.getRootIds(), result);
    return result;
  }
  for (const seed of [...new Set(invalidatedIds)].sort(compareIds)) {
    collectSubtree(read, [seed], result);
    let parentId = read.getParentId(seed);
    let current = parentId ? read.getNode(parentId) : undefined;
    while (current) {
      result.add(current.id);
      parentId = read.getParentId(current.id);
      current = parentId ? read.getNode(parentId) : undefined;
    }
  }
  return result;
}

export function geometryDepth(read: GeometryReadView, id: string): number {
  let value = 0;
  const seen = new Set<string>();
  let parentId = read.getParentId(id);
  while (parentId && !seen.has(parentId)) {
    seen.add(parentId);
    value += 1;
    parentId = read.getParentId(parentId);
  }
  return value;
}

/**
 * Depths for one ordering pass. Each ancestor link is read once: a node's depth
 * is its parent's plus one, so a sort compares memoized numbers instead of
 * walking to the root on every comparison. Hierarchy is fixed for the reader's
 * lifetime; a parent cycle falls back to {@link geometryDepth}'s distinct-ancestor
 * count for the nodes on it.
 */
export function createGeometryDepthReader(
  read: GeometryReadView,
): (id: string) => number {
  const depths = new Map<string, number>();
  return (id) => {
    const known = depths.get(id);
    if (known !== undefined) return known;
    const path: string[] = [];
    const onPath = new Set<string>();
    let current: string | null | undefined = id;
    let base = -1;
    while (current) {
      const memo = depths.get(current);
      if (memo !== undefined) {
        base = memo;
        break;
      }
      if (onPath.has(current)) {
        for (const pending of path)
          depths.set(pending, geometryDepth(read, pending));
        return depths.get(id)!;
      }
      onPath.add(current);
      path.push(current);
      current = read.getParentId(current);
    }
    for (let index = path.length - 1; index >= 0; index -= 1)
      depths.set(path[index]!, (base += 1));
    return depths.get(id)!;
  };
}

/**
 * A stage's affected ids in hierarchy order. The projection computes each
 * order once and hands it to every stage of every fixpoint pass (the
 * hierarchy does not change while it runs) instead of each stage sorting
 * the whole set again (a whole-scene projection sorts every node). A context
 * without it (a stage run on its own) sorts here, with the same comparator.
 */
export function orderedAffectedIds(
  context: GeometryStageContext,
  direction: 'top-down' | 'bottom-up',
): readonly string[] {
  return (
    context.orderedAffectedIds?.(direction) ??
    orderedGeometryIds(
      context.read,
      context.affectedIds,
      direction,
      context.environment?.compareCodeUnits,
    )
  );
}

/** The affected containers a stage lays out from their children, in order. */
export function resolvedAffectedIds(
  context: GeometryStageContext,
  direction: 'top-down' | 'bottom-up',
): readonly string[] {
  const ids = orderedAffectedIds(context, direction);
  const resolves = context.resolves;
  return resolves ? ids.filter(resolves) : ids;
}

export function orderedGeometryIds(
  read: GeometryReadView,
  affectedIds: ReadonlySet<string>,
  direction: 'top-down' | 'bottom-up',
  compareIds: (left: string, right: string) => number = (left, right) =>
    left.localeCompare(right),
): string[] {
  const depth = createGeometryDepthReader(read);
  return [...affectedIds].sort((left, right) => {
    const byDepth = depth(left) - depth(right);
    return (
      (direction === 'top-down' ? byDepth : -byDepth) || compareIds(left, right)
    );
  });
}
