import type { SceneGraphLike, LocalScene, LocalSceneChildEntry } from '@repo/engine/scene';

export function getMergedChildEntries(
  parentId: string | null,
  mainScene: SceneGraphLike,
  localScene: LocalScene | null,
): readonly LocalSceneChildEntry[] {
  if (localScene) return localScene.getEffectiveChildEntries(parentId);
  return mainScene.getChildEntries(parentId).map((e) => ({
    id: e.id,
    index: e.index,
    node: mainScene.getNode(e.id)!,
  }));
}
