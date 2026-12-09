import { describe, expect, it, vi } from 'vitest';
import { installDevTrace } from '@repo/shared';
import * as Y from 'yjs';
import { createNode, nodeSurfaceImageUses } from '@repo/engine/nodes';
import { parseTokenId } from '@repo/engine/tokens';
import { FILLS, NODES, SceneSchemaError, STROKES } from '@repo/engine/scene';
import { WorkspaceTesting } from '../../src/testing';
import { bindWorkspaceRoots } from '../../src/design-document/workspaceRoots';
import {
  createWorkspaceUpdateParts,
  workspaceUpdatePartsIfLarge,
} from '../../src/design-document/workspaceUpdateParts';

function shape(doc: Awaited<ReturnType<typeof WorkspaceTesting.open>>) {
  return doc.getPages().map((page) => ({
    id: page.id,
    nodes: [...page.sceneGraph.getAllNodes()]
      .map(
        ([id, node]) =>
          [
            id,
            node.parentId,
            node.name,
            { ...node.components.transform },
          ] as const,
      )
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  }));
}

describe('workspace update parts', () => {
  it('keeps a new page whole, so a receiver never writes a page record of its own', async () => {
    const base = await WorkspaceTesting.open({
      workspaceId: 'parts-page-base',
    });
    const seed = Y.encodeStateAsUpdate(base.ydoc);
    const writer = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-page-writer' },
      seed,
    );
    const reader = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-page-reader' },
      seed,
    );
    try {
      const before = Y.encodeStateVector(writer.ydoc);
      writer.ydoc.transact(() => {
        writer.tokenStore.addSet({ id: 'oxide', name: 'OXIDE', tokens: {} });
        for (let i = 0; i < 40; i += 1)
          writer.tokenStore.setToken('oxide', parseTokenId(`t${i}`), {
            path: `c${i}`,
            name: `c${i}`,
            setId: 'oxide',
            type: 'color',
            value: { type: 'color', source: '#112233' },
          });
        writer.addPage('Agent page', { id: 'agent-page' });
      });
      const page = writer.getPage('agent-page')!;
      for (let i = 0; i < 20; i += 1)
        page.sceneGraph.addNode({ ...createNode('rect'), id: `on-page-${i}` });
      const readerClient = reader.ydoc.clientID;
      const parts = createWorkspaceUpdateParts(
        reader.ydoc,
        Y.encodeStateAsUpdate(writer.ydoc, before),
      );
      for (let part = parts.next(16); part; part = parts.next(16)) {
        part.apply?.({});
        // A page seen without its fields or nodes map would make the reader write one.
        expect(Y.getState(reader.ydoc.store, readerClient)).toBe(0);
      }
      expect(shape(reader)).toEqual(shape(writer));
    } finally {
      await Promise.all([base.destroy(), writer.destroy(), reader.destroy()]);
    }
  });

  it('keeps each record outside the scene whole, so a part never leaves a Token without its Set', async () => {
    const base = await WorkspaceTesting.open({
      workspaceId: 'parts-tokens-base',
    });
    const seed = Y.encodeStateAsUpdate(base.ydoc);
    const writer = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-tokens-writer' },
      seed,
    );
    const reader = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-tokens-reader' },
      seed,
    );
    try {
      const before = Y.encodeStateVector(writer.ydoc);
      writer.ydoc.transact(() => {
        writer.tokenStore.addSet({ id: 'oxide', name: 'OXIDE', tokens: {} });
        for (let i = 0; i < 60; i += 1)
          writer.tokenStore.setToken('oxide', parseTokenId(`t${i}`), {
            path: `color.c${i}`,
            name: `color.c${i}`,
            setId: 'oxide',
            type: 'color',
            value: { type: 'color', source: '#112233' },
          });
      });
      const parts = createWorkspaceUpdateParts(
        reader.ydoc,
        Y.encodeStateAsUpdate(writer.ydoc, before),
      );
      let applied = 0;
      for (let part = parts.next(16); part; part = parts.next(16)) {
        if (!part.apply) continue;
        // The Token store decodes every record a part writes: a record cut in two throws here.
        part.apply({});
        applied += 1;
      }
      expect(applied).toBeGreaterThan(1);
      expect(reader.tokenStore.getToken(parseTokenId('t59'))).toEqual(
        writer.tokenStore.getToken(parseTokenId('t59')),
      );
    } finally {
      await Promise.all([base.destroy(), writer.destroy(), reader.destroy()]);
    }
  });

  it('reports a part whose closure takes far more than it was asked for', async () => {
    const base = await WorkspaceTesting.open({
      workspaceId: 'parts-oversized-base',
    });
    const seed = Y.encodeStateAsUpdate(base.ydoc);
    const writer = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-oversized-writer' },
      seed,
    );
    const reader = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-oversized-reader' },
      seed,
    );
    const trace = installDevTrace();
    try {
      const graph = writer.getPages()[0]!.sceneGraph;
      const before = Y.encodeStateVector(writer.ydoc);
      writer.ydoc.transact(() => {
        graph.addNode({ ...createNode('rect'), id: 'early' });
        for (let i = 0; i < 300; i += 1)
          graph.addNode({ ...createNode('rect'), id: `bulk-${i}` });
        // Written again at the end: its node now spans the whole update.
        graph.updateNode('early', { name: 'Late' });
      });
      const parts = createWorkspaceUpdateParts(
        reader.ydoc,
        Y.encodeStateAsUpdate(writer.ydoc, before),
      );
      trace.clear();
      // The first calls read the update; the first part that writes follows.
      let first = parts.next(16)!;
      while (!first.apply) first = parts.next(16)!;
      first.apply({});
      const reports = trace.entries.filter(
        (entry) => entry.event === 'workspace.update-part-oversized',
      );
      expect(reports).toHaveLength(1);
      expect(reports[0]!.details).toMatchObject({
        requested: 16,
        verdict: 'whole-update',
      });
      expect(reports[0]!.details.size).toBe(first.size);
    } finally {
      trace.dispose();
      await Promise.all([base.destroy(), writer.destroy(), reader.destroy()]);
    }
  });

  it('detects an update with many small structures without requiring node removal', () => {
    const source = new Y.Doc();
    const target = new Y.Doc();
    try {
      const values = source.getMap('values');
      for (let index = 0; index < 128; index++) values.set(String(index), true);
      const update = Y.encodeStateAsUpdate(source);
      expect(update.byteLength).toBeLessThan(64 * 1024);
      expect(workspaceUpdatePartsIfLarge(target, update, 128)).not.toBeNull();
      expect(workspaceUpdatePartsIfLarge(target, update, 129)).toBeNull();
    } finally {
      source.destroy();
      target.destroy();
    }
  });

  it('does not size an update by deletes the document already holds', async () => {
    const base = await WorkspaceTesting.open({
      workspaceId: 'parts-held-deletes-base',
    });
    const graph = base.getPages()[0]!.sceneGraph;
    graph.batchUpdate(() => {
      graph.addNode({ ...createNode('frame'), id: 'bulk' });
      for (let i = 0; i < 180; i += 1)
        graph.addNode({ ...createNode('rect'), id: `bulk-${i}` }, 'bulk');
    });
    const seed = Y.encodeStateAsUpdate(base.ydoc);
    const writer = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-held-deletes-writer' },
      seed,
    );
    const reader = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-held-deletes-reader' },
      seed,
    );
    try {
      const writerGraph = writer.getPages()[0]!.sceneGraph;
      let before = Y.encodeStateVector(writer.ydoc);
      writerGraph.removeNode('bulk');
      const removal = Y.encodeStateAsUpdate(writer.ydoc, before);
      expect(
        workspaceUpdatePartsIfLarge(reader.ydoc, removal, 128),
      ).not.toBeNull();
      Y.applyUpdate(reader.ydoc, removal);
      // A later small write carries the whole delete set again, already applied.
      before = Y.encodeStateVector(writer.ydoc);
      writerGraph.addNode({ ...createNode('rect'), id: 'after-bulk' });
      const later = Y.encodeStateAsUpdate(writer.ydoc, before);
      expect(Y.decodeUpdate(later).ds.clients.size).toBeGreaterThan(0);
      expect(workspaceUpdatePartsIfLarge(reader.ydoc, later, 128)).toBeNull();
    } finally {
      for (const doc of [base, writer, reader]) await doc.destroy();
    }
  });

  it('does not size an update by a long history of removals the document already holds', async () => {
    const base = await WorkspaceTesting.open({
      workspaceId: 'parts-held-history-base',
    });
    const seed = Y.encodeStateAsUpdate(base.ydoc);
    const writer = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-held-history-writer' },
      seed,
    );
    const reader = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-held-history-reader' },
      seed,
    );
    try {
      const writerGraph = writer.getPages()[0]!.sceneGraph;
      // Removed nodes between kept ones: one delete range each.
      for (let i = 0; i < 400; i += 1) {
        writerGraph.addNode({ ...createNode('rect'), id: `gone-${i}` });
        writerGraph.addNode({ ...createNode('rect'), id: `kept-${i}` });
        writerGraph.removeNode(`gone-${i}`);
      }
      Y.applyUpdate(reader.ydoc, Y.encodeStateAsUpdate(writer.ydoc));
      const before = Y.encodeStateVector(writer.ydoc);
      writerGraph.updateNode('kept-0', { name: 'renamed' });
      const later = Y.encodeStateAsUpdate(writer.ydoc, before);
      const ranges = [...Y.decodeUpdate(later).ds.clients.values()].reduce(
        (sum, r) => sum + r.length,
        0,
      );
      expect(ranges).toBeGreaterThanOrEqual(400);
      expect(workspaceUpdatePartsIfLarge(reader.ydoc, later, 128)).toBeNull();
    } finally {
      for (const doc of [base, writer, reader]) await doc.destroy();
    }
  });

  it('resolves a long chain of forward references in linear work', () => {
    const CHAIN = 6000;
    // Two clients take turns appending, each item following the other's
    // last one. The higher client's block is read first, so each of its
    // items waits on one read later, which waits on the item before: a
    // chain as long as the update.
    const source = new Y.Doc();
    const target = new Y.Doc();
    try {
      const values = source.getArray<number>('values');
      for (let index = 0; index < CHAIN; index += 1) {
        source.clientID = index % 2 === 0 ? 1 : 2;
        values.push([index]);
      }
      const update = Y.encodeStateAsUpdate(source);
      const parts = createWorkspaceUpdateParts(target, update);
      const prototype = Object.getPrototypeOf(parts) as { roleOf: unknown };
      const roleOf = vi.spyOn(prototype as { roleOf: () => unknown }, 'roleOf');
      try {
        // Preparing reads the update whole and resolves every role.
        let part = parts.next(256);
        while (part && !part.apply) part = parts.next(256);
        expect(part?.apply).toBeDefined();
        expect(roleOf.mock.calls.length).toBeLessThan(3 * CHAIN);
      } finally {
        roleOf.mockRestore();
      }
    } finally {
      source.destroy();
      target.destroy();
    }
  });

  it('apply in order to the state the whole update gives, never showing a node without its fields', async () => {
    const base = await WorkspaceTesting.open({ workspaceId: 'parts-base' });
    const graph = base.getPages()[0]!.sceneGraph;
    graph.batchUpdate(() => {
      for (const id of ['keep', 'gone']) {
        const node = createNode('frame', {
          transform: { x: 0, y: 0, width: 10, height: 10 },
        });
        node.id = id;
        graph.addNode(node);
      }
    });
    const seed = Y.encodeStateAsUpdate(base.ydoc);
    const writer = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-writer' },
      seed,
    );
    const whole = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-whole' },
      seed,
    );
    const parted = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-parted' },
      seed,
    );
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
        part.apply?.();
        count += 1;
        for (const [id, node] of partedGraph.getAllNodes()) {
          if (!id.startsWith('n')) continue;
          expect(Number.isFinite(node.components.transform.width), id).toBe(
            true,
          );
          expect(node.name, id).toMatch(/^Node /);
        }
      }
      expect(count).toBeGreaterThan(5);
      expect(shape(parted)).toEqual(shape(whole));
      expect(Y.encodeStateVector(parted.ydoc)).toEqual(
        Y.encodeStateVector(whole.ydoc),
      );
      expect(partedGraph.getNode('gone')).toBeUndefined();
    } finally {
      for (const doc of [base, writer, whole, parted]) await doc.destroy();
    }
  });

  it('applies each node with its rows as the update leaves them', async () => {
    const base = await WorkspaceTesting.open({
      workspaceId: 'parts-paint-base',
    });
    const seed = Y.encodeStateAsUpdate(base.ydoc);
    const writer = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-paint-writer' },
      seed,
    );
    const whole = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-paint-whole' },
      seed,
    );
    try {
      const before = Y.encodeStateVector(writer.ydoc);
      const page = writer.getPages()[0]!;
      const nodes = bindWorkspaceRoots(writer.ydoc)
        .pages.get(page.id)!
        .get(NODES) as Y.Map<Y.Map<unknown>>;
      const ids = Array.from({ length: 12 }, (_, index) => `painted-${index}`);
      const paint = {
        type: 'solid',
        color: { r: 1, g: 0, b: 0, a: 1 },
      } as const;
      const fill = { paint, visible: true, opacity: 1 };
      writer.ydoc.transact(() => {
        for (const id of ids) {
          const node = createNode('rect', {
            fills: { fills: [fill] },
            strokes: {
              strokes: [
                {
                  ...fill,
                  referenceId: 'changing-paint',
                  position: 'inside',
                  weight: { kind: 'uniform', value: 1 },
                },
                {
                  ...fill,
                  referenceId: 'changing-weight',
                  position: 'inside',
                  paint: {
                    type: 'image',
                    imageHash: 'weight-asset',
                    scaleMode: 'fill',
                  },
                  weight: { kind: 'uniform', value: 1 },
                },
              ],
            },
          });
          node.id = id;
          page.sceneGraph.addNode(node);
        }
        // A later pass of the same transaction overwrites the initial paint and weight.
        for (const id of ids) {
          for (const collection of [FILLS, STROKES]) {
            const rows = nodes.get(id)!.get(collection) as Y.Array<
              Y.Map<unknown>
            >;
            rows.get(0).set('paint', {
              type: 'image',
              imageHash: `${collection}-asset`,
              scaleMode: 'fill',
            });
          }
          const strokes = nodes.get(id)!.get(STROKES) as Y.Array<
            Y.Map<unknown>
          >;
          strokes.get(1).set('weight', { kind: 'uniform', value: 2 });
        }
      });
      const update = Y.encodeStateAsUpdate(writer.ydoc, before);
      Y.applyUpdate(whole.ydoc, update);

      const graph = base.getPages()[0]!.sceneGraph;
      const parts = createWorkspaceUpdateParts(base.ydoc, update);
      const expectedUses = new Map([
        ['fills-asset', 'required'],
        ['strokes-asset', 'required'],
        ['weight-asset', 'required'],
      ]);
      let applied = 0;
      for (let part = parts.next(40); part; part = parts.next(40)) {
        if (!part.apply) continue;
        part.apply();
        applied += 1;
        // A node arrives with its rows as the whole transaction left them.
        for (const node of graph.getAllNodes().values()) {
          expect(nodeSurfaceImageUses(node)).toEqual(expectedUses);
          const strokes = node.components.strokes?.strokes ?? [];
          expect(
            strokes.find((stroke) => stroke.referenceId === 'changing-weight')
              ?.weight,
          ).toEqual({ kind: 'uniform', value: 2 });
        }
      }
      expect(applied).toBeGreaterThan(0);
      const wholeGraph = whole.getPages()[0]!.sceneGraph;
      for (const id of ids) {
        const node = graph.getNode(id)!;
        const expected = wholeGraph.getNode(id)!;
        expect(node.components.fills).toEqual(expected.components.fills);
        expect(node.components.strokes).toEqual(expected.components.strokes);
        expect(nodeSurfaceImageUses(node)).toEqual(expectedUses);
      }
      expect(Y.encodeStateAsUpdate(base.ydoc)).toEqual(
        Y.encodeStateAsUpdate(whole.ydoc),
      );
    } finally {
      for (const doc of [base, writer, whole]) await doc.destroy();
    }
  });

  it.each(['missing', 'malformed'])(
    'still rejects a persisted stroke with a %s weight',
    async (kind) => {
      const base = await WorkspaceTesting.open({
        workspaceId: `parts-weight-${kind}`,
      });
      const writer = new Y.Doc();
      try {
        const page = base.getPages()[0]!;
        const node = createNode('rect', {
          strokes: {
            strokes: [
              {
                paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
                position: 'inside',
                weight: { kind: 'uniform', value: 1 },
                opacity: 1,
                visible: true,
              },
            ],
          },
        });
        page.sceneGraph.addNode(node);
        Y.applyUpdate(writer, Y.encodeStateAsUpdate(base.ydoc));
        const nodes = bindWorkspaceRoots(writer)
          .pages.get(page.id)!
          .get(NODES) as Y.Map<Y.Map<unknown>>;
        const strokes = nodes.get(node.id)!.get(STROKES) as Y.Array<
          Y.Map<unknown>
        >;
        const corruptRow = new Y.Map<unknown>();
        for (const [key, value] of strokes.get(0)) {
          if (key !== 'weight') corruptRow.set(key, value);
        }
        if (kind === 'malformed') corruptRow.set('weight', 2);
        strokes.delete(0);
        strokes.insert(0, [corruptRow]);

        const update = Y.encodeStateAsUpdate(writer);
        const reopen = WorkspaceTesting.openFromUpdate(
          { workspaceId: `parts-weight-${kind}-reopen` },
          update,
        ).then(async (reopened) => {
          try {
            reopened.getPages()[0]!.sceneGraph.getNode(node.id);
          } finally {
            await reopened.destroy();
          }
        });
        await expect(reopen).rejects.toThrow(SceneSchemaError);
      } finally {
        writer.destroy();
        await base.destroy();
      }
    },
  );

  it('groups by node on a page that arrives after its parts were made', async () => {
    const base = await WorkspaceTesting.open({
      workspaceId: 'parts-late-page-base',
    });
    const seed = Y.encodeStateAsUpdate(base.ydoc);
    const writer = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-late-page-writer' },
      seed,
    );
    const whole = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-late-page-whole' },
      seed,
    );
    const parted = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-late-page-parted' },
      seed,
    );
    try {
      // Another source adds a page with a large subtree...
      const page = writer.getPage(writer.addPage('Late'))!;
      const parents = new Map<string, string | null>();
      const target = page.sceneGraph;
      target.batchUpdate(() => {
        const add = (id: string, parentId: string | null) => {
          const node = createNode('frame', {
            transform: { x: 0, y: 0, width: 10, height: 10 },
          });
          node.id = id;
          target.addNode(node, parentId);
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
      const pageUpdate = Y.encodeStateAsUpdate(
        writer.ydoc,
        Y.encodeStateVector(parted.ydoc),
      );
      // ...and then removes it, in a write whose parts exist before the page
      // does, and which also adds enough elsewhere to be decoded over parts.
      const before = Y.encodeStateVector(writer.ydoc);
      const first = writer.getPages()[0]!.sceneGraph;
      writer.ydoc.transact(() => {
        for (let r = 0; r < 3; r += 1) target.removeNode(`s${r}`);
        for (let i = 0; i < 64; i += 1) {
          const node = createNode('rect', {
            transform: { x: i, y: 0, width: 10, height: 10 },
          });
          node.id = `elsewhere-${i}`;
          first.addNode(node, null);
        }
      });
      const update = Y.encodeStateAsUpdate(writer.ydoc, before);
      Y.applyUpdate(whole.ydoc, pageUpdate);
      Y.applyUpdate(whole.ydoc, update);

      const parts = createWorkspaceUpdateParts(parted.ydoc, update);
      // Decoding has begun (a preparing part, its own task) when the page
      // lands. Every role is read before the first part applies, so this is
      // the last moment another write can change how the update is grouped.
      const preparing = parts.next(1);
      expect(preparing).not.toBeNull();
      expect(preparing!.apply).toBeUndefined();
      Y.applyUpdate(parted.ydoc, pageUpdate);
      const partedGraph = parted.getPage(page.id)!.sceneGraph;
      const removedRoots: (readonly string[])[] = [];
      for (let part = parts.next(32); part !== null; part = parts.next(32)) {
        for (const roots of part.removedRoots?.values() ?? [])
          removedRoots.push([...roots].sort());
        part.apply?.();
        for (const [id, node] of partedGraph.getAllNodes())
          expect(node.parentId, id).toBe(parents.get(id));
      }
      expect(removedRoots).toEqual([['s0', 's1', 's2']]);
      expect(shape(parted)).toEqual(shape(whole));
      expect([...partedGraph.getAllNodes().keys()]).toEqual(['keep']);
    } finally {
      for (const doc of [base, writer, whole, parted]) await doc.destroy();
    }
  });

  it('removes a large subtree children first, naming its topmost nodes on the first part', async () => {
    const base = await WorkspaceTesting.open({
      workspaceId: 'parts-remove-base',
    });
    const graph = base.getPages()[0]!.sceneGraph;
    const parents = new Map<string, string | null>();
    graph.batchUpdate(() => {
      const add = (id: string, parentId: string | null) => {
        const node = createNode('frame', {
          transform: { x: 0, y: 0, width: 10, height: 10 },
        });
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
    const writer = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-remove-writer' },
      seed,
    );
    const whole = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-remove-whole' },
      seed,
    );
    const parted = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-remove-parted' },
      seed,
    );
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
        for (const roots of part.removedRoots?.values() ?? [])
          removedRoots.push([...roots].sort());
        part.apply?.();
        count += 1;
        // Never an orphan: every node still has the parent it had.
        for (const [id, node] of partedGraph.getAllNodes())
          expect(node.parentId, id).toBe(parents.get(id));
      }
      expect(removedRoots).toEqual([['s0', 's1', 's2']]);
      expect(count).toBeGreaterThan(3);
      expect(shape(parted)).toEqual(shape(whole));
      expect(Y.encodeStateVector(parted.ydoc)).toEqual(
        Y.encodeStateVector(whole.ydoc),
      );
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
        if (!part.apply) continue;
        part.apply();
        applied += 1;
        for (const id of ids) {
          const node = graph.getNode(id)!;
          const edited = node.name === name;
          expect(node.components.transform.x === 100, id).toBe(edited);
        }
      }
      expect(applied).toBeGreaterThan(3);
      expect(shape(base)).toEqual(shape(whole));
      expect(Y.encodeStateAsUpdate(base.ydoc)).toEqual(
        Y.encodeStateAsUpdate(whole.ydoc),
      );
    } finally {
      for (const doc of [base, writer, whole]) await doc.destroy();
    }
  });

  it('keeps a surviving child attached when a write moves it and deletes its old parent', async () => {
    const base = await WorkspaceTesting.open({
      workspaceId: 'parts-mixed-removal',
    });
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
        if (!part.apply) continue;
        part.apply();
        const parentId = graph.getNode('survivor')?.parentId;
        expect(['old-parent', 'new-parent']).toContain(parentId);
        expect(graph.getNode(parentId!)).toBeDefined();
      }
      expect(shape(base)).toEqual(shape(whole));
      expect(Y.encodeStateAsUpdate(base.ydoc)).toEqual(
        Y.encodeStateAsUpdate(whole.ydoc),
      );
    } finally {
      for (const doc of [base, writer, whole]) await doc.destroy();
    }
  });

  it('counts and orders same-id nodes separately on each page', async () => {
    const base = await WorkspaceTesting.open({
      workspaceId: 'parts-shared-ids',
    });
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
        expect(
          workspaceUpdatePartsIfLarge(base.ydoc, update, Infinity),
        ).not.toBeNull();

        const parts = createWorkspaceUpdateParts(base.ydoc, update);
        let removedRoots: ReadonlyMap<string, readonly string[]> | undefined;
        let applied = 0;
        for (let part = parts.next(32); part; part = parts.next(32)) {
          if (part.removedRoots) removedRoots = part.removedRoots;
          if (!part.apply) continue;
          part.apply();
          applied += 1;
          for (const pageId of pageIds) {
            const graph = base.getPage(pageId)!.sceneGraph;
            if (!graph.getNode('node-0'))
              expect(graph.getAllNodes().size).toBe(0);
          }
        }
        expect(removedRoots).toEqual(
          new Map(pageIds.map((pageId) => [pageId, ['node-0']])),
        );
        expect(applied).toBeGreaterThan(2);
        expect(shape(base)).toEqual(shape(writer));
      } finally {
        await writer.destroy();
      }
    } finally {
      await base.destroy();
    }
  });
  it('keeps a node id the update removes and creates again whole between parts', async () => {
    const base = await WorkspaceTesting.open({
      workspaceId: 'parts-recreated',
    });
    const graph = base.getPages()[0]!.sceneGraph;
    graph.batchUpdate(() => {
      for (const id of ['parent', 'child', 'other']) {
        const node = createNode('frame', {});
        node.id = id;
        graph.addNode(node, id === 'child' ? 'parent' : null);
      }
    });
    const writer = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-recreated-writer' },
      Y.encodeStateAsUpdate(base.ydoc),
    );
    try {
      const before = Y.encodeStateVector(writer.ydoc);
      const target = writer.getPages()[0]!.sceneGraph;
      writer.ydoc.transact(() => {
        target.removeNode('parent');
        // The same id twice more: created, removed with its parent, created.
        for (const parentId of ['other', null]) {
          const node = createNode('frame', {});
          node.id = 'child';
          node.name = 'Again';
          target.addNode(node, parentId);
          if (parentId) target.removeNode(parentId);
        }
      });
      const parts = createWorkspaceUpdateParts(
        base.ydoc,
        Y.encodeStateAsUpdate(writer.ydoc, before),
      );
      for (let part = parts.next(1); part; part = parts.next(1)) {
        part.apply?.();
        expect(graph.getNode('child')).toBeDefined();
      }
      expect(shape(base)).toEqual(shape(writer));
    } finally {
      for (const doc of [base, writer]) await doc.destroy();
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
          if (part.removedRoots) roots = part.removedRoots.get(writerPage.id);
          if (!part.apply) continue;
          part.apply();
          if (!graph.getNode('cycle-a'))
            expect(graph.getAllNodes().size).toBe(0);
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
