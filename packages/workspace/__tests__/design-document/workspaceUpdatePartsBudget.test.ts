import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { createNode } from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';
import { WorkspaceTesting } from '../../src/testing';
import {
  createWorkspaceUpdateParts,
  workspaceUpdatePartsIfLarge,
} from '../../src/design-document/workspaceUpdateParts';

type Doc = Awaited<ReturnType<typeof WorkspaceTesting.open>>;

function addFrames(
  graph: SceneGraph,
  ids: readonly string[],
  parentOf?: (index: number) => string | null,
) {
  graph.batchUpdate(() => {
    for (const [index, id] of ids.entries()) {
      const node = createNode('frame', {
        transform: { x: index, y: 0, width: 10, height: 10 },
      });
      node.id = id;
      graph.addNode(node, parentOf?.(index) ?? null);
    }
  });
}

function shape(doc: Doc) {
  return doc
    .getPages()
    .map((page) =>
      [...page.sceneGraph.getAllNodes()]
        .map(([id, node]) =>
          JSON.stringify([id, node.parentId, node.name, node.components]),
        )
        .sort(),
    );
}

/**
 * Reads of the document's struct store arrays: what a scan of the store costs.
 * Counts element reads (numeric keys) on every client's array.
 */
function countStoreReads(ydoc: Y.Doc): { reads: number; restore(): void } {
  const counter = { reads: 0, restore: () => {} };
  const originals = new Map(ydoc.store.clients);
  for (const [client, structs] of originals)
    ydoc.store.clients.set(
      client,
      new Proxy(structs, {
        get(target, key, receiver) {
          if (typeof key === 'string' && key !== 'length' && /^\d+$/.test(key))
            counter.reads += 1;
          return Reflect.get(target, key, receiver);
        },
      }),
    );
  counter.restore = () => {
    for (const [client, structs] of originals)
      ydoc.store.clients.set(client, structs);
  };
  return counter;
}

const total = (doc: Y.Doc) =>
  [...Y.decodeStateVector(Y.encodeStateVector(doc)).values()].reduce(
    (a, b) => a + b,
    0,
  );

