import { assignNumberedNodeNames } from '../../src/operations/assignNumberedNodeNames';
import { describe, expect, it, vi } from 'vitest';
import {
  applyOps,
  CompactDocumentState,
  encodeSnapshot,
  type ClientBatch,
  type DocumentOp,
} from '@repo/document-ops';
import {
  CompactDocument,
  CompactSceneGraph,
  type DocumentChange,
} from '../../src/compact';
import { createTestNode } from '../../src/testing';
import type { SceneChangeFact } from '../../src/scene/changeFacts';

const PAGE = {
  'sys:name': 'Page',
  'sys:placement': { parentId: null, index: 'a0' },
};

/** A server state with pages, shared by every client of a test. */
function serverState(pages = ['p']): CompactDocumentState {
  const state = new CompactDocumentState();
  const ops: DocumentOp[] = pages.map((id, i) => ({
    op: 'create',
    kind: 'page',
    id,
    props: { ...PAGE, 'sys:placement': { parentId: null, index: `a${i}` } },
  }));
  const result = applyOps(state, { opId: 'seed', baseSeq: 0, ops }, 1);
  if (result.status !== 'accepted') throw new Error('seed refused');
  return state;
}

function client(state: CompactDocumentState, clientID = 11) {
  const sent: ClientBatch[] = [];
  const doc = new CompactDocument(
    // Each client holds its own copy of the committed state.
    CompactDocument.fromSnapshot(encodeSnapshot(state, { clocks: true }))
      .committed,
    { clientID, outbox: { send: (batch) => sent.push(batch) } },
  );
  return { doc, sent };
}

function recordFacts(graph: CompactSceneGraph) {
  const batches: {
    source: string;
    facts: readonly SceneChangeFact[];
    dirty: string[];
  }[] = [];
  graph.subscribeAll(
    (dirty, batch) =>
      batches.push({
        source: batch.source.kind,
        facts: batch.facts,
        dirty: [...dirty],
      }),
    {
      causal: true,
    },
  );
  return batches;
}

