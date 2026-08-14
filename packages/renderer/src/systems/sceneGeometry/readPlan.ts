import type { BaseNode, NodeComponents } from "@repo/engine/nodes";
import type {
  LocalSceneView,
  OverlayOwner,
  SceneGraphLike,
} from "@repo/engine/scene";
import type { NodeComponentOverride } from "../../core/PresenceProvider";
import type { GeometryReadView, SceneGeometryPlan } from "./types";

function mergeComponents(
  components: BaseNode["components"],
  patch: NodeComponentOverride,
): BaseNode["components"] {
  const result: BaseNode["components"] & Record<string, unknown> = {
    ...components,
  };
  for (const [key, value] of Object.entries(patch)) {
    const previous = result[key];
    result[key] =
      previous &&
      value &&
      typeof previous === "object" &&
      typeof value === "object"
        ? { ...(previous as object), ...(value as object) }
        : value;
  }
  return result;
}

export function patchedGeometryRead(
  base: GeometryReadView,
  patches: SceneGeometryPlan,
): GeometryReadView {
  return {
    getNode(id) {
      const node = base.getNode(id);
      const patch = patches.get(id);
      return node && patch
        ? { ...node, components: mergeComponents(node.components, patch) }
        : node;
    },
    getChildIds: (parentId) => base.getChildIds(parentId),
    getRootIds: () => base.getRootIds(),
  };
}

export function graphGeometryRead(graph: SceneGraphLike): GeometryReadView {
  return {
    getNode: (id) => graph.getNode(id),
    getChildIds: (parentId) => graph.getChildIds(parentId),
    getRootIds: () => graph.getRootIds(),
  };
}

export function localGeometryRead(
  localScene: LocalSceneView,
  excludedOwner: OverlayOwner,
): GeometryReadView {
  return {
    getNode: (id) => localScene.getEffectiveNodeExcluding(id, excludedOwner),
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
      typeof current === "object" &&
      typeof value === "object"
        ? { ...(current as object), ...(value as object) }
        : value;
  }
  return merged as NodeComponentOverride;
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
  plan: SceneGeometryPlan,
): void {
  for (const [id, patch] of plan) {
    if (!graph.getNode(id)) continue;
    for (const key of Object.keys(patch) as (keyof NodeComponents)[]) {
      const value = patch[key];
      if (value !== undefined) graph.updateComponent(id, key, value as never);
    }
  }
}

export function geometryValueEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object")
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
): Map<string, NodeComponentOverride> {
  const result = new Map(current);
  for (const [id, desiredPatch] of desired) {
    const base = baseRead.getNode(id);
    if (!base) continue;
    const nodePatch = { ...result.get(id) } as Record<string, unknown>;
    for (const [key, value] of Object.entries(desiredPatch)) {
      const baseValue = base.components[key as keyof NodeComponents];
      if (geometryValueEqual(value, baseValue)) delete nodePatch[key];
      else nodePatch[key] = value;
    }
    if (Object.keys(nodePatch).length === 0) result.delete(id);
    else result.set(id, nodePatch as NodeComponentOverride);
  }
  return result;
}

export function geometryPlansEqual(
  left: SceneGeometryPlan,
  right: SceneGeometryPlan,
): boolean {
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
  for (const seed of [...new Set(invalidatedIds)].sort(compareIds)) {
    collectSubtree(read, seed, result);
    const seedNode = read.getNode(seed);
    let current = seedNode?.parentId
      ? read.getNode(seedNode.parentId)
      : undefined;
    while (current) {
      result.add(current.id);
      current = current.parentId ? read.getNode(current.parentId) : undefined;
    }
  }
  return result;
}

export function geometryDepth(read: GeometryReadView, id: string): number {
  let value = 0;
  let current = read.getNode(id);
  const seen = new Set<string>();
  while (current?.parentId && !seen.has(current.parentId)) {
    seen.add(current.parentId);
    value += 1;
    current = read.getNode(current.parentId);
  }
  return value;
}

export function orderedGeometryIds(
  read: GeometryReadView,
  affectedIds: ReadonlySet<string>,
  direction: "top-down" | "bottom-up",
  compareIds: (left: string, right: string) => number = (left, right) =>
    left.localeCompare(right),
): string[] {
  return [...affectedIds].sort((left, right) => {
    const byDepth = geometryDepth(read, left) - geometryDepth(read, right);
    return (
      (direction === "top-down" ? byDepth : -byDepth) ||
      compareIds(left, right)
    );
  });
}
