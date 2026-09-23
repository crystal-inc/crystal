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
    const selection = createSceneSelection([
      node('a'),
      layer('instance', 'label'),
    ]);

    expect(eligibleSceneSelectionNodeIds(selection)).toBeNull();
  });

  it('deduplicates independently-created target objects by canonical value identity', () => {
    const first = layer('instance', 'label');
    const sameValue = layer('instance', 'label');

    const selection = createSceneSelection([first, sameValue]);

    expect(selection.targets.size).toBe(1);
    expect(selection.primaryKey).toBe(sceneTargetKey(sameValue));
  });

  it('keeps insertion order and makes the last selected target primary', () => {
    const selection = createSceneSelection([node('a'), node('b'), node('c')]);

    expect(sceneSelectionTargets(selection)).toEqual([
      node('a'),
      node('b'),
      node('c'),
    ]);
    expect(selection.primaryKey).toBe(sceneTargetKey(node('c')));
  });

  it('toggle adds as primary and removing primary falls back to the last remaining target', () => {
    const initial = createSceneSelection([node('a'), node('b')]);
    const added = toggleSceneSelectionTarget(initial, node('c'));
    const removed = toggleSceneSelectionTarget(added, node('c'));

    expect(added.primaryKey).toBe(sceneTargetKey(node('c')));
    expect(sceneSelectionTargets(removed)).toEqual([node('a'), node('b')]);
    expect(removed.primaryKey).toBe(sceneTargetKey(node('b')));
  });

  it('preserves a valid preferred primary and falls back when it is absent', () => {
    const targets = [node('a'), node('b')];
    expect(
      createSceneSelection(targets, sceneTargetKey(node('a'))).primaryKey,
    ).toBe(sceneTargetKey(node('a')));
    expect(
      createSceneSelection(targets, sceneTargetKey(node('removed'))).primaryKey,
    ).toBe(sceneTargetKey(node('b')));
    expect(
      createSceneSelection([], sceneTargetKey(node('removed'))).primaryKey,
    ).toBeNull();
  });

  it('restore preserves the explicit primary independently of object identity', () => {
    const restored = restoreSceneSelection({
      targets: [node('a'), node('b')],
      primaryKey: sceneTargetKey(node('a')),
    });

    expect(restored.primaryKey).toBe(sceneTargetKey(node('a')));
    expect(restored.targets.get(sceneTargetKey(node('a')))).toEqual(node('a'));
  });
});
