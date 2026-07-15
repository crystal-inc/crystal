import { describe, it, expect } from 'vitest';
import { LocalScene } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { getMergedChildEntries } from '../../src/rendering/helpers/mergedChildren';

describe('getMergedChildEntries', () => {
  it('returns SceneGraph child entries when localScene is null', () => {
    const graph = createStandaloneSceneGraph();
    const a = createNode('rect');
    const b = createNode('rect');
    graph.addNode(a);
    graph.addNode(b);
    const entries = getMergedChildEntries(null, graph, null);
    expect(entries.map((e) => e.id)).toEqual([a.id, b.id]);
  });

  it('delegates to localScene.getEffectiveChildEntries when present', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect');
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('rect');
    local.forOwner('test').addGhost(ghost, null, 'z9');
    const entries = getMergedChildEntries(null, graph, local);
    expect(entries.map((e) => e.id)).toEqual([real.id, ghost.id]);
  });
});
