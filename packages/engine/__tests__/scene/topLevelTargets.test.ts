import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph, createTestNode } from '../../src/testing';
import {
  componentLayerId,
  filterSceneTargetsToTopLevel,
  filterToTopLevel,
  nodeSceneTargets,
  type SceneTarget,
} from '../../src/scene';

function graphWithAncestors() {
  const graph = createStandaloneSceneGraph();
  for (const [id, parentId] of [
    ['outer', null],
    ['middle', 'outer'],
    ['leaf', 'middle'],
    ['sibling', null],
  ] as const) {
    graph.addNode({ ...createTestNode('frame'), id }, parentId ?? undefined);
  }
  return graph;
}

describe('highest selected targets', () => {
  it('shares full ancestor filtering with node-only operations', () => {
    const graph = graphWithAncestors();
    expect(
      filterToTopLevel(graph, ['leaf', 'outer', 'sibling', 'outer']),
    ).toEqual(['outer', 'sibling']);
    expect(filterToTopLevel(graph, ['leaf', 'sibling'])).toEqual([
      'leaf',
      'sibling',
    ]);
  });

  it('preserves empty and unknown input without treating a missing node as an ancestor', () => {
    const graph = graphWithAncestors();
    expect(filterToTopLevel(graph, [])).toEqual([]);
    expect(filterToTopLevel(graph, ['unknown', 'leaf'])).toEqual([
      'unknown',
      'leaf',
    ]);
  });

  it('compares entire logical path segments within the same owning instance', () => {
    const graph = graphWithAncestors();
    const layer = (instanceId: string, ...segments: string[]): SceneTarget => ({
      kind: 'instance-layer',
      instanceId,
      layerPath: segments.map(componentLayerId),
    });
    const selected = [
      layer('a', 'group', 'label'),
      layer('a', 'group'),
      layer('a', 'group-other', 'label'),
      layer('b', 'group', 'label'),
    ];
    expect(filterSceneTargetsToTopLevel(graph, selected)).toEqual(
      selected.slice(1),
    );
    expect(filterSceneTargetsToTopLevel(graph, [selected[0]!])).toEqual([
      selected[0],
    ]);
  });

  it('does not confuse a component source descendant with an instance occurrence', () => {
    const graph = graphWithAncestors();
    const target: SceneTarget = {
      kind: 'instance-layer',
      instanceId: 'sibling',
      layerPath: [componentLayerId('leaf')],
    };
    expect(
      filterSceneTargetsToTopLevel(graph, [
        ...nodeSceneTargets(['outer']),
        target,
      ]),
    ).toEqual([...nodeSceneTargets(['outer']), target]);
  });
});