describe('CompactDocument: transactions and the outbox', () => {
  it('captures canonical child order across Compact transactions and disposal', () => {
    const { doc } = client(serverState());
    const graph = new CompactSceneGraph(doc, 'p');
    const frame = createTestNode('frame');
    const child = createTestNode('rect');
    graph.addNode(frame);
    const original = graph.captureSettledChildOrder()!;
    graph.batchUpdate(() => {
      graph.addNode(child, frame.id);
      expect(graph.captureSettledChildOrder()).toBeUndefined();
    });
    const inserted = graph.captureSettledChildOrder()!;
    graph.removeNode(child.id);
    expect(graph.captureSettledChildOrder()!.has(frame.id)).toBe(false);
    graph.destroy();
    doc.destroy();
    expect(original.has(frame.id)).toBe(false);
    expect(inserted.get(frame.id)).toEqual([child.id]);
  });
  it('allocates names from committed counts and falls back inside a pending write', () => {
    const { doc } = client(serverState());
    const graph = new CompactSceneGraph(doc, 'p');
    graph.addNode({ ...createTestNode('rect'), name: 'Label 2' });
    const next = () => {
      const copy = { ...createTestNode('rect'), name: 'Label' };
      assignNumberedNodeNames(graph, [copy]);
      return copy.name;
    };
    const scan = vi.spyOn(graph, 'getNodeNames');
    expect(next()).toBe('Label 3');
    expect(scan).not.toHaveBeenCalled();
    graph.batchUpdate(() => {
      graph.addNode({ ...createTestNode('rect'), name: 'Label 8' });
      expect(next()).toBe('Label 9');
    });
    expect(next()).toBe('Label 9');
    graph.destroy();
    doc.destroy();
  });

  it('says that its version has not counted what an open Compact write changed', () => {
    const { doc } = client(serverState());
    const graph = new CompactSceneGraph(doc, 'p');
    const node = createTestNode('rect');
    graph.addNode(node);
    const version = graph.getVersion();
    graph.batchUpdate(() => {
      graph.updateComponent(node.id, 'transform', { x: 72 });
      expect(graph.getNode(node.id)?.components.transform.x).toBe(72);
      expect(graph.getVersion()).toBe(version);
      expect(graph.readsMatchVersion()).toBe(false);
    });
    expect(graph.readsMatchVersion()).toBe(true);
    expect(graph.getVersion()).not.toBe(version);
    graph.destroy();
    doc.destroy();
  });
  it.each([10, 100, 1000])(
    'removes a canonical leaf without scanning %s unrelated roots',
    (count) => {
      const { doc } = client(serverState());
      const graph = new CompactSceneGraph(doc, 'p');
      const parent = createTestNode('frame');
      const leaf = createTestNode('rect');
      graph.batchUpdate(() => {
        for (let i = 0; i < count; i++) graph.addNode(createTestNode('rect'));
        graph.addNode(parent);
        graph.addNode(leaf, parent.id);
      });
      const parentBefore = graph.getNode(parent.id);
      const reads = vi.spyOn(doc, 'get');
      let readCount = 0;
      try {
        graph.removeNode(leaf.id);
        readCount = reads.mock.calls.length;
      } finally {
        reads.mockRestore();
      }
      expect(graph.getNode(leaf.id)).toBeUndefined();
      expect(graph.getNode(parent.id)).toBe(parentBefore);
      expect(graph.getChildIds(parent.id)).toEqual([]);
      expect(graph.getRootIds()).toHaveLength(count + 1);
      expect(readCount).toBeLessThan(40);
      graph.destroy();
      doc.destroy();
    },
  );

  it('does not reproject unrelated roots to wrap an existing layer', () => {
    const { doc } = client(serverState());
    const graph = new CompactSceneGraph(doc, 'p');
    const wrapper = createTestNode('frame');
    const child = createTestNode('rect');
    const branch = createTestNode('frame');
    const unrelated = createTestNode('rect');
    graph.batchUpdate(() => {
      graph.addNode(branch);
      graph.addNode(unrelated, branch.id);
      graph.addNode(child);
    });
    const read = vi.spyOn(doc, 'get');
    graph.batchUpdate(() => {
      graph.addNode(wrapper);
      graph.moveNode(child.id, wrapper.id);
    });
    const reads = read.mock.calls.filter(([, id]) => id === unrelated.id);
    read.mockRestore();
    expect(graph.getChildIds(wrapper.id)).toEqual([child.id]);
    expect(reads).toHaveLength(0);
    graph.destroy();
    doc.destroy();
  });

  it('keeps a new child rooted when its formerly empty parent leaves in the same batch', () => {
    const { doc } = client(serverState());
    const graph = new CompactSceneGraph(doc, 'p');
    const parent = createTestNode('frame');
    const child = createTestNode('rect');
    graph.addNode(parent);
    graph.batchUpdate(() => {
      graph.addNode(child, parent.id);
      graph.removeNodeOnly(parent.id);
    });
    expect(graph.getNode(child.id)?.parentId).toBeNull();
    expect(graph.getRootIds()).toEqual([child.id]);
    graph.destroy();
    doc.destroy();
  });

  it('sends one batch per outermost transaction, based at the committed head', () => {
    const { doc, sent } = client(serverState());
    const graph = new CompactSceneGraph(doc, 'p');
    const a = createTestNode('rect');
    const b = createTestNode('rect');
    graph.batchUpdate(() => {
      graph.addNode(a, null);
      graph.batchUpdate(() => graph.addNode(b, a.id));
      graph.updateComponent(a.id, 'transform', { x: 7 });
    });
    graph.batchUpdate(() => {});
    expect(sent).toHaveLength(1);
    expect(sent[0]!.baseSeq).toBe(1);
    expect(sent[0]!.ops.map((op) => op.op)).toEqual([
      'create',
      'create',
      'set',
    ]);
    expect(doc.pendingBatches).toHaveLength(1);
  });

  it('reads its own writes inside the batch, hierarchy included', () => {
    const { doc } = client(serverState());
    const graph = new CompactSceneGraph(doc, 'p');
    const frame = createTestNode('frame');
    const child = createTestNode('rect');
    graph.batchUpdate(() => {
      graph.addNode(frame, null);
      graph.addNode(child, frame.id);
      expect(graph.getChildIds(frame.id)).toEqual([child.id]);
      graph.moveNode(child.id, null);
      expect(graph.getChildIds(frame.id)).toEqual([]);
      expect(graph.getRootIds()).toEqual([frame.id, child.id]);
      graph.removeNode(frame.id);
      expect(graph.getNode(frame.id)).toBeUndefined();
    });
    expect(graph.getRootIds()).toEqual([child.id]);
  });
});

