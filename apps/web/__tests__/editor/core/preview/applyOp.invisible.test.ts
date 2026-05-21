import { describe, it, expect } from 'vitest';
import { LocalScene } from '@repo/engine/scene';
import type { SceneGraphLike } from '@repo/engine/scene';
import { applyOp } from '@/features/editor/core/preview/applyOp';

const emptyScene = {
  getNode: () => undefined,
  getChildIds: () => [],
  getChildEntries: () => [],
  getDescendants: () => [],
  getRootIds: () => [],
} as unknown as SceneGraphLike;

describe('interpreter — Group D (invisible lock ops)', () => {
  it.each(['setEscapeLock', 'setEnterLock', 'clearLocks'] as const)('%s does not mutate LocalScene', (kind) => {
    const localScene = new LocalScene(emptyScene);
    const op = kind === 'clearLocks'
      ? { kind, input: { nodeId: 'n1' } }
      : { kind, input: { nodeId: 'n1', parentId: 'p1' } };
    applyOp(op as never, localScene, emptyScene);
    expect(localScene.isEmpty()).toBe(true);
  });
});
