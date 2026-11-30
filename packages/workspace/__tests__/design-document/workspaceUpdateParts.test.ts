import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { createNode } from '@repo/engine/nodes';
import { WorkspaceTesting } from '../../src/testing';
import {
  createWorkspaceUpdateParts,
  removesManyNodes,
} from '../../src/design-document/workspaceUpdateParts';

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

  it('keeps the existing fields of each node together in a large edit', async () => {
    const base = await WorkspaceTesting.open({ workspaceId: 'parts-existing' });
    const graph = base.getPages()[0]!.sceneGraph;
    const ids = Array.from({ length: 420 }, (_, index) => `frame-${index}`);
    graph.batchUpdate(() => {
      for (const id of ids) {
        const node = createNode('frame', { transform: { x: 0 } });
        node.id = id;
        node.name = 'Before';
        graph.addNode(node);
      }
    });
    const seed = Y.encodeStateAsUpdate(base.ydoc);
    const writer = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-existing-writer' },
      seed,
    );
    const whole = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-existing-whole' },
      seed,
    );
    try {
      const before = Y.encodeStateVector(writer.ydoc);
      const target = writer.getPages()[0]!.sceneGraph;
      const name = 'After '.repeat(30);
      target.batchUpdate(() => {
        for (const id of ids) {
          target.updateNode(id, { name });
          target.updateComponent(id, 'transform', { x: 100 });
        }
      });
      const update = Y.encodeStateAsUpdate(writer.ydoc, before);
      expect(update.byteLength).toBeGreaterThan(64 * 1024);
      Y.applyUpdate(whole.ydoc, update);

      const parts = createWorkspaceUpdateParts(base.ydoc, update);
      let applied = 0;
      for (let part = parts.next(31); part; part = parts.next(31)) {
        if (!part.update) continue;
        Y.applyUpdate(base.ydoc, part.update);
        applied += 1;
        for (const id of ids) {
          const node = graph.getNode(id)!;
          const edited = node.name === name;
          expect(node.components.transform.x === 100, id).toBe(edited);
        }
      }
      expect(applied).toBeGreaterThan(3);
      expect(shape(base)).toEqual(shape(whole));
      expect(Y.encodeStateAsUpdate(base.ydoc)).toEqual(Y.encodeStateAsUpdate(whole.ydoc));
    } finally {
      for (const doc of [base, writer, whole]) await doc.destroy();
    }
  });

  it('keeps a surviving child attached when a write moves it and deletes its old parent', async () => {
    const base = await WorkspaceTesting.open({ workspaceId: 'parts-mixed-removal' });
    const graph = base.getPages()[0]!.sceneGraph;
    graph.batchUpdate(() => {
      const add = (id: string, parentId: string | null) => {
        const node = createNode('frame', {});
        node.id = id;
        graph.addNode(node, parentId);
      };
      add('old-parent', null);
      add('new-parent', null);
      add('survivor', 'old-parent');
      for (let i = 0; i < 80; i += 1) add(`removed-${i}`, 'old-parent');
    });
    const seed = Y.encodeStateAsUpdate(base.ydoc);
    const writer = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-mixed-removal-writer' },
      seed,
    );
    const whole = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-mixed-removal-whole' },
      seed,
    );
    try {
      const before = Y.encodeStateVector(writer.ydoc);
      const target = writer.getPages()[0]!.sceneGraph;
      target.batchUpdate(() => {
        target.moveNode('survivor', 'new-parent');
        target.removeNode('old-parent');
      });
      const update = Y.encodeStateAsUpdate(writer.ydoc, before);
      Y.applyUpdate(whole.ydoc, update);

      const parts = createWorkspaceUpdateParts(base.ydoc, update);
      for (let part = parts.next(32); part; part = parts.next(32)) {
        if (!part.update) continue;
        Y.applyUpdate(base.ydoc, part.update);
        const parentId = graph.getNode('survivor')?.parentId;
        expect(parentId).toBe(graph.getNode('old-parent') ? 'old-parent' : 'new-parent');
      }
      expect(shape(base)).toEqual(shape(whole));
      expect(Y.encodeStateAsUpdate(base.ydoc)).toEqual(Y.encodeStateAsUpdate(whole.ydoc));
    } finally {
      for (const doc of [base, writer, whole]) await doc.destroy();
    }
  });

  it('counts and orders same-id nodes separately on each page', async () => {
    const base = await WorkspaceTesting.open({ workspaceId: 'parts-shared-ids' });
    try {
      const pageIds = [base.getPages()[0]!.id, base.addPage('Second page')];
      for (const pageId of pageIds) {
        const graph = base.getPage(pageId)!.sceneGraph;
        graph.batchUpdate(() => {
          for (let i = 0; i < 32; i += 1) {
            const node = createNode('frame', {});
            node.id = `node-${i}`;
            graph.addNode(node, i === 0 ? null : 'node-0');
          }
        });
      }
      const seed = Y.encodeStateAsUpdate(base.ydoc);
      const writer = await WorkspaceTesting.openFromUpdate(
        { workspaceId: 'parts-shared-ids-writer' },
        seed,
      );
      try {
        const before = Y.encodeStateVector(writer.ydoc);
        writer.ydoc.transact(() => {
          for (const pageId of pageIds)
            writer.getPage(pageId)!.sceneGraph.removeNode('node-0');
        });
        const update = Y.encodeStateAsUpdate(writer.ydoc, before);
        expect(removesManyNodes(base.ydoc, update)).toBe(true);

        const parts = createWorkspaceUpdateParts(base.ydoc, update);
        let removedRoots: ReadonlyMap<string, readonly string[]> | undefined;
        let applied = 0;
        for (let part = parts.next(32); part; part = parts.next(32)) {
          if (part.removedRoots) removedRoots = part.removedRoots;
          if (!part.update) continue;
          Y.applyUpdate(base.ydoc, part.update);
          applied += 1;
          for (const pageId of pageIds) {
            const graph = base.getPage(pageId)!.sceneGraph;
            if (!graph.getNode('node-0')) expect(graph.getAllNodes().size).toBe(0);
          }
        }
        expect(removedRoots).toEqual(new Map(pageIds.map((pageId) => [pageId, ['node-0']])));
        expect(applied).toBeGreaterThan(2);
        expect(shape(base)).toEqual(shape(writer));
      } finally {
        await writer.destroy();
      }
    } finally {
      await base.destroy();
    }
  });
  it('starts a large departure at the effective root of a parent cycle', async () => {
    const base = await WorkspaceTesting.open({ workspaceId: 'parts-cycle' });
    try {
      const graph = base.getPages()[0]!.sceneGraph;
      graph.batchUpdate(() => {
        for (let i = 0; i < 64; i += 1) {
          const node = createNode('frame', {});
          node.id = i === 0 ? 'cycle-a' : i === 1 ? 'cycle-b' : `child-${i}`;
          graph.addNode(node, i === 0 ? null : i === 1 ? 'cycle-a' : 'cycle-b');
        }
        graph.moveNode('cycle-a', 'cycle-b');
      });
      expect(graph.getRootIds()).toEqual(['cycle-a']);
      const writer = await WorkspaceTesting.openFromUpdate(
        { workspaceId: 'parts-cycle-writer' },
        Y.encodeStateAsUpdate(base.ydoc),
      );
      try {
        const before = Y.encodeStateVector(writer.ydoc);
        const writerPage = writer.getPages()[0]!;
        writerPage.sceneGraph.removeNode('cycle-a');
        const parts = createWorkspaceUpdateParts(
          base.ydoc,
          Y.encodeStateAsUpdate(writer.ydoc, before),
        );
        let roots: readonly string[] | undefined;
        for (let part = parts.next(32); part; part = parts.next(32)) {
          if (part.removedRoots)
            roots = part.removedRoots.get(writerPage.id);
          if (!part.update) continue;
          Y.applyUpdate(base.ydoc, part.update);
          if (!graph.getNode('cycle-a')) expect(graph.getAllNodes().size).toBe(0);
        }
        expect(roots).toEqual(['cycle-a']);
        expect(shape(base)).toEqual(shape(writer));
      } finally {
        await writer.destroy();
      }
    } finally {
      await base.destroy();
    }
  });

});
