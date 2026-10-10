import { describe, expect, it } from 'vitest';
import {
  componentLayerId,
  sceneTargetKey,
  type SceneTarget,
} from '@repo/engine/scene';
import {
  createSceneSelection,
  eligibleSceneSelectionNodeIds,
  restoreSceneSelection,
  sceneSelectionTargets,
  toggleSceneSelectionTarget,
} from '@/features/editor/core/selection/sceneSelection';
const node = (nodeId: string): SceneTarget => ({ kind: 'node', nodeId });
const layer = (instanceId: string, id: string): SceneTarget => ({
  kind: 'instance-layer',
  instanceId,
  layerPath: [componentLayerId(id)],
});
describe('SceneSelection', () => {
  it('does not expose a partial concrete-node set for mixed exact targets', () => {
    expect(
      eligibleSceneSelectionNodeIds(
        createSceneSelection([node('a'), layer('instance', 'label')]),
      ),
    ).toBeNull();
  });
  it('deduplicates independently-created target objects by canonical value identity', () => {
    const selection = createSceneSelection([
      layer('instance', 'label'),
      layer('instance', 'label'),
    ]);
    expect(selection.targets.size).toBe(1);
  });
  it('keeps insertion order without assigning a privileged member', () => {
    expect(
      sceneSelectionTargets(
        createSceneSelection([node('a'), node('b'), node('c')]),
      ),
    ).toEqual([node('a'), node('b'), node('c')]);
  });
  it('toggle adds and removes only the requested member', () => {
    const initial = createSceneSelection([node('a'), node('b')]),
      added = toggleSceneSelectionTarget(initial, node('c')),
      removed = toggleSceneSelectionTarget(added, node('c'));
    expect(sceneSelectionTargets(added)).toEqual([
      node('a'),
      node('b'),
      node('c'),
    ]);
    expect(sceneSelectionTargets(removed)).toEqual([node('a'), node('b')]);
  });
  it('restore preserves exact members independently of object identity', () => {
    const restored = restoreSceneSelection({ targets: [node('a'), node('b')] });
    expect(sceneSelectionTargets(restored)).toEqual([node('a'), node('b')]);
    expect(restored.targets.get(sceneTargetKey(node('a')))).toEqual(node('a'));
  });
});
