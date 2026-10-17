import type { BaseNode, NodeComponents } from '@repo/engine/nodes';
import type {
  LocalSceneView,
  LocalSceneComponentPatch,
  OverlayOwner,
  SceneGraphLike,
} from '@repo/engine/scene';
import type { NodeComponentOverride } from '../../core/PresenceProvider';
import { NativeGeometryAncestry } from './nativeGeometryAncestry';
export { graphGeometryRead } from './nativeGeometryAncestry';
import {
  type GeometryReadView,
  isCurrentFlexFractionalTransform,
  markCurrentFlexFractionalTransform,
  type SceneGeometryPlan,
} from './types';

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
  return createPatchedGeometryRead(base, patches, mergeComponents);
}

/** Closed default stages own every row: one transform component, never a
 * caller-provided patch. The coordinator revokes this path after a foreign stage.
 */
export function ownedTransformGeometryRead(
  base: GeometryReadView,
  patches: SceneGeometryPlan,
): GeometryReadView {
  return createPatchedGeometryRead(base, patches, mergeTransformComponents);
}

function mergeTransformComponents(
  components: BaseNode['components'],
  patch: LocalSceneComponentPatch,
): BaseNode['components'] {
  const result: BaseNode['components'] & Record<string, unknown> = {
    ...components,
  };
  const value = patch.transform;
  const key: string = 'transform';
  const previous = result[key];
  result[key] =
    previous &&
    value &&
    typeof previous === 'object' &&
    typeof value === 'object'
      ? { ...(previous as object), ...(value as object) }
      : value;
  return result;
}

function createPatchedGeometryRead(
  base: GeometryReadView,
  patches: ReadonlyMap<string, LocalSceneComponentPatch>,
  merge: typeof mergeComponents,
): GeometryReadView {
  return {
    getNode(id) {
      const node = base.getNode(id);
      const patch = patches.get(id);
      return node && patch
        ? { ...node, components: merge(node.components, patch) }
        : node;
    },
    getParentId: (id) => base.getParentId(id),
    getChildIds: (parentId) => base.getChildIds(parentId),
    getRootIds: () => base.getRootIds(),
    ...(base.getRevision ? { getRevision: () => base.getRevision!() } : {}),
  };
}

/** Rebase partial private transforms to the same canonical read without
 * quantizing the last resolved Flex boxes or introducing authored inputs. */
export function resumeGeometryPlan(
  read: GeometryReadView,
  previous: ReadonlyMap<string, LocalSceneComponentPatch>,
): Map<string, NodeComponentOverride> {
  const result = new Map<string, NodeComponentOverride>();
  for (const [id, patch] of previous) {
    const node = read.getNode(id);
    if (!node || !patch.transform) continue;
    const resumed = {
      transform: { ...node.components.transform, ...patch.transform },
    };
    result.set(
      id,
      isCurrentFlexFractionalTransform(patch)
        ? markCurrentFlexFractionalTransform(resumed)
        : resumed,
    );
  }
  return result;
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

/** Geometry plans carry graph-local component values, never presence/world transforms. */
export function writeGeometryPlan(
  graph: SceneGraphLike,
  plan: ReadonlyMap<string, LocalSceneComponentPatch>,
): void {
  graph.batchUpdate(() => {
    for (const [id, patch] of plan) {
      if (!graph.getNode(id)) continue;
      for (const key of Object.keys(patch) as (keyof NodeComponents)[]) {
        const value = patch[key];
        if (value !== undefined)
          graph.updateComponent(
            id,
            key,
            value as never,
            key === 'transform'
              ? {
                  reconcileTransform: true,
                  preserveFractionalTransform:
                    isCurrentFlexFractionalTransform(patch),
                }
              : undefined,
          );
      }
    }
  });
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
  if (desired.size === 0) return current;
  let result: Map<string, NodeComponentOverride> | undefined;
  for (const [id, desiredPatch] of desired) {
    const base = baseRead.getNode(id);
    if (!base) continue;
    const currentPatch = (result ?? current).get(id);
    const nodePatch = { ...currentPatch } as Record<string, unknown>;
    for (const [key, value] of Object.entries(desiredPatch)) {
      const baseValue = base.components[key as keyof NodeComponents];
      if (geometryValueEqual(value, baseValue)) delete nodePatch[key];
      else nodePatch[key] = value;
    }
    if (Object.keys(nodePatch).length === 0) {
      if (currentPatch !== undefined) {
        result ??= new Map(current);
        result.delete(id);
      }
    } else {
      const patch = nodePatch as NodeComponentOverride;
      const preserve =
        desiredPatch.transform !== undefined
          ? nodePatch.transform !== undefined &&
            isCurrentFlexFractionalTransform(desiredPatch)
          : isCurrentFlexFractionalTransform(currentPatch);
      // Equal numbers can still transfer fractional write authority between
      // stages. Reuse only when the complete patch and its intent are equal.
      if (
        geometryValueEqual(currentPatch, patch) &&
        isCurrentFlexFractionalTransform(currentPatch) === preserve
      )
        continue;
      result ??= new Map(current);
      result.set(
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
  id: string,
  result: Set<string>,
): void {
  if (result.has(id) || !read.getNode(id)) return;
  result.add(id);
  for (const childId of read.getChildIds(id))
    collectSubtree(read, childId, result);
}

export function collectGeometryInvalidation(
  read: GeometryReadView,
  invalidatedIds?: readonly string[],
  compareIds?: (left: string, right: string) => number,
): Set<string> {
  const result = new Set<string>();
  if (!invalidatedIds || invalidatedIds.length === 0) {
    for (const rootId of read.getRootIds())
      collectSubtree(read, rootId, result);
    return result;
  }
  const seeds = [...new Set(invalidatedIds)].sort(compareIds);
  const ancestry = NativeGeometryAncestry.create(read);
  try {
    for (const seed of seeds) {
      collectSubtree(read, seed, result);
      let parentId = read.getParentId(seed);
      let current = parentId ? read.getNode(parentId) : undefined;
      let prefix = 0;
      while (current) {
        result.add(current.id);
        parentId = read.getParentId(current.id);
        // Short chains retain the scalar cost. Child ordering can invoke raw
        // index coercion, so refresh ownership before sharing a longer tail.
        if (
          ++prefix === 2 &&
          parentId &&
          ancestry?.sync() &&
          ancestry.walk(parentId, (id) => result.add(id)) !== undefined
        )
          break;
        current = parentId ? read.getNode(parentId) : undefined;
      }
    }
  } finally {
    ancestry?.dispose();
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

export function orderedGeometryIds(
  read: GeometryReadView,
  affectedIds: ReadonlySet<string>,
  direction: 'top-down' | 'bottom-up',
  compareIds: (left: string, right: string) => number = (left, right) =>
    left.localeCompare(right),
): string[] {
  const depths = new Map(
    [...affectedIds].map((id) => [id, geometryDepth(read, id)]),
  );
  return [...affectedIds].sort((left, right) => {
    const byDepth = depths.get(left)! - depths.get(right)!;
    return (
      (direction === 'top-down' ? byDepth : -byDepth) || compareIds(left, right)
    );
  });
}
