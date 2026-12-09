import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyOps,
  CompactDocumentState,
  encodeSnapshot,
  type DocumentOp,
} from '@repo/document-ops';
import * as hierarchyProjection from '../../src/scene/hierarchyProjection';
import { CompactDocument, CompactSceneGraph } from '../../src/compact';
import type { SceneGraphLike } from '../../src/scene/SceneGraphLike';
import { createStandaloneSceneGraph, createTestNode } from '../../src/testing';

// Removing a subtree orphans nobody, so it keeps a canonical forest canonical.
// Projecting the whole page for each removal made a loop of k removals (an
// agent patch, an import's release) cost k × page.

vi.mock('../../src/scene/hierarchyProjection', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../src/scene/hierarchyProjection')
    >();
  return { ...actual, projectParentLinks: vi.fn(actual.projectParentLinks) };
});
const projectParentLinks = vi.mocked(hierarchyProjection.projectParentLinks);

afterEach(() => vi.clearAllMocks());

type Graph = SceneGraphLike & {
  addNode(
    node: ReturnType<typeof createTestNode>,
    parentId?: string | null,
  ): void;
  removeNode(id: string): void;
  removeNodeOnly(id: string): void;
  batchUpdate(fn: () => void): void;
};

const ROOTS = 50;

/** ROOTS frames, each holding a frame that holds a rect. */
function seed(graph: Graph) {
  const roots: { id: string; child: string; leaf: string }[] = [];
  graph.batchUpdate(() => {
    for (let i = 0; i < ROOTS; i++) {
      const root = createTestNode('frame');
      const child = createTestNode('frame');
      const leaf = createTestNode('rect');
      graph.addNode(root, null);
      graph.addNode(child, root.id);
      graph.addNode(leaf, child.id);
      roots.push({ id: root.id, child: child.id, leaf: leaf.id });
    }
  });
  return roots;
}

function compactGraph(): { graph: Graph; dispose: () => void } {
  const state = new CompactDocumentState();
  const ops: DocumentOp[] = [
    {
      op: 'create',
      kind: 'page',
      id: 'p',
      props: {
        'sys:name': 'Page',
        'sys:placement': { parentId: null, index: 'a0' },
      },
    },
  ];
  if (
    applyOps(state, { opId: 'seed', baseSeq: 0, ops }, 1).status !== 'accepted'
  )
    throw new Error('seed refused');
  const doc = new CompactDocument(
    CompactDocument.fromSnapshot(encodeSnapshot(state, { clocks: true }))
      .committed,
    { clientID: 11, outbox: { send: () => {} } },
  );
  const graph = new CompactSceneGraph(doc, 'p');
  return {
    graph: graph as unknown as Graph,
    dispose: () => {
      graph.destroy();
      doc.destroy();
    },
  };
}

function yjsGraph(): { graph: Graph; dispose: () => void } {
  const graph = createStandaloneSceneGraph();
  return { graph: graph as unknown as Graph, dispose: () => graph.destroy() };
}

describe.each([
  ['SceneGraph', yjsGraph],
  ['CompactSceneGraph', compactGraph],
])('%s: removing subtrees one write at a time', (_name, open) => {
  it('never projects the page', () => {
    const { graph, dispose } = open();
    const roots = seed(graph);
    projectParentLinks.mockClear();

    for (const root of roots.slice(0, ROOTS / 2)) graph.removeNode(root.id);

    expect(projectParentLinks).not.toHaveBeenCalled();
    const kept = roots.slice(ROOTS / 2);
    expect(graph.getRootIds()).toEqual(kept.map((root) => root.id));
    expect(graph.getAllNodes().size).toBe(kept.length * 3);
    for (const root of roots.slice(0, ROOTS / 2)) {
      expect(graph.getNode(root.child)).toBeUndefined();
      expect(graph.getChildIds(root.child)).toEqual([]);
    }
    expect(graph.getChildIds(kept[0]!.id)).toEqual([kept[0]!.child]);
    dispose();
  });

  it('re-roots the children a removal leaves behind', () => {
    const { graph, dispose } = open();
    const [root] = seed(graph);
    projectParentLinks.mockClear();

    graph.removeNodeOnly(root!.id);

    // The orphaned child is projected to the page root.
    expect(graph.getNode(root!.child)?.parentId).toBeNull();
    expect(graph.getRootIds()).toContain(root!.child);
    expect(graph.getChildIds(root!.child)).toEqual([root!.leaf]);
    dispose();
  });
});