describe('workspace update parts across interleaved local transactions', () => {
  it('resumes a delete scan by clock after a local delete, split and merge between parts', async () => {
    const base = await WorkspaceTesting.open({
      workspaceId: 'parts-interleave-base',
    });
    const graph = base.getPages()[0]!.sceneGraph;
    // Runs of values this client wrote before the frames: deleting one value
    // from the middle of a run splits a struct ahead of the frames' structs.
    addFrames(graph, ['host']);
    const page = base.ydoc
      .getMap<Y.Map<unknown>>('pages')
      .get(base.getPages()[0]!.id)!;
    const nodesMap = page.get('nodes') as Y.Map<Y.Map<unknown>>;
    const runs = new Y.Array<number>();
    nodesMap.get('host')!.set('test:runs', runs);
    for (let run = 0; run < 200; run += 1) runs.push([1, 2, 3, 4, 5, 6, 7, 8]);
    const ids = Array.from({ length: 160 }, (_, index) => `f${index}`);
    addFrames(graph, ids);
    const seed = Y.encodeStateAsUpdate(base.ydoc);
    const writer = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-interleave-writer' },
      seed,
    );
    const whole = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-interleave-whole' },
      seed,
    );
    try {
      const before = Y.encodeStateVector(writer.ydoc);
      const writerGraph = writer.getPages()[0]!.sceneGraph;
      writerGraph.batchUpdate(() => {
        // Write into some, remove most: the update both writes and deletes.
        for (const id of ids.slice(152))
          writerGraph.updateNode(id, { name: `remote ${id}` });
        for (const id of ids
          .slice(0, 152)
          .filter((_, index) => index % 2 === 0))
          writerGraph.removeNode(id);
      });
      const update = Y.encodeStateAsUpdate(writer.ydoc, before);

      const local: Uint8Array[] = [];
      const remote = { remote: true };
      base.ydoc.on('update', (bytes: Uint8Array, origin: unknown) => {
        if (origin !== remote) local.push(bytes);
      });
      // A local edit before and after every part: removals, renames and new
      // frames of this client, beside runs that merge and split its structs.
      let turn = 0;
      const touched = new Set<string>();
      const content = (id: string) => {
        const node = graph.getNode(id);
        return node ? JSON.stringify([node.name, node.components]) : undefined;
      };
      const start = new Map(ids.map((id) => [id, content(id)]));
      const interleave = () => {
        turn += 1;
        const victim = ids[(turn * 37) % ids.length]!;
        touched.add(victim);
        if (turn % 3 === 0 && graph.getNode(victim)) graph.removeNode(victim);
        else if (graph.getNode(victim))
          graph.updateNode(victim, { name: `local ${turn}` });
        if (turn % 5 === 0) addFrames(graph, [`local-${turn}`]);
        // Whole runs merge with the deleted run before them (shrinking the
        // client's struct array); a value from the middle splits one.
        if (turn % 2 === 0)
          for (let run = 0; run < 4 && runs.length >= 8; run += 1)
            runs.delete(0, 8);
        else if (runs.length > 2) runs.delete(runs.length >> 1, 1);
      };
      const parts = createWorkspaceUpdateParts(base.ydoc, update);
      for (let part = parts.next(1); part; part = parts.next(1)) {
        interleave();
        part.apply?.(remote);
        // A node the update removes is whole until it is gone.
        for (const id of ids.slice(0, 152)) {
          if (Number(id.slice(1)) % 2 === 1) continue;
          const now = content(id);
          if (now !== undefined && !touched.has(id))
            expect(now, id).toBe(start.get(id));
        }
        interleave();
      }

      Y.applyUpdate(whole.ydoc, update);
      for (const bytes of local) Y.applyUpdate(whole.ydoc, bytes);
      expect(shape(base)).toEqual(shape(whole));
      expect(Y.encodeStateVector(base.ydoc)).toEqual(
        Y.encodeStateVector(whole.ydoc),
      );
      expect(
        Y.equalSnapshots(Y.snapshot(base.ydoc), Y.snapshot(whole.ydoc)),
      ).toBe(true);
    } finally {
      for (const doc of [base, writer, whole]) await doc.destroy();
    }
  });
});

describe('workspace update parts at the edges', () => {
  it('spends an empty update without applying anything', () => {
    const doc = new Y.Doc();
    try {
      const update = Y.encodeStateAsUpdate(new Y.Doc());
      expect(workspaceUpdatePartsIfLarge(doc, update, 1)).toBeNull();
      const parts = createWorkspaceUpdateParts(doc, update);
      let calls = 0;
      for (let part = parts.next(1); part; part = parts.next(1)) {
        expect(part.apply).toBeUndefined();
        calls += 1;
      }
      expect(calls).toBeLessThan(4);
    } finally {
      doc.destroy();
    }
  });

  it('holds back what refers to state the document lacks, as a whole apply does', () => {
    const source = new Y.Doc();
    const parted = new Y.Doc();
    const whole = new Y.Doc();
    try {
      const values = source.getArray<number>('values');
      values.push([0]);
      const first = Y.encodeStateAsUpdate(source);
      const before = Y.encodeStateVector(source);
      for (let index = 1; index < 200; index += 1) values.push([index]);
      values.delete(0, 50);
      // Everything after the first write, which neither document has.
      const update = Y.encodeStateAsUpdate(source, before);
      Y.applyUpdate(whole, update);
      const parts = createWorkspaceUpdateParts(parted, update);
      for (let part = parts.next(4); part; part = parts.next(4)) part.apply?.();
      expect(parted.getArray('values').toArray()).toEqual([]);
      expect(Y.encodeStateVector(parted)).toEqual(Y.encodeStateVector(whole));
      Y.applyUpdate(parted, first);
      Y.applyUpdate(whole, first);
      expect(parted.getArray('values').toArray()).toEqual(values.toArray());
      expect(whole.getArray('values').toArray()).toEqual(values.toArray());
    } finally {
      for (const doc of [source, parted, whole]) doc.destroy();
    }
  });
});

