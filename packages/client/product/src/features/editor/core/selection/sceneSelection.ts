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
  readonly primaryKey: SceneTargetKey | null;
}

export interface SceneSelectionSnapshot {
  readonly targets: readonly SceneTarget[];
  readonly primaryKey: SceneTargetKey | null;
}

export function createSceneSelection(
  targets: Iterable<SceneTarget> = [],
  preferredPrimaryKey?: SceneTargetKey | null,
): SceneSelection {
  const byKey = new Map<SceneTargetKey, SceneTarget>();
  let primaryKey: SceneTargetKey | null = null;
  for (const target of targets) {
    primaryKey = sceneTargetKey(target);
    byKey.set(primaryKey, target);
  }
  return {
    targets: byKey,
    primaryKey:
      preferredPrimaryKey != null && byKey.has(preferredPrimaryKey)
        ? preferredPrimaryKey
        : primaryKey,
  };
}

/** Normalize once at selection writes, so chrome and commands share the same roots. */
export function normalizeSceneSelection(
  selection: SceneSelection,
  graph: SceneGraphLike,
): SceneSelection {
  if (selection.targets.size < 2) return selection;
  const targets = filterMappedSceneTargetsToTopLevel(graph, selection.targets);
  if (targets.length === selection.targets.size) return selection;
  return restoreSceneSelection({ targets, primaryKey: selection.primaryKey });
}

/**
 * Whether two selections name the same targets with the same primary.
 *
 * A selection is rebuilt from scratch on every write, so identity says nothing
 * about whether anything changed. Continuous gestures — a marquee especially —
 * re-assert the same selection many times a second, and every consumer
 * downstream is woken by the new reference alone. Comparing by content is what
 * lets an unchanged write cost nothing.
 */
export function sceneSelectionEquals(
  left: SceneSelection,
  right: SceneSelection,
): boolean {
  if (left === right) return true;
  if (left.primaryKey !== right.primaryKey) return false;
  if (left.targets.size !== right.targets.size) return false;
  for (const key of left.targets.keys()) {
    if (!right.targets.has(key)) return false;
  }
  return true;
}

export function restoreSceneSelection(
  snapshot: SceneSelectionSnapshot,
): SceneSelection {
  return createSceneSelection(snapshot.targets, snapshot.primaryKey);
}

export function toggleSceneSelectionTarget(
  selection: SceneSelection,
  target: SceneTarget,
): SceneSelection {
  const key = sceneTargetKey(target);
  const targets = new Map(selection.targets);
  if (!targets.delete(key)) {
    targets.set(key, target);
    return { targets, primaryKey: key };
  }
  return {
    targets,
    primaryKey:
      selection.primaryKey === key
        ? (lastKey(targets) ?? null)
        : selection.primaryKey,
  };
}

export function removeSceneSelectionTarget(
  selection: SceneSelection,
  target: SceneTarget,
): SceneSelection {
  const key = sceneTargetKey(target);
  if (!selection.targets.has(key)) return selection;

  const targets = new Map(selection.targets);
  targets.delete(key);
  return {
    targets,
    primaryKey:
      selection.primaryKey === key
        ? (lastKey(targets) ?? null)
        : selection.primaryKey,
  };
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
    primaryKey: selection.primaryKey,
  };
}

function lastKey(
  targets: ReadonlyMap<SceneTargetKey, SceneTarget>,
): SceneTargetKey | undefined {
  let last: SceneTargetKey | undefined;
  for (const key of targets.keys()) last = key;
  return last;
}
