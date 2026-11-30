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
        if (part.update) Y.applyUpdate(parted.ydoc, part.update);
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

  it('removes a large subtree children first, naming its topmost nodes on the first part', async () => {
    const base = await WorkspaceTesting.open({ workspaceId: 'parts-remove-base' });
    const graph = base.getPages()[0]!.sceneGraph;
    const parents = new Map<string, string | null>();
    graph.batchUpdate(() => {
      const add = (id: string, parentId: string | null) => {
        const node = createNode('frame', { transform: { x: 0, y: 0, width: 10, height: 10 } });
        node.id = id;
        graph.addNode(node, parentId);
        parents.set(id, parentId);
      };
      add('keep', null);
      for (let r = 0; r < 3; r += 1) {
        add(`s${r}`, null);
        for (let i = 0; i < 8; i += 1) {
          add(`s${r}-${i}`, `s${r}`);
          for (let j = 0; j < 4; j += 1) add(`s${r}-${i}-${j}`, `s${r}-${i}`);
        }
      }
    });
    const seed = Y.encodeStateAsUpdate(base.ydoc);
    const writer = await WorkspaceTesting.openFromUpdate({ workspaceId: 'parts-remove-writer' }, seed);
    const whole = await WorkspaceTesting.openFromUpdate({ workspaceId: 'parts-remove-whole' }, seed);
    const parted = await WorkspaceTesting.openFromUpdate({ workspaceId: 'parts-remove-parted' }, seed);
    try {
      const before = Y.encodeStateVector(writer.ydoc);
      const target = writer.getPages()[0]!.sceneGraph;
      writer.ydoc.transact(() => {
        for (let r = 0; r < 3; r += 1) target.removeNode(`s${r}`);
      });
      const update = Y.encodeStateAsUpdate(writer.ydoc, before);
      Y.applyUpdate(whole.ydoc, update);

      const parts = createWorkspaceUpdateParts(parted.ydoc, update);
      const partedGraph = parted.getPages()[0]!.sceneGraph;
      const removedRoots: (readonly string[])[] = [];
      let count = 0;
      for (let part = parts.next(32); part !== null; part = parts.next(32)) {
        for (const roots of part.removedRoots?.values() ?? []) removedRoots.push([...roots].sort());
        if (part.update) Y.applyUpdate(parted.ydoc, part.update);
        count += 1;
        // Never an orphan: every node still has the parent it had.
        for (const [id, node] of partedGraph.getAllNodes())
          expect(node.parentId, id).toBe(parents.get(id));
      }
      expect(removedRoots).toEqual([['s0', 's1', 's2']]);
      expect(count).toBeGreaterThan(3);
      expect(shape(parted)).toEqual(shape(whole));
      expect(Y.encodeStateVector(parted.ydoc)).toEqual(Y.encodeStateVector(whole.ydoc));
      expect([...partedGraph.getAllNodes().keys()]).toEqual(['keep']);
    } finally {
      for (const doc of [base, writer, whole, parted]) await doc.destroy();
    }
  });
});
