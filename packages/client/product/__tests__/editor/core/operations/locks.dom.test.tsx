import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderWithDoc } from '../../../_test-utils';
import {
  setEscapeLock,
  setEnterLock,
  clearLocks,
} from '@/features/editor/core/operations/locks';
import { useFrameLockStore } from '@/features/editor/core/stores/frameLock';
import { useSceneStore } from '@/features/editor/core/stores/scene';

vi.mock('@repo/engine/geometry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@repo/engine/geometry')>()),
  getNodeWorldBounds: vi.fn((_graph: unknown, nodeId: string) => {
    if (nodeId === 'inside-node')
      return { x: 50, y: 50, width: 100, height: 100 };
    if (nodeId === 'outside-node')
      return { x: 500, y: 500, width: 100, height: 100 };
    if (nodeId === 'frame-1') return { x: 0, y: 0, width: 300, height: 300 };
    return { x: 0, y: 0, width: 0, height: 0 };
  }),
  overlapsFrame: vi.fn(
    (
      itemBounds: { x: number; y: number; width: number; height: number },
      frameBounds: { x: number; y: number; width: number; height: number },
    ) => {
      const cx = itemBounds.x + itemBounds.width / 2;
      const cy = itemBounds.y + itemBounds.height / 2;
      return (
        cx >= frameBounds.x &&
        cx <= frameBounds.x + frameBounds.width &&
        cy >= frameBounds.y &&
        cy <= frameBounds.y + frameBounds.height
      );
    },
  ),
}));

vi.mock('@repo/renderer/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@repo/renderer/config')>()),
  DROP_OVERLAP_THRESHOLD: 0.5,
}));

function mockGraph(ids: string[]) {
  const nodeMap = new Map(ids.map((id) => [id, { id }]));
  return { getNode: (id: string) => nodeMap.get(id), getVersion: () => 0 };
}

beforeEach(() => {
  useFrameLockStore.setState({ locks: new Map() });
  useSceneStore.setState({
    graph: mockGraph(['inside-node', 'outside-node', 'frame-1']) as never,
  });
});

describe('locks (canonical)', () => {
  it('setEscapeLock records an escape lock when node overlaps frame', async () => {
    await renderWithDoc(<div />);
    const r = await setEscapeLock({
      nodeId: 'inside-node',
      parentId: 'frame-1',
    });
    expect(r.ok).toBe(true);
    expect(
      useFrameLockStore.getState().isEscapeLocked('inside-node', 'frame-1'),
    ).toBe(true);
  });

  it('setEscapeLock returns ok without locking when node does not overlap frame', async () => {
    await renderWithDoc(<div />);
    const r = await setEscapeLock({
      nodeId: 'outside-node',
      parentId: 'frame-1',
    });
    expect(r.ok).toBe(true);
    expect(useFrameLockStore.getState().locks.has('outside-node')).toBe(false);
  });

  it('setEnterLock records an enter lock when node does not overlap frame', async () => {
    await renderWithDoc(<div />);
    const r = await setEnterLock({
      nodeId: 'outside-node',
      parentId: 'frame-1',
    });
    expect(r.ok).toBe(true);
    expect(
      useFrameLockStore.getState().isEnterLocked('outside-node', 'frame-1'),
    ).toBe(true);
  });

  it('setEnterLock returns ok without locking when node already overlaps frame', async () => {
    await renderWithDoc(<div />);
    const r = await setEnterLock({
      nodeId: 'inside-node',
      parentId: 'frame-1',
    });
    expect(r.ok).toBe(true);
    expect(useFrameLockStore.getState().locks.has('inside-node')).toBe(false);
  });

  it('clearLocks removes a lock for a node', async () => {
    await renderWithDoc(<div />);
    useFrameLockStore.getState().setLock('inside-node', 'frame-1', 'escape');
    const r = await clearLocks({ nodeId: 'inside-node' });
    expect(r.ok).toBe(true);
    expect(useFrameLockStore.getState().locks.has('inside-node')).toBe(false);
  });

  it('clearLocks returns ok when no lock exists for node', async () => {
    await renderWithDoc(<div />);
    const r = await clearLocks({ nodeId: 'nonexistent-node' });
    expect(r.ok).toBe(true);
  });
});
