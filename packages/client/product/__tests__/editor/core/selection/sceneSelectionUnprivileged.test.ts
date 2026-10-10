import { expect, it } from 'vitest';
import { nodeSceneTarget } from '@repo/engine/scene';
import {
  captureSceneSelection,
  createSceneSelection,
  restoreSceneSelection,
  sceneSelectionEquals,
  sceneSelectionTargets,
  toggleSceneSelectionTarget,
} from '@/features/editor/core/selection/sceneSelection';

it('represents equal members without a privileged target in live state or history', () => {
  const targets = [nodeSceneTarget('a'), nodeSceneTarget('b')];
  const selection = createSceneSelection(targets),
    snapshot = captureSceneSelection(selection);
  expect(Object.keys(selection)).toEqual(['targets']);
  expect(Object.keys(snapshot)).toEqual(['targets']);
  expect(sceneSelectionTargets(restoreSceneSelection(snapshot))).toEqual(
    targets,
  );
});
it('toggling a member does not assign a special role to a surviving member', () => {
  const a = nodeSceneTarget('a'),
    b = nodeSceneTarget('b'),
    c = nodeSceneTarget('c');
  const initial = createSceneSelection([a, b]);
  const added = toggleSceneSelectionTarget(initial, c),
    removed = toggleSceneSelectionTarget(added, c);
  expect(Object.keys(added)).toEqual(['targets']);
  expect(Object.keys(removed)).toEqual(['targets']);
  expect(sceneSelectionTargets(removed)).toEqual([a, b]);
  expect(sceneSelectionEquals(initial, removed)).toBe(true);
});
