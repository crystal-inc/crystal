import {
  nodeSceneTarget,
  sceneTargetKey,
  type SceneTarget,
  type SceneTargetKey,
} from '@repo/engine/scene';

export { nodeSceneTarget } from '@repo/engine/scene';

export interface SceneSelection {
  readonly targets: ReadonlyMap<SceneTargetKey, SceneTarget>;
  readonly primaryKey: SceneTargetKey | null;
}

export interface SceneSelectionSnapshot {
  readonly targets: readonly SceneTarget[];
  readonly primaryKey: SceneTargetKey | null;
}

export function nodeSceneTargets(nodeIds: Iterable<string>): SceneTarget[] {
  return [...nodeIds].map(nodeSceneTarget);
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

export function restoreSceneSelection(
  snapshot: SceneSelectionSnapshot,
): SceneSelection {
  const selection = createSceneSelection(snapshot.targets);
  return {
    targets: selection.targets,
    primaryKey:
      snapshot.primaryKey !== null &&
      selection.targets.has(snapshot.primaryKey)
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
