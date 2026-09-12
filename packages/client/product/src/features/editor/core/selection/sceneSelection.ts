import {
  filterSceneTargetsToTopLevel,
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
): SceneSelection {
  const byKey = new Map<SceneTargetKey, SceneTarget>();
  let primaryKey: SceneTargetKey | null = null;
  for (const target of targets) {
    primaryKey = sceneTargetKey(target);
    byKey.set(primaryKey, target);
  }
  return { targets: byKey, primaryKey };
}

/** Normalize once at selection writes, so chrome and commands share the same roots. */
export function normalizeSceneSelection(
  selection: SceneSelection,
  graph: SceneGraphLike,
): SceneSelection {
  if (selection.targets.size < 2) return selection;
  const targets = filterSceneTargetsToTopLevel(
    graph,
    selection.targets.values(),
  );
  if (targets.length === selection.targets.size) return selection;
  return restoreSceneSelection({ targets, primaryKey: selection.primaryKey });
}

export function restoreSceneSelection(
  snapshot: SceneSelectionSnapshot,
): SceneSelection {
  const selection = createSceneSelection(snapshot.targets);
  return {
    targets: selection.targets,
    primaryKey:
      snapshot.primaryKey !== null && selection.targets.has(snapshot.primaryKey)
        ? snapshot.primaryKey
        : selection.primaryKey,
  };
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