describe('CompactDocument: server answers', () => {
  it('moves an acknowledged batch into the committed state without publishing', () => {
    const { doc, sent } = client(serverState());
    const graph = new CompactSceneGraph(doc, 'p');
    const node = createTestNode('rect');
    graph.addNode(node, null);
    const batches = recordFacts(graph);
    expect(doc.acknowledge(sent[0]!.opId, 2)).toBe(true);
    expect(doc.pendingBatches).toHaveLength(0);
    expect(doc.committed.exists('node', node.id)).toBe(true);
    expect(graph.getNode(node.id)).toBeDefined();
    expect(batches).toEqual([]);
  });

  it('drops a rejected batch and re-derives the effective state from the rest', () => {
    const { doc, sent } = client(serverState());
    const graph = new CompactSceneGraph(doc, 'p');
    const node = createTestNode('rect', { transform: { x: 1 } });
    graph.addNode(node, null);
    doc.acknowledge(sent[0]!.opId, 2);
    graph.updateComponent(node.id, 'transform', { x: 50 }); // will be refused
    graph.updateComponent(node.id, 'appearance', { opacity: 0.5 }); // stays
    const batches = recordFacts(graph);
    doc.reject(sent[1]!.opId, { code: 'policy', opIndex: 0, message: 'no' });
    expect(graph.getNode(node.id)!.components.transform.x).toBe(1);
    expect(graph.getNode(node.id)!.components.appearance.opacity).toBe(0.5);
    expect(batches).toEqual([
      {
        source: 'remote',
        dirty: [node.id],
        facts: [
          {
            kind: 'field',
            nodeId: node.id,
            component: 'transform',
            field: 'x',
            replaced: true,
          },
        ],
      },
    ]);
  });

  it('masks a remote write to a key this client still has pending (its own write is sequenced later)', () => {
    const { doc, sent } = client(serverState());
    const graph = new CompactSceneGraph(doc, 'p');
    const node = createTestNode('rect');
    graph.addNode(node, null);
    doc.acknowledge(sent[0]!.opId, 2);
    graph.updateComponent(node.id, 'transform', { x: 10 });
    const batches = recordFacts(graph);
    const remote = (seq: number, ops: DocumentOp[]) =>
      doc.applyRemote({ seq, opId: `r${seq}`, actorId: 'peer', ops });
    remote(3, [
      { op: 'set', kind: 'node', id: node.id, key: 'transform:x', value: 99 },
    ]);
    expect(graph.getNode(node.id)!.components.transform.x).toBe(10);
    expect(batches).toEqual([]);
    remote(4, [
      { op: 'set', kind: 'node', id: node.id, key: 'transform:y', value: 5 },
    ]);
    expect(graph.getNode(node.id)!.components.transform.y).toBe(5);
    expect(batches.map((b) => b.source)).toEqual(['remote']);
    // The server sequences ours after the peer's: ours wins, committed agrees.
    doc.acknowledge(sent[1]!.opId, 5);
    expect(doc.committed.get('node', node.id, 'transform:x')).toBe(10);
    expect(graph.getNode(node.id)!.components.transform.x).toBe(10);
  });

  it('treats the broadcast of its own batch as the acknowledgement', () => {
    const { doc, sent } = client(serverState());
    const graph = new CompactSceneGraph(doc, 'p');
    graph.addNode(createTestNode('rect'), null);
    doc.applyRemote({
      seq: 2,
      opId: sent[0]!.opId,
      actorId: 'me',
      ops: sent[0]!.ops,
    });
    expect(doc.pendingBatches).toHaveLength(0);
    expect(doc.committed.headSeq).toBe(2);
  });

  it('rebuilds a text body whose pending update was refused', () => {
    const { doc, sent } = client(serverState());
    const graph = new CompactSceneGraph(doc, 'p');
    const text = createTestNode('text');
    graph.addNode(text, null);
    doc.acknowledge(sent[0]!.opId, 2);
    graph.editTextBody(text.id, (body) => body.setPlainText('kept'));
    doc.acknowledge(sent[1]!.opId, 3);
    const before = graph.textBodyFragment(text.id);
    graph.editTextBody(text.id, (body) => body.setPlainText('refused'));
    const batches = recordFacts(graph);
    doc.reject(sent[2]!.opId, { code: 'policy', opIndex: 0, message: 'no' });
    expect(graph.readTextBody(text.id)).toEqual(
      expect.objectContaining({
        content: [
          expect.objectContaining({
            content: [{ type: 'text', text: 'kept' }],
          }),
        ],
      }),
    );
    expect(graph.textBodyFragment(text.id)).not.toBe(before);
    expect(batches[0]!.facts).toEqual([
      {
        kind: 'textBody',
        nodeId: text.id,
        replaced: true,
        content: false,
        formats: [],
      },
    ]);
  });

  it('integrates another client’s body update into a body this client has open', () => {
    const state = serverState();
    const a = client(state, 1);
    const b = client(state, 2);
    const graphA = new CompactSceneGraph(a.doc, 'p');
    const graphB = new CompactSceneGraph(b.doc, 'p');
    const text = createTestNode('text');
    graphA.addNode(text, null);
    const deliver = (
      from: { sent: ClientBatch[] },
      to: CompactDocument,
      self: CompactDocument,
      seq: number,
    ) => {
      const batch = from.sent.shift()!;
      self.acknowledge(batch.opId, seq);
      to.applyRemote({ seq, opId: batch.opId, actorId: 'x', ops: batch.ops });
    };
    deliver(a, b.doc, a.doc, 2);
    graphB.readTextBody(text.id); // materialize B's body
    graphA.editTextBody(text.id, (body) => body.setPlainText('from A'));
    const batches = recordFacts(graphB);
    deliver(a, b.doc, a.doc, 3);
    expect(graphB.readTextBody(text.id)).toEqual(graphA.readTextBody(text.id));
    expect(batches[0]!.facts).toEqual([
      expect.objectContaining({
        kind: 'textBody',
        nodeId: text.id,
        replaced: false,
        content: true,
      }),
    ]);
  });
});

