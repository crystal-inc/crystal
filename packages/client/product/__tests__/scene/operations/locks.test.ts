import { afterEach, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createNode } from '@repo/engine/nodes';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useFrameLockStore } from '@/features/editor/core/stores/frameLock';
import {
  setEscapeLock,
  setEnterLock,
  clearLocks,
} from '@/features/editor/core/operations/locks';

afterEach(() => {
  setCurrentDoc(null);
  useFrameLockStore.setState({ locks: new Map() });
});

it('keeps Layers parenting locks as session state inside an existing document action', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: `lock-session-${crypto.randomUUID()}`,
  });
  setCurrentDoc(doc);
  const graph = doc.getPages()[0]!.sceneGraph;
  const detach = attachSceneGraph(graph);
  try {
    await doc.atomic('seed', () => {
      graph.addNode({ ...createNode('frame'), id: 'frame' });
      graph.addNode({ ...createNode('rect'), id: 'node' });
    });
    const undoBefore = doc.undo.undoStackLength;
    await doc.atomic('Layers reparent', async () => {
      expect(
        await setEscapeLock({ nodeId: 'node', parentId: 'frame' }),
      ).toEqual({ ok: true });
      expect(useFrameLockStore.getState().isEscapeLocked('node', 'frame')).toBe(
        true,
      );
      expect(await setEnterLock({ nodeId: 'node', parentId: 'frame' })).toEqual(
        { ok: true },
      );
      expect(useFrameLockStore.getState().isEnterLocked('node', 'frame')).toBe(
        true,
      );
      expect(await clearLocks({ nodeId: 'node' })).toEqual({ ok: true });
      expect(useFrameLockStore.getState().locks.size).toBe(0);
    });
    expect(doc.undo.undoStackLength).toBe(undoBefore);
  } finally {
    detach();
    setCurrentDoc(null);
    await doc.destroy();
  }
});
