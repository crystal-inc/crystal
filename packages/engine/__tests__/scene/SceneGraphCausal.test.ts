import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  SceneGraph,
  readNativeTransformWriteToken,
  matchesNativeTransformWriteToken,
} from '../../src/scene/SceneGraph';
import { createTestNode } from '@repo/engine/testing';

describe('SceneGraph causal batches', () => {
  it('copies exact transaction source and direct facts without draining ordinary journals', () => {
    const doc = new Y.Doc();
    const nodes = doc.getMap<Y.Map<unknown>>('nodes');
    const origin = {};
    const graph = new SceneGraph(doc, nodes, origin);
    const node = createTestNode('rect');
    graph.addNode(node);
    graph.getRecentNodeChanges();
    const causal = vi.fn();
    const ordinary = vi.fn();
    graph.subscribeAll(causal, { causal: true });
    graph.subscribeAll(ordinary);
    graph.updateComponent(node.id, 'transform', { width: 123 });
    expect(causal.mock.calls[0]?.[1]).toEqual({
      transformOnly: true,
      source: { local: true, origin },
      facts: [
        {
          kind: 'map',
          nodeId: node.id,
          path: [],
          keys: [{ key: 'transform:width', action: 'update' }],
        },
      ],
    });
    expect(ordinary.mock.calls[0]?.[1]).toEqual({ transformOnly: true });
    const changes = graph.getRecentNodeChanges();
    expect(changes.get(node.id)?.touched).toEqual(new Set(['transform']));
    expect(changes.has(node.id)).toBe(true);
  });
  it('copies coalesced position actions without materializing old map values', () => {
    const doc = new Y.Doc();
    const nodes = doc.getMap<Y.Map<unknown>>('nodes');
    const graph = new SceneGraph(doc, nodes, {});
    const ids = Array.from({ length: 128 }, () => createTestNode('rect'));
    graph.batchUpdate(() => {
      for (const node of ids) graph.addNode(node);
    });
    const listener = vi.fn();
    graph.subscribeAll(listener, { causal: true });
    const keys = vi.spyOn(Y.YEvent.prototype, 'keys', 'get');
    try {
      graph.batchUpdate(() => {
        for (const node of ids) {
          graph.updateComponent(node.id, 'transform', { x: 1, y: 2 });
          graph.updateComponent(node.id, 'transform', { x: 3 });
        }
      });
      expect(keys).not.toHaveBeenCalled();
      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener.mock.calls[0]![1].facts).toEqual(
        ids.map((node) => ({
          kind: 'map',
          nodeId: node.id,
          path: [],
          keys: [
            { key: 'transform:x', action: 'update' },
            { key: 'transform:y', action: 'update' },
          ],
        })),
      );
      for (const node of ids) {
        expect(graph.getNode(node.id)?.components.transform.x).toBe(3);
        expect(graph.getNode(node.id)?.components.transform.y).toBe(2);
      }
    } finally {
      keys.mockRestore();
      graph.destroy();
      doc.destroy();
    }
  });

  it('reports received transactions with exact opaque origins and stable retained facts', () => {
    const a = new Y.Doc();
    const nodesA = a.getMap<Y.Map<unknown>>('nodes');
    const graphA = new SceneGraph(a, nodesA, {});
    const node = createTestNode('rect');
    graphA.addNode(node);
    const b = new Y.Doc();
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    const graphB = new SceneGraph(b, b.getMap('nodes'), {});
    const listener = vi.fn();
    graphB.subscribeAll(listener, { causal: true });
    const state = Y.encodeStateVector(b);
    graphA.updateComponent(node.id, 'transform', { height: 123 });
    const origin = { kind: 'local-looking' };
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a, state), origin);
    const info = listener.mock.calls[0]![1];
    expect(info.source.local).toBe(false);
    expect(info.source.origin).toBe(origin);
    expect(info.facts).toEqual([
      {
        kind: 'map',
        nodeId: node.id,
        path: [],
        keys: [{ key: 'transform:height', action: 'update' }],
      },
    ]);
    graphB.updateComponent(node.id, 'transform', { height: 456 });
    expect(info.facts[0].keys[0]).toEqual({
      key: 'transform:height',
      action: 'update',
    });
  });

  it('copies top-map insertion/recreation/deletion and nested map actions', () => {
    const doc = new Y.Doc();
    const nodes = doc.getMap<Y.Map<unknown>>('nodes');
    const graph = new SceneGraph(doc, nodes, {});
    const listener = vi.fn();
    graph.subscribeAll(listener, { causal: true });
    const node = createTestNode('rect');
    graph.addNode(node);
    expect(listener.mock.calls[0]![1].facts).toEqual([
      { kind: 'node', nodeId: node.id, action: 'add' },
    ]);
    const yNode = nodes.get(node.id)!;
    doc.transact(() => yNode.set('appearance:custom', 1));
    doc.transact(() => yNode.set('appearance:custom', 2));
    doc.transact(() => yNode.delete('appearance:custom'));
    expect(
      listener.mock.calls.slice(1).map((call) => call[1].facts[0].keys),
    ).toEqual([
      [{ key: 'appearance:custom', action: 'add' }],
      [{ key: 'appearance:custom', action: 'update' }],
      [{ key: 'appearance:custom', action: 'delete' }],
    ]);
    const replacement = new Y.Map<unknown>();
    for (const [key, value] of yNode)
      replacement.set(
        key,
        value instanceof Y.AbstractType ? value.clone() : value,
      );
    doc.transact(() => nodes.set(node.id, replacement));
    expect(listener.mock.calls.at(-1)![1].facts).toEqual([
      { kind: 'node', nodeId: node.id, action: 'update' },
    ]);
    graph.removeNode(node.id);
    expect(listener.mock.calls.at(-1)![1].facts).toEqual([
      { kind: 'node', nodeId: node.id, action: 'delete' },
    ]);
  });

  it('copies XML structure, element attrs and XmlText formatting removals without content', () => {
    const doc = new Y.Doc();
    const nodes = doc.getMap<Y.Map<unknown>>('nodes');
    const graph = new SceneGraph(doc, nodes, {});
    const node = createTestNode('text');
    graph.addNode(node);
    const fragment = nodes.get(node.id)!.get('text:doc') as Y.XmlFragment;
    const paragraph = fragment.get(0) as Y.XmlElement;
    const text = new Y.XmlText();
    paragraph.insert(0, [text]);
    text.insert(0, 'abc');
    const listener = vi.fn();
    graph.subscribeAll(listener, { causal: true });
    text.format(0, 3, { bold: true, fontSize: 24 });
    expect(listener.mock.calls.at(-1)![1].facts).toEqual([
      {
        kind: 'sequence',
        nodeId: node.id,
        path: ['text:doc', 0, 0],
        inserted: 0,
        deleted: 0,
        formatKeys: ['bold', 'fontSize'],
      },
    ]);
    text.format(0, 3, { bold: null });
    expect(listener.mock.calls.at(-1)![1].facts[0].formatKeys).toEqual([
      'bold',
    ]);
    const count = listener.mock.calls.length;
    text.format(0, 0, { bold: true });
    text.format(0, 3, { fontSize: 24 });
    expect(
      listener.mock.calls.slice(count).flatMap((call) => call[1].facts),
    ).toEqual([]);
    paragraph.setAttribute('align', 'right');
    expect(listener.mock.calls.at(-1)![1].facts).toEqual([
      {
        kind: 'map',
        nodeId: node.id,
        path: ['text:doc', 0],
        keys: [{ key: 'align', action: 'add' }],
      },
    ]);
    paragraph.insert(1, [new Y.XmlText()]);
    expect(listener.mock.calls.at(-1)![1].facts).toEqual([
      {
        kind: 'sequence',
        nodeId: node.id,
        path: ['text:doc', 0],
        inserted: 1,
        deleted: 0,
        formatKeys: [],
      },
    ]);
    paragraph.delete(1, 1);
    expect(listener.mock.calls.at(-1)![1].facts[0].deleted).toBe(1);
  });
  it('keeps projected hierarchy consequences out of direct write facts', () => {
    const doc = new Y.Doc();
    const graph = new SceneGraph(doc, doc.getMap('nodes'), {});
    const parent = createTestNode('frame');
    const child = createTestNode('rect');
    graph.addNode(parent);
    graph.addNode(child, parent.id);
    const listener = vi.fn();
    graph.subscribeAll(listener, { causal: true });
    graph.removeNodeOnly(parent.id);
    expect(listener.mock.calls[0]![0]).toEqual(new Set([parent.id, child.id]));
    expect(listener.mock.calls[0]![1].facts).toEqual([
      { kind: 'node', nodeId: parent.id, action: 'delete' },
    ]);
  });

  it('detaches causal collection without altering ordinary subscriber delivery', () => {
    const doc = new Y.Doc();
    const graph = new SceneGraph(doc, doc.getMap('nodes'), {});
    const node = createTestNode('rect');
    graph.addNode(node);
    const causal = vi.fn();
    const ordinary = vi.fn();
    const unsubscribe = graph.subscribeAll(causal, { causal: true });
    graph.subscribeAll(ordinary);
    unsubscribe();
    graph.updateComponent(node.id, 'transform', { width: 123 });
    expect(causal).not.toHaveBeenCalled();
    expect(ordinary.mock.calls[0]![1]).toEqual({ transformOnly: true });
    graph.destroy();
    graph.updateComponent(node.id, 'transform', { width: 456 });
    expect(ordinary).toHaveBeenCalledTimes(1);
  });
});

