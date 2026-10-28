import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { renderWithDoc } from '../../../_test-utils';
import {
  setEscapeLock,
  setEnterLock,
  clearLocks,
} from '@/features/editor/core/operations/locks';
import { useFrameLockStore } from '@/features/editor/core/stores/frameLock';
import { createNode } from '@repo/engine/nodes';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';

beforeEach(() => {
  useFrameLockStore.setState({ locks: new Map() });
});

const releaseScenes: Array<() => void> = [];
afterEach(() => {
  for (const release of releaseScenes.splice(0)) release();
});

async function renderLocksDoc() {
  const result = await renderWithDoc(<div />, {
    setup: async (doc) => {
      await doc.atomic('seed', () => {
        const graph = doc.getPages()[0]!.sceneGraph;
        graph.addNode({
          ...createNode('frame', {
            transform: { x: 0, y: 0, width: 300, height: 300, rotation: 0 },
          }),
          id: 'frame-1',
        });
        graph.addNode({
          ...createNode('rect', {
            transform: { x: 50, y: 50, width: 100, height: 100, rotation: 0 },
          }),
          id: 'inside-node',
        });
        graph.addNode({
          ...createNode('rect', {
            transform: { x: 500, y: 500, width: 100, height: 100, rotation: 0 },
          }),
          id: 'outside-node',
        });
      });
    },
  });
  releaseScenes.push(attachSceneGraph(result.doc.getPages()[0]!.sceneGraph));
  return result;
}

describe('locks (canonical)', () => {
  it('setEscapeLock records a Layers escape lock for an inside node', async () => {
    await renderLocksDoc();
    const r = await setEscapeLock({
      nodeId: 'inside-node',
      parentId: 'frame-1',
    });
    expect(r.ok).toBe(true);
    expect(
      useFrameLockStore.getState().isEscapeLocked('inside-node', 'frame-1'),
    ).toBe(true);
  });

  it('setEscapeLock records a Layers escape lock for an outside node', async () => {
    await renderLocksDoc();
    const r = await setEscapeLock({
      nodeId: 'outside-node',
      parentId: 'frame-1',
    });
    expect(r.ok).toBe(true);
    expect(
      useFrameLockStore.getState().isEscapeLocked('outside-node', 'frame-1'),
    ).toBe(true);
  });

  it('setEnterLock records a Layers enter lock for an outside node', async () => {
    await renderLocksDoc();
    const r = await setEnterLock({
      nodeId: 'outside-node',
      parentId: 'frame-1',
    });
    expect(r.ok).toBe(true);
    expect(
      useFrameLockStore.getState().isEnterLocked('outside-node', 'frame-1'),
    ).toBe(true);
  });

  it('setEnterLock records a Layers enter lock for an inside node', async () => {
    await renderLocksDoc();
    const r = await setEnterLock({
      nodeId: 'inside-node',
      parentId: 'frame-1',
    });
    expect(r.ok).toBe(true);
    expect(
      useFrameLockStore.getState().isEnterLocked('inside-node', 'frame-1'),
    ).toBe(true);
  });

  it('clearLocks removes a lock for a node', async () => {
    await renderLocksDoc();
    useFrameLockStore.getState().setLock('inside-node', 'frame-1', 'escape');
    const r = await clearLocks({ nodeId: 'inside-node' });
    expect(r.ok).toBe(true);
    expect(useFrameLockStore.getState().locks.has('inside-node')).toBe(false);
  });

  it('clearLocks returns ok when no lock exists for node', async () => {
    await renderLocksDoc();
    const r = await clearLocks({ nodeId: 'nonexistent-node' });
    expect(r.ok).toBe(true);
  });
});
