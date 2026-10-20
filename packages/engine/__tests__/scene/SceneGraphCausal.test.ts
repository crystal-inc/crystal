import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { createTestNode } from '@repo/engine/testing';

describe('SceneGraph causal batches', () => {
  it('classifies its own writes and names direct facts without draining ordinary journals', () => {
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
      source: { kind: 'local-authored' },
      facts: [
        {
          kind: 'field',
          nodeId: node.id,
          component: 'transform',
          field: 'width',
          replaced: true,
        },
      ],
    });
    expect(ordinary.mock.calls[0]?.[1]).toEqual({ transformOnly: true });
    const changes = graph.getRecentNodeChanges();
    expect(changes.get(node.id)?.touched).toEqual(new Set(['transform']));
    expect(changes.has(node.id)).toBe(true);
  });
  it('classifies received transactions as remote and keeps retained facts stable', () => {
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
    expect(info.source).toEqual({ kind: 'remote' });
    const height = {
      kind: 'field',
      nodeId: node.id,
      component: 'transform',
      field: 'height',
      replaced: true,
    };
    expect(info.facts).toEqual([height]);
    graphB.updateComponent(node.id, 'transform', { height: 456 });
    expect(info.facts).toEqual([height]);
  });

  it('names node insertion/recreation/deletion and set/removed component fields', () => {
    const doc = new Y.Doc();
    const nodes = doc.getMap<Y.Map<unknown>>('nodes');
    const graph = new SceneGraph(doc, nodes, {});
    const listener = vi.fn();
    graph.subscribeAll(listener, { causal: true });
    const node = createTestNode('rect');
    graph.addNode(node);
    expect(listener.mock.calls[0]![1].facts).toEqual([
      { kind: 'node', nodeId: node.id, change: 'added' },
    ]);
    const yNode = nodes.get(node.id)!;
    doc.transact(() => yNode.set('appearance:custom', 1));
    doc.transact(() => yNode.set('appearance:custom', 2));
    doc.transact(() => yNode.delete('appearance:custom'));
    const custom = {
      kind: 'field',
      nodeId: node.id,
      component: 'appearance',
      field: 'custom',
      replaced: true,
    };
    expect(listener.mock.calls.slice(1).map((call) => call[1].facts)).toEqual(
      [[custom], [custom], [custom]],
    );
    const replacement = new Y.Map<unknown>();
    for (const [key, value] of yNode)
      replacement.set(
        key,
        value instanceof Y.AbstractType ? value.clone() : value,
      );
    doc.transact(() => nodes.set(node.id, replacement));
    expect(listener.mock.calls.at(-1)![1].facts).toEqual([
      { kind: 'node', nodeId: node.id, change: 'replaced' },
    ]);
    graph.removeNode(node.id);
    expect(listener.mock.calls.at(-1)![1].facts).toEqual([
      { kind: 'node', nodeId: node.id, change: 'removed' },
    ]);
  });

  it('names text body structure, element attrs and formatting removals without content', () => {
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
    const body = { kind: 'textBody', nodeId: node.id, replaced: false };
    expect(listener.mock.calls.at(-1)![1].facts).toEqual([
      { ...body, content: false, formats: ['bold', 'fontSize'] },
    ]);
    text.format(0, 3, { bold: null });
    expect(listener.mock.calls.at(-1)![1].facts).toEqual([
      { ...body, content: false, formats: ['bold'] },
    ]);
    const count = listener.mock.calls.length;
    text.format(0, 0, { bold: true });
    text.format(0, 3, { fontSize: 24 });
    expect(
      listener.mock.calls.slice(count).flatMap((call) => call[1].facts),
    ).toEqual([]);
    paragraph.setAttribute('align', 'right');
    expect(listener.mock.calls.at(-1)![1].facts).toEqual([
      { ...body, content: false, formats: ['align'] },
    ]);
    paragraph.insert(1, [new Y.XmlText()]);
    expect(listener.mock.calls.at(-1)![1].facts).toEqual([
      { ...body, content: true, formats: [] },
    ]);
    paragraph.delete(1, 1);
    expect(listener.mock.calls.at(-1)![1].facts).toEqual([
      { ...body, content: true, formats: [] },
    ]);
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
      { kind: 'node', nodeId: parent.id, change: 'removed' },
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
  it('folds a placement write into one fact for the composite and the legacy pair', () => {
    const doc = new Y.Doc();
    const nodes = doc.getMap<Y.Map<unknown>>('nodes');
    const graph = new SceneGraph(doc, nodes, {});
    const a = createTestNode('frame');
    const b = createTestNode('frame');
    const child = createTestNode('rect');
    graph.addNode(a);
    graph.addNode(b);
    graph.addNode(child, a.id);
    const listener = vi.fn();
    graph.subscribeAll(listener, { causal: true });
    graph.moveNode(child.id, b.id);
    expect(
      listener.mock.calls
        .at(-1)![1]
        .facts.filter((fact: { kind: string }) => fact.kind === 'placement'),
    ).toEqual([
      { kind: 'placement', nodeId: child.id, parent: true, order: true },
    ]);
    // A writer that only knows the legacy index key moved order alone.
    doc.transact(() => nodes.get(child.id)!.set('sys:index', 'zz'));
    expect(listener.mock.calls.at(-1)![1].facts).toEqual([
      { kind: 'placement', nodeId: child.id, parent: false, order: true },
    ]);
  });

  it('names collections, whole-component values and node metadata', () => {
    const doc = new Y.Doc();
    const nodes = doc.getMap<Y.Map<unknown>>('nodes');
    const graph = new SceneGraph(doc, nodes, {});
    const node = createTestNode('frame');
    graph.addNode(node);
    const listener = vi.fn();
    graph.subscribeAll(listener, { causal: true });
    const last = () => listener.mock.calls.at(-1)![1].facts;
    const strokeId = graph.insertCollectionItem(node.id, 'strokes', {
      paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
      weight: { kind: 'uniform', value: 1 },
      opacity: 1,
      position: 'inside',
      visible: true,
    } as never);
    expect(last()).toEqual([
      { kind: 'collection', nodeId: node.id, collection: 'strokes', replaced: false },
    ]);
    graph.updateCollectionItem(node.id, 'strokes', strokeId!, { opacity: 0.5 });
    expect(last()).toEqual([
      { kind: 'collection', nodeId: node.id, collection: 'strokes', replaced: false },
    ]);
    doc.transact(() => nodes.get(node.id)!.set('layoutChild', null));
    expect(last()).toEqual([
      { kind: 'field', nodeId: node.id, component: 'layoutChild', field: null, replaced: true },
    ]);
    graph.updateNode(node.id, { name: 'Renamed' });
    expect(last()).toEqual([{ kind: 'meta', nodeId: node.id, field: 'name' }]);
  });

  it('lets the owning document classify the transaction source', () => {
    const doc = new Y.Doc();
    const graph = new SceneGraph(doc, doc.getMap('nodes'), {});
    const node = createTestNode('rect');
    graph.addNode(node);
    const undo = {};
    const classified = { kind: 'local-undo' } as const;
    const seen: unknown[] = [];
    graph.setChangeSourceClassifier(({ local, origin }) =>
      local && origin === undo ? classified : { kind: 'local-derived' },
    );
    const listener = vi.fn();
    graph.subscribeAll(listener, { causal: true });
    doc.transact(
      () => graph.updateComponent(node.id, 'transform', { x: 1 }),
      undo,
    );
    seen.push(listener.mock.calls.at(-1)![1].source);
    graph.updateComponent(node.id, 'transform', { x: 2 });
    seen.push(listener.mock.calls.at(-1)![1].source);
    expect(seen[0]).toBe(classified);
    expect(seen[1]).toEqual({ kind: 'local-derived' });
    graph.setChangeSourceClassifier(null);
    graph.updateComponent(node.id, 'transform', { x: 3 });
    expect(listener.mock.calls.at(-1)![1].source).toEqual({
      kind: 'local-authored',
    });
  });
});
