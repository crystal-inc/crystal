import { expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import {
  setEscapeLock,
  setEnterLock,
} from '@/features/editor/core/operations/locks';

it.each([setEscapeLock, setEnterLock])(
  'returns the public failure envelope after the source graph detaches (%#)',
  async (operation) => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `lock-boundary-${crypto.randomUUID()}`,
    });
    const release = attachSceneGraph(doc.getPages()[0]!.sceneGraph);
    release();
    try {
      await expect(
        operation({ nodeId: 'a', parentId: 'frame' }),
      ).resolves.toMatchObject({ ok: false, error: { code: 'lock-failed' } });
    } finally {
      await doc.destroy();
    }
  },
);