describe('native transform write identity', () => {
  it('changes only for the actual field write, including same-value ABA and writes before transaction publication', () => {
    const doc = new Y.Doc();
    const graph = new SceneGraph(doc, doc.getMap<Y.Map<unknown>>('nodes'), {});
    const node = createTestNode('rect');
    graph.addNode(node);
    const first = readNativeTransformWriteToken(graph, node.id, 'width');
    expect(typeof first).toBe('string');
    graph.updateComponent(node.id, 'transform', { height: 75 });
    expect(readNativeTransformWriteToken(graph, node.id, 'width')).toBe(first);
    doc.transact(() => {
      graph.updateComponent(node.id, 'transform', { width: 200 });
      graph.updateComponent(node.id, 'transform', {
        width: node.components.transform.width,
      });
      expect(readNativeTransformWriteToken(graph, node.id, 'width')).not.toBe(
        first,
      );
      expect(
        readNativeTransformWriteToken(graph, node.id, 'width'),
      ).toBeDefined();
    });
    graph.removeNode(node.id);
    expect(
      readNativeTransformWriteToken(graph, node.id, 'width'),
    ).toBeUndefined();
    graph.destroy();
    doc.destroy();
  });
  it('declines foreign or replaced capabilities and releases certification with the graph owner', () => {
    const doc = new Y.Doc();
    const graph = new SceneGraph(doc, doc.getMap<Y.Map<unknown>>('nodes'), {});
    const node = createTestNode('rect');
    graph.addNode(node);
    expect(
      readNativeTransformWriteToken(new Proxy(graph, {}), node.id, 'width'),
    ).toBeUndefined();
    const writer = vi.spyOn(graph, 'updateComponent');
    expect(
      readNativeTransformWriteToken(graph, node.id, 'width'),
    ).toBeUndefined();
    writer.mockRestore();
    const batch = vi.spyOn(graph, 'batchUpdate');
    expect(
      readNativeTransformWriteToken(graph, node.id, 'width'),
    ).toBeUndefined();
    batch.mockRestore();
    const capability = vi
      .spyOn(SceneGraph, 'readNativeTransformWriteToken')
      .mockImplementation(() => {
        throw new Error('replaced capability must not run');
      });
    expect(
      readNativeTransformWriteToken(graph, node.id, 'width'),
    ).toBeUndefined();
    capability.mockRestore();
    expect(
      readNativeTransformWriteToken(graph, node.id, 'width'),
    ).toBeDefined();
    graph.destroy();
    expect(
      readNativeTransformWriteToken(graph, node.id, 'width'),
    ).toBeUndefined();
    doc.destroy();
  });
});

