import { describe, it, expect } from 'vitest';
import { getCreationDefinitionByType, createNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { maybeCleanupNode } from '@repo/engine/operations';

describe('CreationHandler click-create config plumbing', () => {
  it('rect uses viewport-box creation interaction', () => {
    expect(getCreationDefinitionByType('rect').interaction).toEqual({
      kind: 'viewport-box',
      click: {
        size: {
          kind: 'responsive-max',
          maxSize: { width: 100, height: 100 },
        },
        anchor: 'center',
      },
      drag: { geometry: 'bounds', captureContainedSiblings: false },
    });
  });

  it('text uses content-driven auto-both click and fixed bounds drag interaction', () => {
    expect(getCreationDefinitionByType('text').interaction).toEqual({
      kind: 'text-box',
      click: {
        layout: 'content-driven',
        autoResize: 'auto-both',
      },
      drag: {
        geometry: 'bounds',
        autoResize: 'fixed',
        captureContainedSiblings: false,
      },
    });
  });
});

describe('CreationHandler.finalize cleanup contract', () => {
  // The handler's finalize() invokes maybeCleanupNode. This test guards the
  // contract that maybeCleanupNode is the right primitive: a zero-width rect
  // that somehow lands in the graph after creation is removed by the cleanup.
  it('zero-width rect is removed by maybeCleanupNode', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    graph.addNode(node);
    // Drive to zero post-add to bypass any factory-side validation.
    graph.updateComponent(node.id, 'transform', { width: 0 });
    expect(maybeCleanupNode(graph, node.id)).toBe(true);
    expect(graph.getNode(node.id)).toBeUndefined();
  });

  it('healthy rect is kept by maybeCleanupNode', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    graph.addNode(node);
    expect(maybeCleanupNode(graph, node.id)).toBe(false);
    expect(graph.getNode(node.id)).toBeDefined();
  });
});
