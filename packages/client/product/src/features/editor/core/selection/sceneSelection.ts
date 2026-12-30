import {
  filterMappedSceneTargetsToTopLevel,
  type SceneGraphLike,
  sceneTargetKey,
  type SceneTarget,
  type SceneTargetKey,
} from '@repo/engine/scene';
import { selectedNodeIdsEligibility } from '@repo/renderer/selection';

export interface SceneSelection {
  readonly targets: ReadonlyMap<SceneTargetKey, SceneTarget>;
}

export interface SceneSelectionSnapshot {
  readonly targets: readonly SceneTarget[];
}

export function createSceneSelection(
  targets: Iterable<SceneTarget> = [],
): SceneSelection {
  const byKey = new Map<SceneTargetKey, SceneTarget>();
  for (const target of targets) byKey.set(sceneTargetKey(target), target);
  return { targets: byKey };
}

/** Normalize once at selection writes, so chrome and commands share the same roots. */
export function normalizeSceneSelection(
  selection: SceneSelection,
  graph: SceneGraphLike,
): SceneSelection {
  if (selection.targets.size < 2) return selection;
  const targets = filterMappedSceneTargetsToTopLevel(graph, selection.targets);
  if (targets.length === selection.targets.size) return selection;
  return restoreSceneSelection({ targets });
}

/**
 * Whether two selections name the same targets, optionally in iteration order.
 *
 * A selection is rebuilt from scratch on every write, so identity says nothing
 * about whether anything changed. Continuous gestures, a marquee especially,
 * re-assert the same selection many times a second, and every consumer
 * downstream is woken by the new reference alone. Comparing by content is what
 * lets an unchanged write cost nothing.
 */
export function sceneSelectionEquals(
  left: SceneSelection,
  right: SceneSelection,
  order: 'membership' | 'ordered' = 'membership',
): boolean {
  if (left === right) return true;
  if (left.targets.size !== right.targets.size) return false;
  const keys = order === 'ordered' ? right.targets.keys() : undefined;
  for (const key of left.targets.keys()) {
    if (keys ? keys.next().value !== key : !right.targets.has(key))
      return false;
  }
  return true;
}

export function restoreSceneSelection(
  snapshot: SceneSelectionSnapshot,
): SceneSelection {
  return createSceneSelection(snapshot.targets);
}

export function toggleSceneSelectionTarget(
  selection: SceneSelection,
  target: SceneTarget,
): SceneSelection {
  const key = sceneTargetKey(target);
  const targets = new Map(selection.targets);
  if (!targets.delete(key)) targets.set(key, target);
  return { targets };
}

export function removeSceneSelectionTarget(
  selection: SceneSelection,
  target: SceneTarget,
): SceneSelection {
  const key = sceneTargetKey(target);
  if (!selection.targets.has(key)) return selection;
  const targets = new Map(selection.targets);
  targets.delete(key);
  return { targets };
}

/** Project only concrete nodes for algorithms that cannot address virtual layers. */
export function sceneSelectionNodeIds(
  selection: SceneSelection,
): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const target of selection.targets.values()) {
    if (target.kind === 'node') ids.add(target.nodeId);
  }
  return ids;
}

/** Concrete-node projection for mutations that require every target to qualify. */
export function eligibleSceneSelectionNodeIds(
  selection: SceneSelection,
): ReadonlySet<string> | null {
  const projection = selectedNodeIdsEligibility(selection);
  return projection.eligible ? new Set(projection.values) : null;
}

export function sceneSelectionTargets(
  selection: SceneSelection,
): readonly SceneTarget[] {
  return [...selection.targets.values()];
}

export function captureSceneSelection(
  selection: SceneSelection,
): SceneSelectionSnapshot {
  return {
    targets: sceneSelectionTargets(selection),
  };
}
