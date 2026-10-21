import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph, createTestNode } from '@repo/engine/testing';
import {
  createBehaviorDependencies,
  isBehaviorComponentChangeAffected,
  isBehaviorScopeAffected,
} from '@/features/editor/core/operations/behavior/behaviorScope';

function scene() {
  const graph = createStandaloneSceneGraph();
  graph.addNode({ ...createTestNode('frame'), id: 'root' });
  graph.addNode({ ...createTestNode('frame'), id: 'child' }, 'root');
  graph.addNode({ ...createTestNode('rect'), id: 'grandchild' }, 'child');
  graph.addNode({ ...createTestNode('rect'), id: 'outside' });
  const dependencies = createBehaviorDependencies();
  dependencies.subtreeRoots.add('root');
  dependencies.nodes.add('child');
  dependencies.nodes.add('removed');
  return { graph, dependencies };
}

describe('isBehaviorScopeAffected', () => {
  it('is affected by a read node, a removed one, a root, or anything under a root', () => {
    const { graph, dependencies } = scene();
    for (const id of ['child', 'removed', 'root', 'grandchild']) {
      expect(isBehaviorScopeAffected(graph, dependencies, [id])).toBe(true);
    }
  });

  it('is not affected by a node outside every covered root', () => {
    const { graph, dependencies } = scene();
    expect(isBehaviorScopeAffected(graph, dependencies, ['outside'])).toBe(false);
    expect(isBehaviorScopeAffected(graph, dependencies, [])).toBe(false);
  });
});

describe('isBehaviorComponentChangeAffected', () => {
  const change = (overrides: object) => ({
    pageId: 'p',
    nodeIds: new Set<string>(['outside']),
    componentSetIds: new Set<string>(),
    ...overrides,
  });

  it('ignores every component change while no instance is listed', () => {
    const { graph, dependencies } = scene();
    expect(
      isBehaviorComponentChangeAffected(graph, dependencies, change({ nodeIds: undefined })),
    ).toBe(false);
  });

  it('reacts to a listed set, a listed instance or a whole-page rebuild only', () => {
    const { graph, dependencies } = scene();
    dependencies.instances.add('inst');
    dependencies.componentSets.add('set');
    expect(isBehaviorComponentChangeAffected(graph, dependencies, change({}))).toBe(false);
    expect(
      isBehaviorComponentChangeAffected(
        graph,
        dependencies,
        change({ componentSetIds: new Set(['set']) }),
      ),
    ).toBe(true);
    expect(
      isBehaviorComponentChangeAffected(
        graph,
        dependencies,
        change({ dependentInstances: [{ pageId: 'p', nodeId: 'inst' }] }),
      ),
    ).toBe(true);
    expect(
      isBehaviorComponentChangeAffected(graph, dependencies, change({ nodeIds: undefined })),
    ).toBe(true);
  });
});
