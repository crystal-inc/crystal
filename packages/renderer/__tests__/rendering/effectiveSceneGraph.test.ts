import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { effectiveSceneGraph } from '../../src/rendering/helpers/effectiveSceneGraph';

describe('effectiveSceneGraph enumeration', () => {
  it('uses the same effective values as point reads, including previews and ghosts', () => {
    const graph = createStandaloneSceneGraph();
    const original = createNode('frame');
    const hidden = createNode('rect');
    const parent = createNode('frame');
    graph.addNode(original);
    graph.addNode(hidden);
    graph.addNode(parent);
    const local = new LocalScene(graph);
    const owner = local.forOwner(Symbol('preview'));
    owner.overrideNode(original.id, { appearance: { visible: false } });
    owner.setHidden(hidden.id, true);
    owner.reparent(original.id, parent.id);
    const ghost = createNode('frame');
    owner.addGhost(ghost, null);
    const view = effectiveSceneGraph(
      graph,
      local,
      new Map([[original.id, { x: 41 }]]),
    );
    const all = view.getAllNodes();
    expect([...all.keys()]).toEqual([original.id, parent.id, ghost.id]);
    for (const [id, node] of all) expect(node).toEqual(view.getNode(id));
    expect(all.get(original.id)?.parentId).toBe(parent.id);
    expect(all.get(original.id)?.components.transform.x).toBe(41);
    expect(all.get(original.id)?.components.appearance.visible).toBe(false);
    owner.clear();
    expect([...view.getAllNodes().keys()]).toEqual([
      original.id,
      hidden.id,
      parent.id,
    ]);
    expect(all.has(ghost.id)).toBe(true);
  });
  it('enumerates a ghost shadowing a committed ID once with owner precedence', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('frame');
    graph.addNode(node);
    const local = new LocalScene(graph);
    const a = local.forOwner('a');
    const b = local.forOwner('b');
    a.addGhost({ ...node, name: 'first' }, null);
    b.addGhost({ ...node, name: 'second' }, null);
    const view = effectiveSceneGraph(graph, local);
    expect([...view.getAllNodes().values()]).toEqual([view.getNode(node.id)]);
    expect(view.getAllNodes().get(node.id)?.name).toBe(
      view.getNode(node.id)?.name,
    );
    b.clear();
    expect(view.getAllNodes().get(node.id)?.name).toBe('first');
  });
});