it('recognizes only the same canonical field restored by native Undo lineage', () => {
  const doc = new Y.Doc();
  const origin = {};
  const graph = new SceneGraph(
    doc,
    doc.getMap<Y.Map<unknown>>('nodes'),
    origin,
  );
  const node = createTestNode('rect');
  const other = createTestNode('rect');
  graph.addNode(node);
  graph.addNode(other);
  const history = new Y.UndoManager(doc.getMap('nodes'), {
    trackedOrigins: new Set([origin]),
  });
  const token = readNativeTransformWriteToken(graph, node.id, 'width');
  if (token === undefined) throw new Error('native field requires a token');
  expect(matchesNativeTransformWriteToken(graph, node.id, 'width', token)).toBe(
    true,
  );
  graph.updateComponent(node.id, 'transform', { width: 200 });
  expect(matchesNativeTransformWriteToken(graph, node.id, 'width', token)).toBe(
    false,
  );
  history.undo();
  expect(readNativeTransformWriteToken(graph, node.id, 'width')).not.toBe(
    token,
  );
  expect(matchesNativeTransformWriteToken(graph, node.id, 'width', token)).toBe(
    true,
  );
  expect(
    matchesNativeTransformWriteToken(graph, node.id, 'height', token),
  ).toBe(false);
  expect(
    matchesNativeTransformWriteToken(graph, other.id, 'width', token),
  ).toBe(false);
  expect(
    matchesNativeTransformWriteToken(
      new Proxy(graph, {}),
      node.id,
      'width',
      token,
    ),
  ).toBe(false);
  for (const invalid of [
    undefined,
    null,
    {},
    '',
    'x:y',
    '-1:0',
    '0:9007199254740992',
    '999999999:0',
    '0:0',
  ])
    expect(
      Reflect.apply(matchesNativeTransformWriteToken, undefined, [
        graph,
        node.id,
        'width',
        invalid,
      ]),
    ).toBe(false);
  doc.transact(() => {
    graph.updateComponent(node.id, 'transform', { width: 300 });
    graph.updateComponent(node.id, 'transform', {
      width: node.components.transform.width,
    });
  }, 'independent');
  expect(matchesNativeTransformWriteToken(graph, node.id, 'width', token)).toBe(
    false,
  );
  const capability = vi
    .spyOn(SceneGraph, 'matchesNativeTransformWriteToken')
    .mockImplementation(() => {
      throw new Error('replaced capability must not run');
    });
  expect(matchesNativeTransformWriteToken(graph, node.id, 'width', token)).toBe(
    false,
  );
  capability.mockRestore();
  history.destroy();
  graph.destroy();
  expect(matchesNativeTransformWriteToken(graph, node.id, 'width', token)).toBe(
    false,
  );
  doc.destroy();
});
