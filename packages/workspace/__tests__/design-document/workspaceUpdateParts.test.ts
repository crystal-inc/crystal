import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { createNode } from '@repo/engine/nodes';
import { WorkspaceTesting } from '../../src/testing';
import { createWorkspaceUpdateParts } from '../../src/design-document/workspaceUpdateParts';

function shape(doc: Awaited<ReturnType<typeof WorkspaceTesting.open>>) {
  return doc.getPages().map((page) => ({
    id: page.id,
    nodes: [...page.sceneGraph.getAllNodes()]
      .map(([id, node]) => [id, node.parentId, node.name, { ...node.components.transform }] as const)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  }));
}

describe('workspace update parts', () => {
  it('apply in order to the state the whole update gives, never showing a node without its fields', async () => {
    const base = await WorkspaceTesting.open({ workspaceId: 'parts-base' });
    const graph = base.getPages()[0]!.sceneGraph;
    graph.batchUpdate(() => {
      for (const id of ['keep', 'gone']) {
        const node = createNode('frame', { transform: { x: 0, y: 0, width: 10, height: 10 } });
        node.id = id;
        graph.addNode(node);
      }
    });
    const seed = Y.encodeStateAsUpdate(base.ydoc);
    const writer = await WorkspaceTesting.openFromUpdate({ workspaceId: 'parts-writer' }, seed);
    const whole = await WorkspaceTesting.openFromUpdate({ workspaceId: 'parts-whole' }, seed);
    const parted = await WorkspaceTesting.openFromUpdate({ workspaceId: 'parts-parted' }, seed);
    try {
      const before = Y.encodeStateVector(writer.ydoc);
      const target = writer.getPages()[0]!.sceneGraph;
      writer.ydoc.transact(() => {
        for (let i = 0; i < 300; i += 1) {
          const node = createNode(i % 3 === 0 ? 'text' : 'frame', {
            transform: { x: i, y: i * 2, width: 20 + i, height: 8 },
          });
          node.id = `n${i}`;
          node.name = `Node ${i}`;
          target.addNode(node, i % 10 === 0 ? 'keep' : null);
        }
        target.removeNode('gone');
      });
      const update = Y.encodeStateAsUpdate(writer.ydoc, before);
      Y.applyUpdate(whole.ydoc, update);

      const parts = createWorkspaceUpdateParts(parted.ydoc, update);
      const partedGraph = parted.getPages()[0]!.sceneGraph;
      let count = 0;
      for (let part = parts.next(40); part !== null; part = parts.next(40)) {
        Y.applyUpdate(parted.ydoc, part);
        count += 1;
        for (const [id, node] of partedGraph.getAllNodes()) {
          if (!id.startsWith('n')) continue;
          expect(Number.isFinite(node.components.transform.width), id).toBe(true);
          expect(node.name, id).toMatch(/^Node /);
        }
      }
      expect(count).toBeGreaterThan(5);
      expect(shape(parted)).toEqual(shape(whole));
      expect(Y.encodeStateVector(parted.ydoc)).toEqual(Y.encodeStateVector(whole.ydoc));
      expect(partedGraph.getNode('gone')).toBeUndefined();
    } finally {
      for (const doc of [base, writer, whole, parted]) await doc.destroy();
    }
  });
});
