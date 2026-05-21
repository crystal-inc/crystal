import { describe, it, expect } from 'vitest';
import { LocalScene } from '@repo/engine/scene';
import type { SceneGraphLike } from '@repo/engine/scene';
import { DraftScene } from '../../../../src/features/ai-preview/DraftScene';
import { applyOpToDraft } from '../../../../src/features/ai-preview/interpreter/applyOpToDraft';

const emptyScene = {
  getNode: () => undefined,
  getChildIds: () => [],
  getChildEntries: () => [],
  getDescendants: () => [],
  getRootIds: () => [],
} as unknown as SceneGraphLike;

describe('interpreter — Group D (invisible lock ops)', () => {
  it.each(['setEscapeLock', 'setEnterLock', 'clearLocks'] as const)('%s does not mutate LocalScene', (kind) => {
    const d = new DraftScene();
    const localScene = new LocalScene(emptyScene);
    const op = kind === 'clearLocks'
      ? { kind, input: { nodeId: 'n1' } }
      : { kind, input: { nodeId: 'n1', parentId: 'p1' } };
    applyOpToDraft(op as never, d, localScene, emptyScene);
    expect(localScene.isEmpty()).toBe(true);
    expect(d.size()).toBe(0);
  });
});
