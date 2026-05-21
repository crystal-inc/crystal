import { describe, it, expect, vi } from 'vitest';
import * as engine from '@repo/engine';
import { LocalScene } from '@repo/engine/scene';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { BaseNode } from '@repo/engine';
import { applyOp } from '@/features/editor/core/preview/applyOp';

function fakeScene(nodes: BaseNode[]): SceneGraphLike {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return {
    getNode: (id) => byId.get(id),
    getChildIds: (pid) => nodes.filter((n) => n.parentId === pid).map((n) => n.id),
    getChildEntries: (pid) => nodes
      .filter((n) => n.parentId === pid)
      .map((n, i) => ({ id: n.id, index: String(i) })),
    getDescendants: () => [],
    getRootIds: () => nodes.filter((n) => n.parentId === null).map((n) => n.id),
  } as unknown as SceneGraphLike;
}

describe('interpreter — Group B (structural)', () => {
  it('wrapInContainer creates a ghost frame and virtually reparents targets into it', () => {
    const a = { ...engine.createNode('rect'), id: 'a' };
    const b = { ...engine.createNode('rect'), id: 'b' };
    const scene = fakeScene([a as BaseNode, b as BaseNode]);
    const localScene = new LocalScene(scene);
    applyOp({ kind: 'wrapInContainer', input: { nodeIds: ['a', 'b'] } }, localScene, scene);
    expect(localScene.size().ghosts).toBe(1);
    const containerId = [...localScene.ghostIds()][0];
    expect(localScene.getEffectiveParentId('a')).toBe(containerId);
    expect(localScene.getEffectiveParentId('b')).toBe(containerId);
  });

  it('moveNode is a no-op in v1 (real-node reparent is out of scope)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const a = { ...engine.createNode('rect'), id: 'a', parentId: null };
    const b = { ...engine.createNode('frame'), id: 'b', parentId: null };
    const scene = fakeScene([a as BaseNode, b as BaseNode]);
    const localScene = new LocalScene(scene);
    applyOp({ kind: 'moveNode', input: { nodeId: 'a', newParentId: 'b' } }, localScene, scene);
    expect(localScene.isEmpty()).toBe(true);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('detachInstance is a no-op in v1 (real-node override is out of scope)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const inst = { ...engine.createNode('frame'), id: 'i1' };
    const scene = fakeScene([inst as BaseNode]);
    const localScene = new LocalScene(scene);
    applyOp({ kind: 'detachInstance', input: { instanceId: 'i1' } }, localScene, scene);
    expect(localScene.isEmpty()).toBe(true);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
