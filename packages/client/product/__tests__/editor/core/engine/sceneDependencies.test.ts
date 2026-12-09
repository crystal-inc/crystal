import { describe, expect, it } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import {
  collectSceneTargetDependencies,
  createSceneDependencies,
  isSceneChangeAffected,
} from '@/features/editor/core/engine/sceneDependencies';

function scene() {
  const graph = createStandaloneSceneGraph();
  graph.addNode({ ...createTestNode('frame'), id: 'root' });
  graph.addNode({ ...createTestNode('frame'), id: 'child' }, 'root');
  graph.addNode({ ...createTestNode('rect'), id: 'grandchild' }, 'child');
  graph.addNode({ ...createTestNode('rect'), id: 'outside' });
  const dependencies = createSceneDependencies();
  dependencies.subtreeRoots.add('root');
  dependencies.nodes.add('child');
  dependencies.nodes.add('removed');
  return { graph, dependencies };
}

describe('isSceneChangeAffected', () => {
  it('is affected by a read node, a removed one, a root, or anything under a root', () => {
    const { graph, dependencies } = scene();
    for (const id of ['child', 'removed', 'root', 'grandchild']) {
      expect(isSceneChangeAffected(graph, dependencies, [id])).toBe(true);
    }
  });

  it('is not affected by a node outside every covered root', () => {
    const { graph, dependencies } = scene();
    expect(isSceneChangeAffected(graph, dependencies, ['outside'])).toBe(false);
    expect(isSceneChangeAffected(graph, dependencies, [])).toBe(false);
  });

  it('is affected by a node added to a read child list', () => {
    const { graph, dependencies } = scene();
    dependencies.childLists.add(null);
    expect(isSceneChangeAffected(graph, dependencies, ['outside'])).toBe(true);
  });
});

describe('collectSceneTargetDependencies', () => {
  it("records a container target's ancestors, not only its subtree", () => {
    const { graph } = scene();
    const dependencies = createSceneDependencies();
    collectSceneTargetDependencies(
      graph,
      [{ kind: 'node', nodeId: 'child' }],
      dependencies,
    );
    expect(isSceneChangeAffected(graph, dependencies, ['root'])).toBe(true);
    expect(isSceneChangeAffected(graph, dependencies, ['grandchild'])).toBe(
      true,
    );
    expect(isSceneChangeAffected(graph, dependencies, ['outside'])).toBe(false);
  });
});

describe('deep ancestor chains', () => {
  function chain(
    graph: ReturnType<typeof createStandaloneSceneGraph>,
    prefix: string,
    depth: number,
  ) {
    graph.batchUpdate(() => {
      for (let i = 0; i < depth; i++)
        graph.addNode(
          { ...createTestNode('frame'), id: prefix + i },
          i ? prefix + (i - 1) : undefined,
        );
    });
    return prefix + (depth - 1);
  }

  it('a change at the root of a 3000-deep chain affects the selected leaf', () => {
    const graph = createStandaloneSceneGraph();
    const leaf = chain(graph, 'a', 3000);
    const dependencies = createSceneDependencies();
    collectSceneTargetDependencies(
      graph,
      [{ kind: 'node', nodeId: leaf }],
      dependencies,
    );
    expect(isSceneChangeAffected(graph, dependencies, ['a0'])).toBe(true);
    expect(isSceneChangeAffected(graph, dependencies, ['a1024'])).toBe(true);
  });

  it('judges a deep change exactly: under a covered root, or not', () => {
    const graph = createStandaloneSceneGraph();
    const covered = chain(graph, 'a', 3000);
    const other = chain(graph, 'b', 3000);
    const dependencies = createSceneDependencies();
    dependencies.subtreeRoots.add('a0');
    expect(isSceneChangeAffected(graph, dependencies, [covered])).toBe(true);
    expect(isSceneChangeAffected(graph, dependencies, [other, 'b1500'])).toBe(
      false,
    );
  });
});
