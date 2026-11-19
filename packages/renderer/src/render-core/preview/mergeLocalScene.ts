import { visitSceneHierarchy } from '@repo/engine/scene';
import type { LocalScene } from '@repo/engine/scene';
import type { BaseNode } from '@repo/engine/nodes';
import { autoLayoutPaintOrder } from '@repo/engine/layout';

/**
 * One merged node entry: the (override-merged) node plus its EFFECTIVE parent.
 *
 * The parent is carried alongside the node because `LocalScene` never rewrites
 * a reparented real node's `node.parentId` — the claim lives in the effective
 * child lists. A consumer that derived the wire parent from `node.parentId`
 * would emit a reparented child under its COMMITTED parent, so the entry shape
 * is the contract: serialize `entry.parentId`, never `entry.node.parentId`.
 */
export interface MergedEntry {
  readonly node: BaseNode;
  /** The effective parent id (`null` = root) the entry was visited under. */
  readonly parentId: string | null;
}

/** Effective siblings in canvas paint order, independent from structural order. */
export function orderedEffectiveChildEntries(
  localScene: LocalScene,
  parentId: string | null,
): ReturnType<LocalScene['getEffectiveChildEntries']> {
  const entries = localScene.getEffectiveChildEntries(parentId);
  if (parentId === null) return entries;
  const ids = entries.map((entry) => entry.id);
  const order = autoLayoutPaintOrder(localScene.getEffectiveNode(parentId), ids);
  // Structural order already IS paint order for every parent that does not
  // restack its children; only a restacking parent needs the re-lookup.
  if (order === ids) return entries;
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  return order.flatMap((id) => {
    const entry = byId.get(id);
    return entry ? [entry] : [];
  });
}

/**
 * Produce the node entries the render-core delta layer should serialize, with
 * the five {@link LocalScene} overlay mechanics applied:
 *
 * - **addNode** (ghost) — ghost nodes appear in the merged output.
 * - **hide** (real) — hidden real ids are excluded (and so is their subtree).
 * - **override** — a real node's components are merged with its override patch.
 * - **reparent** — the entry's `parentId` follows the ghost/claimed parent.
 * - **reorder** — a node's effective sibling order follows the reorder.
 *
 * This is the node-entry mirror of "what the renderer's merged view shows"
 * (spec §14.6). It does NOT invent merge semantics: every mechanic is read back
 * from `LocalScene`'s own effective-view accessors (`getEffectiveChildEntries`
 * / `getEffectiveNode`), so the delta layer sees exactly what the renderer's
 * live merge sees. When the overlay is empty (or disabled), those accessors
 * pass straight through to the committed `SceneGraph`.
 *
 * Iteration is DFS, parents-before-children from the roots — the same order the
 * {@link DeltaSerializerV2} bulk path relies on so each node attaches to an
 * already-present parent.
 *
 * The effective hierarchy is a rooted forest maintained by {@link LocalScene}.
 */
export function mergedEntries(
  localScene: LocalScene,
  roots = orderedEffectiveChildEntries(localScene, null),
): readonly MergedEntry[] {
  const ordered: MergedEntry[] = [];
  appendMergedForest(localScene, roots, null, ordered);
  return ordered;
}

/**
 * Append one effective subtree — `entry` under `parentId`, then its
 * descendants — to `out`, in the same DFS order {@link mergedEntries} uses.
 * `mergedEntries` is exactly this over every effective root in order.
 */
export function appendMergedSubtree(
  localScene: LocalScene,
  entry: { readonly id: string; readonly node: BaseNode },
  parentId: string | null,
  out: MergedEntry[],
): void {
  appendMergedForest(localScene, [entry], parentId, out);
}

function appendMergedForest(
  localScene: LocalScene,
  roots: readonly { readonly id: string; readonly node: BaseNode }[],
  parentId: string | null,
  out: MergedEntry[],
): void {
  visitSceneHierarchy(roots, (current, parent) => {
    out.push({ node: current.node, parentId: parent?.id ?? parentId });
    return orderedEffectiveChildEntries(localScene, current.id);
  });
}