describe('CompactSceneGraph: pages', () => {
  it('moves a subtree between pages with one placement write', () => {
    const { doc, sent } = client(serverState(['p', 'q']));
    const p = new CompactSceneGraph(doc, 'p');
    const q = new CompactSceneGraph(doc, 'q');
    const frame = createTestNode('frame');
    const child = createTestNode('rect');
    p.batchUpdate(() => {
      p.addNode(frame, null);
      p.addNode(child, frame.id);
    });
    const removed: string[][] = [];
    const added: string[][] = [];
    p.subscribeStructure((change) => removed.push([...change.removed].sort()));
    q.subscribeStructure((change) => added.push([...change.added].sort()));
    doc.transact('move', () =>
      doc.set('node', frame.id, 'sys:placement', {
        parentId: 'q',
        parentKind: 'page',
        index: 'a0',
      }),
    );
    expect(p.getAllNodes().size).toBe(0);
    expect([...q.getAllNodes().keys()].sort()).toEqual(
      [frame.id, child.id].sort(),
    );
    expect(q.getChildIds(frame.id)).toEqual([child.id]);
    expect(removed).toEqual([[frame.id, child.id].sort()]);
    expect(added).toEqual([[frame.id, child.id].sort()]);
    expect(sent.at(-1)!.ops).toHaveLength(1);
  });

  it('decodes a page of a lazily opened snapshot only when its graph is built', () => {
    const { doc, sent } = client(serverState(['p', 'q']));
    const p = new CompactSceneGraph(doc, 'p');
    const q = new CompactSceneGraph(doc, 'q');
    p.addNode(createTestNode('rect'), null);
    q.addNode(createTestNode('rect'), null);
    const server = serverState(['p', 'q']);
    for (const [seq, batch] of sent.entries()) applyOps(server, batch, seq + 2);
    const lazy = CompactDocument.fromSnapshot(encodeSnapshot(server));
    expect(lazy.isPageLoaded('p')).toBe(false);
    expect(lazy.isPageLoaded('q')).toBe(false);
    const lp = new CompactSceneGraph(lazy, 'p');
    expect(lazy.isPageLoaded('p')).toBe(true);
    expect(lazy.isPageLoaded('q')).toBe(false);
    expect([...lp.getAllNodes().keys()]).toEqual([...p.getAllNodes().keys()]);
  });

  it('reads each cold page directory once across node-page lookups', () => {
    const { doc, sent } = client(serverState(['p', 'q']));
    new CompactSceneGraph(doc, 'p').addNode(createTestNode('rect'), null);
    const onQ = { ...createTestNode('rect'), name: 'display-name' };
    new CompactSceneGraph(doc, 'q').addNode(onQ, null);
    const server = serverState(['p', 'q']);
    for (const [seq, batch] of sent.entries()) applyOps(server, batch, seq + 2);
    const lazy = CompactDocument.fromSnapshot(encodeSnapshot(server));
    const reader = (
      lazy as unknown as {
        snapshot: { createPageNodeLookup(pageId: string): unknown };
      }
    ).snapshot;
    const directory = vi.spyOn(reader, 'createPageNodeLookup');
    expect(lazy.mayContainNode('display-name')).toBe(false);
    expect(lazy.mayContainNode(onQ.id)).toBe(true);
    expect(lazy.isPageLoaded('q')).toBe(false);
    for (let i = 0; i < 3; i++)
      expect(lazy.createNodePageLookup()('absent')).toBeNull();
    expect(directory).toHaveBeenCalledTimes(2);
    expect(lazy.isPageLoaded('q')).toBe(false);
    expect(lazy.createNodePageLookup()(onQ.id)).toBe('q');
    expect(lazy.isPageLoaded('q')).toBe(true);
    expect(lazy.isPageLoaded('p')).toBe(false);
    expect(lazy.createNodePageLookup()('absent')).toBeNull();
    expect(directory).toHaveBeenCalledTimes(2);
  });

  it('publishes a remote batch with the remote source', () => {
    const state = serverState();
    const { doc } = client(state);
    const graph = new CompactSceneGraph(doc, 'p');
    const changes: DocumentChange[] = [];
    doc.subscribe((change) => changes.push(change));
    const batches = recordFacts(graph);
    doc.applyRemote({
      seq: 2,
      opId: 'peer-1',
      actorId: 'peer',
      ops: [
        {
          op: 'create',
          kind: 'node',
          id: 'n1',
          props: {
            'sys:type': 'rect',
            'sys:name': 'R',
            'sys:placement': { parentId: 'p', parentKind: 'page', index: 'a0' },
            'transform:x': 1,
            'transform:y': 2,
            'transform:width': 3,
            'transform:height': 4,
            'transform:basis': { rotation: 0, skew: 0 },
            'transform:flipHorizontal': false,
            'appearance:opacity': 1,
            'appearance:visible': true,
            'appearance:locked': false,
            'appearance:blendMode': 'normal',
          },
        },
      ],
    });
    expect(graph.getNode('n1')?.components.transform).toEqual({
      x: 1,
      y: 2,
      width: 3,
      height: 4,
      rotation: 0,
    });
    expect(batches).toEqual([
      {
        source: 'remote',
        dirty: ['n1'],
        facts: [{ kind: 'node', nodeId: 'n1', change: 'added' }],
      },
    ]);
    expect(changes[0]!.provenance.local).toBe(false);
  });
});
