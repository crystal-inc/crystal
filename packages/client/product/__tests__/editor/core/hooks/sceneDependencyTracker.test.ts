import { afterEach, describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  collectSceneTargetDependencies,
  createSceneDependencies,
} from '@/features/editor/core/engine/sceneDependencies';
import { createSceneDependencyTracker } from '@/features/editor/core/hooks/sceneDependencies';

const docs: WorkspaceDoc[] = [];
afterEach(async () => {
  for (const doc of docs.splice(0)) await doc.destroy();
});

/** A selected frame with a descendant, and an unrelated node beside it. */
async function selectedContainer() {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'scene-dependency-tracker',
  });
  docs.push(doc);
  const graph = doc.getPages()[0]!.sceneGraph;
  graph.addNode({ ...createTestNode('frame'), id: 'selected' });
  graph.addNode({ ...createTestNode('frame'), id: 'child' }, 'selected');
  graph.addNode({ ...createTestNode('rect'), id: 'leaf' }, 'child');
  graph.addNode({ ...createTestNode('rect'), id: 'outside' });
  let collections = 0;
  const tracker = createSceneDependencyTracker(doc, graph, {
    collect: (dependencies) => {
      collections += 1;
      collectSceneTargetDependencies(
        graph,
        [{ kind: 'node', nodeId: 'selected' }],
        dependencies,
      );
    },
  });
  tracker.subscribe(() => {});
  const moved = () => tracker.getRevision();
  return { graph, moved, collections: () => collections };
}

describe('scene dependency tracker over a selected container', () => {
  it('does not walk the members of the selected subtree', async () => {
    const { graph } = await selectedContainer();
    const dependencies = createSceneDependencies();
    collectSceneTargetDependencies(
      graph,
      [{ kind: 'node', nodeId: 'selected' }],
      dependencies,
    );
    expect([...dependencies.nodes]).toEqual(['selected']);
    expect([...dependencies.subtreeRoots]).toEqual(['selected']);
  });

  it('moves for an edit, a removal and a move out inside the subtree', async () => {
    const { graph, moved } = await selectedContainer();
    let before = moved();
    graph.updateNode('leaf', { name: 'renamed' });
    expect(moved()).toBeGreaterThan(before);
    before = moved();
    graph.moveNode('leaf', null);
    expect(moved()).toBeGreaterThan(before);
    before = moved();
    graph.removeNode('child');
    expect(moved()).toBeGreaterThan(before);
  });

  it('stays put for edits, additions and removals outside the subtree', async () => {
    const { graph, moved, collections } = await selectedContainer();
    const before = moved();
    const collected = collections();
    graph.updateNode('outside', { name: 'renamed' });
    graph.updateComponent('outside', 'transform', { x: 40 });
    graph.addNode({ ...createTestNode('rect'), id: 'added' }, 'outside');
    graph.removeNode('added');
    expect(moved()).toBe(before);
    expect(collections()).toBe(collected);
  });
});
