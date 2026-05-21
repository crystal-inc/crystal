import { describe, it, expect } from 'vitest';
import * as engine from '@repo/engine';
import { DraftScene } from '../../../../src/features/ai-preview/DraftScene';
import { applyOpToDraft } from '../../../../src/features/ai-preview/interpreter';
import type { SceneGraphLike, BaseNode } from '@repo/engine';

function fakeScene(nodes: BaseNode[]): SceneGraphLike {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return {
    getNode: (id) => byId.get(id),
    getChildIds: (pid) => nodes.filter((n) => n.parentId === pid).map((n) => n.id),
    getDescendants: () => [],
    getRootIds: () => nodes.filter((n) => n.parentId === null).map((n) => n.id),
  } as unknown as SceneGraphLike;
}

describe('interpreter — Group B (structural)', () => {
  it('moveNode on a real node sets virtual parent', () => {
    const a = { ...engine.createNode('rect'), id: 'a', parentId: null };
    const b = { ...engine.createNode('frame'), id: 'b', parentId: null };
    const scene = fakeScene([a as BaseNode, b as BaseNode]);
    const d = new DraftScene();
    applyOpToDraft({ kind: 'moveNode', input: { nodeId: 'a', newParentId: 'b' } }, d, scene);
    expect(d.virtualParentOf('a')).toBe('b');
  });

  it('wrapInContainer creates a ghost frame and virtually reparents targets into it', () => {
    const a = { ...engine.createNode('rect'), id: 'a' };
    const b = { ...engine.createNode('rect'), id: 'b' };
    const scene = fakeScene([a as BaseNode, b as BaseNode]);
    const d = new DraftScene();
    applyOpToDraft({ kind: 'wrapInContainer', input: { nodeIds: ['a', 'b'] } }, d, scene);
    const ghosts = [...d.snapshot().nodes.values()];
    expect(ghosts.length).toBe(1);
    const containerId = ghosts[0].node.id;
    expect(d.virtualParentOf('a')).toBe(containerId);
    expect(d.virtualParentOf('b')).toBe(containerId);
  });

  it('detachInstance records a strip-component-override for the instance component', () => {
    const inst = { ...engine.createNode('frame'), id: 'i1' };
    const scene = fakeScene([inst as BaseNode]);
    const d = new DraftScene();
    applyOpToDraft({ kind: 'detachInstance', input: { instanceId: 'i1' } }, d, scene);
    const overrides = d.overridesFor('i1');
    expect(overrides.length).toBe(1);
    expect(overrides[0].kind).toBe('strip-component-override');
    if (overrides[0].kind === 'strip-component-override') {
      expect(overrides[0].componentKey).toBe('instance');
    }
  });
});