describe('workspace update parts bound the work of one call', () => {
  async function removalUpdate(count: number) {
    const base = await WorkspaceTesting.open({
      workspaceId: `parts-budget-${count}`,
    });
    const graph = base.getPages()[0]!.sceneGraph;
    const ids = Array.from({ length: count }, (_, index) => `f${index}`);
    addFrames(graph, ids);
    const writer = await WorkspaceTesting.openFromUpdate(
      { workspaceId: `parts-budget-writer-${count}` },
      Y.encodeStateAsUpdate(base.ydoc),
    );
    const before = Y.encodeStateVector(writer.ydoc);
    const writerGraph = writer.getPages()[0]!.sceneGraph;
    writerGraph.batchUpdate(() => {
      for (const id of ids) writerGraph.removeNode(id);
    });
    const update = Y.encodeStateAsUpdate(writer.ydoc, before);
    await writer.destroy();
    return { base, update };
  }

  it('decides whether a small update deleting many items is large without scanning it whole', async () => {
    const reads: number[] = [];
    for (const count of [500, 5000]) {
      const { base, update } = await removalUpdate(count);
      try {
        expect(update.byteLength).toBeLessThan(64);
        const counter = countStoreReads(base.ydoc);
        try {
          expect(
            workspaceUpdatePartsIfLarge(base.ydoc, update, 128),
          ).not.toBeNull();
        } finally {
          counter.restore();
        }
        reads.push(counter.reads);
      } finally {
        await base.destroy();
      }
    }
    // The budget's structs plus a store search per step, however much the
    // update deletes.
    for (const count of reads) expect(count).toBeLessThanOrEqual(128 * 12);
  });

  it('prepares a large removal in calls whose store reads are bounded by the budget', async () => {
    const minStructs = 32;
    const maxReads: number[] = [];
    for (const count of [500, 5000]) {
      const { base, update } = await removalUpdate(count);
      try {
        const parts = createWorkspaceUpdateParts(base.ydoc, update);
        let max = 0;
        for (;;) {
          const counter = countStoreReads(base.ydoc);
          let part;
          try {
            part = parts.next(minStructs);
          } finally {
            counter.restore();
          }
          max = Math.max(max, counter.reads);
          if (!part) break;
          part.apply?.();
        }
        maxReads.push(max);
        expect(base.getPages()[0]!.sceneGraph.getAllNodes().size).toBe(0);
      } finally {
        await base.destroy();
      }
    }
    // The budget's structs plus a store search per step, at any size.
    for (const reads of maxReads)
      expect(reads).toBeLessThanOrEqual(minStructs * 12);
  });

  it('closes a part at the first node boundary past the budget', async () => {
    const base = await WorkspaceTesting.open({
      workspaceId: 'parts-budget-grouped',
    });
    const graph = base.getPages()[0]!.sceneGraph;
    const ids = Array.from({ length: 1000 }, (_, index) => `f${index}`);
    addFrames(graph, ids);
    const writer = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-budget-grouped-writer' },
      Y.encodeStateAsUpdate(base.ydoc),
    );
    try {
      const before = Y.encodeStateVector(writer.ydoc);
      const writerGraph = writer.getPages()[0]!.sceneGraph;
      writerGraph.batchUpdate(() => {
        for (const id of ids)
          writerGraph.updateComponent(id, 'transform', { x: 5, y: 6 });
      });
      const update = Y.encodeStateAsUpdate(writer.ydoc, before);
      const parts = createWorkspaceUpdateParts(base.ydoc, update);
      const sizes: number[] = [];
      for (let part = parts.next(32); part; part = parts.next(32)) {
        if (!part.apply) continue;
        const start = total(base.ydoc);
        part.apply();
        sizes.push(total(base.ydoc) - start);
        // Each part says how much it applies, for the caller's pacing.
        expect(part.size).toBeGreaterThanOrEqual(sizes.at(-1)!);
      }
      expect(Math.max(...sizes)).toBeLessThanOrEqual(32 + 1);
    } finally {
      for (const doc of [base, writer]) await doc.destroy();
    }
  });
});

/** Clocks each transaction on `ydoc` deletes, in order. */
function deletedPerTransaction(ydoc: Y.Doc): {
  counts: number[];
  stop(): void;
} {
  const counts: number[] = [];
  const listener = (transaction: Y.Transaction) => {
    let deleted = 0;
    for (const ranges of transaction.deleteSet.clients.values())
      for (const range of ranges) deleted += range.len;
    counts.push(deleted);
  };
  ydoc.on('afterTransaction', listener);
  return { counts, stop: () => ydoc.off('afterTransaction', listener) };
}

describe('workspace update parts keep every part bounded', () => {
  it('suspends a scan of scattered deletes on budget, searches included', async () => {
    const base = await WorkspaceTesting.open({
      workspaceId: 'parts-scattered',
    });
    const graph = base.getPages()[0]!.sceneGraph;
    const ids = Array.from({ length: 3000 }, (_, index) => `f${index}`);
    addFrames(graph, ids);
    const writer = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-scattered-writer' },
      Y.encodeStateAsUpdate(base.ydoc),
    );
    try {
      const before = Y.encodeStateVector(writer.ydoc);
      const writerGraph = writer.getPages()[0]!.sceneGraph;
      // Every other node: each deleted run starts a search of the store.
      writerGraph.batchUpdate(() => {
        for (const [index, id] of ids.entries())
          if (index % 2 === 0) writerGraph.removeNode(id);
      });
      const update = Y.encodeStateAsUpdate(writer.ydoc, before);
      const parts = createWorkspaceUpdateParts(base.ydoc, update);
      const minStructs = 32;
      let max = 0;
      for (;;) {
        const counter = countStoreReads(base.ydoc);
        let part;
        try {
          part = parts.next(minStructs);
        } finally {
          counter.restore();
        }
        max = Math.max(max, counter.reads);
        if (!part) break;
        part.apply?.();
      }
      expect(max).toBeLessThanOrEqual(minStructs * 12);
      expect(graph.getAllNodes().size).toBe(1500);
    } finally {
      for (const doc of [base, writer]) await doc.destroy();
    }
  });

  it('moves a node between pages in one part: never on both pages, never on neither', async () => {
    const base = await WorkspaceTesting.open({
      workspaceId: 'parts-move-page',
    });
    const pageA = base.getPages()[0]!;
    const pageB = base.getPage(base.addPage('B'))!;
    const ids = Array.from({ length: 40 }, (_, index) => `m${index}`);
    addFrames(pageA.sceneGraph, ids);
    const writer = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-move-page-writer' },
      Y.encodeStateAsUpdate(base.ydoc),
    );
    try {
      const before = Y.encodeStateVector(writer.ydoc);
      const fromGraph = writer.getPage(pageA.id)!.sceneGraph;
      const toGraph = writer.getPage(pageB.id)!.sceneGraph;
      writer.ydoc.transact(() => {
        for (const id of ids) {
          const node = structuredClone(fromGraph.getNode(id)!);
          fromGraph.removeNode(id);
          toGraph.addNode({ ...node, name: `moved ${id}` }, null);
        }
      });
      const update = Y.encodeStateAsUpdate(writer.ydoc, before);
      const parts = createWorkspaceUpdateParts(base.ydoc, update);
      for (let part = parts.next(4); part; part = parts.next(4)) {
        part.apply?.();
        for (const id of ids) {
          const onA = pageA.sceneGraph.getNode(id) !== undefined;
          const onB = pageB.sceneGraph.getNode(id) !== undefined;
          expect(onA !== onB, id).toBe(true);
        }
      }
      for (const id of ids)
        expect(pageB.sceneGraph.getNode(id)?.name).toBe(`moved ${id}`);
    } finally {
      for (const doc of [base, writer]) await doc.destroy();
    }
  });

  it('splits deletes outside every node by budget', () => {
    const source = new Y.Doc();
    const target = new Y.Doc();
    try {
      const values = source.getArray<number>('values');
      for (let index = 0; index < 2000; index += 1) values.push([index]);
      Y.applyUpdate(target, Y.encodeStateAsUpdate(source));
      const before = Y.encodeStateVector(source);
      values.delete(0, values.length);
      const parts = createWorkspaceUpdateParts(
        target,
        Y.encodeStateAsUpdate(source, before),
      );
      const deleted = deletedPerTransaction(target);
      try {
        for (let part = parts.next(32); part; part = parts.next(32))
          part.apply?.();
      } finally {
        deleted.stop();
      }
      expect(deleted.counts.length).toBeGreaterThan(4);
      expect(Math.max(...deleted.counts)).toBeLessThanOrEqual(32);
      expect(target.getArray('values').length).toBe(0);
    } finally {
      source.destroy();
      target.destroy();
    }
  });

  it('starts a part at what the next struct waits on, not at everything before it', async () => {
    const base = await WorkspaceTesting.open({ workspaceId: 'parts-chain' });
    const seed = Y.encodeStateAsUpdate(base.ydoc);
    const agent = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-chain-agent' },
      seed,
    );
    const user = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-chain-user' },
      seed,
    );
    const whole = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-chain-whole' },
      seed,
    );
    try {
      // A lower id writes first in clock order but last in the update.
      agent.ydoc.clientID = 10;
      user.ydoc.clientID = 2_000_000_000;
      const before = Y.encodeStateVector(agent.ydoc);
      const ids = Array.from({ length: 1500 }, (_, index) => `a${index}`);
      addFrames(agent.getPages()[0]!.sceneGraph, ids);
      Y.applyUpdate(user.ydoc, Y.encodeStateAsUpdate(agent.ydoc, before));
      // The user renames the node the agent made last.
      user
        .getPages()[0]!
        .sceneGraph.updateNode(ids.at(-1)!, { name: 'Renamed' });
      const update = Y.mergeUpdates([
        Y.encodeStateAsUpdate(agent.ydoc, before),
        Y.encodeStateAsUpdate(user.ydoc, before),
      ]);
      Y.applyUpdate(whole.ydoc, update);

      const minStructs = 64;
      const parts = createWorkspaceUpdateParts(base.ydoc, update);
      const sizes: number[] = [];
      for (
        let part = parts.next(minStructs);
        part;
        part = parts.next(minStructs)
      ) {
        if (!part.apply) continue;
        const start = total(base.ydoc);
        part.apply();
        sizes.push(total(base.ydoc) - start);
        expect(base.ydoc.store.pendingStructs).toBeNull();
      }
      // A frame is a few dozen structs: a part closes at the next node.
      expect(Math.max(...sizes)).toBeLessThanOrEqual(minStructs * 2);
      expect(shape(base)).toEqual(shape(whole));
      expect(Y.encodeStateVector(base.ydoc)).toEqual(
        Y.encodeStateVector(whole.ydoc),
      );
    } finally {
      for (const doc of [base, agent, user, whole]) await doc.destroy();
    }
  });

  it('applies what a part depends on with it: nothing waits as pending', async () => {
    const base = await WorkspaceTesting.open({ workspaceId: 'parts-pending' });
    const seed = Y.encodeStateAsUpdate(base.ydoc);
    const low = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-pending-low' },
      seed,
    );
    const high = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-pending-high' },
      seed,
    );
    try {
      low.ydoc.clientID = 10;
      high.ydoc.clientID = 2_000_000_000;
      const before = Y.encodeStateVector(low.ydoc);
      // The low client makes a page; the high client fills it. Encoded high
      // client first, so every node comes before the page it lands on.
      const pageId = low.addPage('New');
      Y.applyUpdate(high.ydoc, Y.encodeStateAsUpdate(low.ydoc, before));
      const ids = Array.from({ length: 300 }, (_, index) => `p${index}`);
      addFrames(high.getPage(pageId)!.sceneGraph, ids);
      const update = Y.mergeUpdates([
        Y.encodeStateAsUpdate(low.ydoc, before),
        Y.encodeStateAsUpdate(high.ydoc, before),
      ]);
      const parts = createWorkspaceUpdateParts(base.ydoc, update);
      let applied = 0;
      for (let part = parts.next(32); part; part = parts.next(32)) {
        if (!part.apply) continue;
        part.apply();
        applied += 1;
        expect(base.ydoc.store.pendingStructs).toBeNull();
      }
      expect(applied).toBeGreaterThan(4);
      expect(base.getPage(pageId)!.sceneGraph.getAllNodes().size).toBe(300);
    } finally {
      for (const doc of [base, low, high]) await doc.destroy();
    }
  });

  it('parts deletes inside many existing nodes by node, and a removal without re-walking it', async () => {
    const base = await WorkspaceTesting.open({
      workspaceId: 'parts-delete-only',
    });
    const graph = base.getPages()[0]!.sceneGraph;
    const ids = Array.from({ length: 2000 }, (_, index) => `d${index}`);
    const red = { r: 1, g: 0, b: 0, a: 1 };
    graph.batchUpdate(() => {
      for (const [index, id] of ids.entries()) {
        const node = createNode('frame', {
          transform: { x: index, y: 0, width: 10, height: 10 },
          fills: {
            fills: [
              {
                paint: { type: 'solid', color: red },
                visible: true,
                opacity: 1,
              },
            ],
          },
        });
        node.id = id;
        graph.addNode(node, index % 4 === 0 ? null : `d${index - (index % 4)}`);
      }
    });
    const writer = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'parts-delete-only-writer' },
      Y.encodeStateAsUpdate(base.ydoc),
    );
    try {
      const writerGraph = writer.getPages()[0]!.sceneGraph;
      const minStructs = 64;
      const measure = (update: Uint8Array, check: () => void) => {
        expect(
          workspaceUpdatePartsIfLarge(base.ydoc, update, 128),
        ).not.toBeNull();
        const parts = createWorkspaceUpdateParts(base.ydoc, update);
        const deleted = deletedPerTransaction(base.ydoc);
        try {
          for (
            let part = parts.next(minStructs);
            part;
            part = parts.next(minStructs)
          ) {
            part.apply?.();
            check();
          }
        } finally {
          deleted.stop();
        }
        return deleted.counts;
      };

      // Remove the fill of every node: deletes only, no structs.
      let before = Y.encodeStateVector(writer.ydoc);
      writerGraph.batchUpdate(() => {
        for (const id of ids) {
          const row =
            writerGraph.getNode(id)!.components.fills!.fills[0]!.referenceId!;
          writerGraph.removeCollectionItem(id, 'fills', row);
        }
      });
      const fills = measure(
        Y.encodeStateAsUpdate(writer.ydoc, before),
        () => {},
      );
      expect(fills.length).toBeGreaterThan(4);
      expect(Math.max(...fills)).toBeLessThanOrEqual(minStructs + 16);
      for (const id of ids)
        expect(graph.getNode(id)!.components.fills?.fills ?? []).toEqual([]);

      // Remove every node: children first, each deleted once.
      before = Y.encodeStateVector(writer.ydoc);
      writerGraph.batchUpdate(() => {
        for (const [index, id] of ids.entries())
          if (index % 4 === 0) writerGraph.removeNode(id);
      });
      const parents = new Map(
        ids.map((id) => [id, graph.getNode(id)!.parentId]),
      );
      // One assertion per part: an expect per node per part is ~1M matcher
      // calls over ~1k parts, which is the test's own cost, not the parts'.
      const removal = measure(
        Y.encodeStateAsUpdate(writer.ydoc, before),
        () => {
          const moved: string[] = [];
          for (const [id, node] of graph.getAllNodes())
            if (node.parentId !== parents.get(id)) moved.push(id);
          expect(moved).toEqual([]);
        },
      );
      expect(Math.max(...removal)).toBeLessThanOrEqual(minStructs * 4);
      expect(graph.getAllNodes().size).toBe(0);
    } finally {
      for (const doc of [base, writer]) await doc.destroy();
    }
  });
});
