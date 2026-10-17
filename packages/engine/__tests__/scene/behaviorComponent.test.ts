import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { BEHAVIOR_PRESENT, SYS_NAME, behaviorOrderKey, behaviorRowKey } from '../../src/scene/keys';
import { MAX_BEHAVIOR_ENTRIES_PER_NODE, type BehaviorEntry } from '../../src/nodes/behavior';
import type { BaseNode } from '../../src/nodes/types';
import { createStandaloneSceneGraph, createTestNode } from '../../src/testing';

const ORIGIN = Symbol('behavior-component-test');

const hover = { id: 'h', kind: 'hover', title: 'Lift', enabled: true, css: '&:hover{translate:0 -2px}' } as const;
const tap = { id: 't', kind: 'press', title: 'Tap', enabled: true, js: '(el)=>{}' } as const;

function rawGraph() {
  const doc = new Y.Doc();
  const nodes = doc.getMap<Y.Map<unknown>>('nodes');
  return { doc, nodes, graph: new SceneGraph(doc, nodes, ORIGIN) };
}

function peersWith(entries: readonly BehaviorEntry[]) {
  const leftDoc = new Y.Doc();
  const left = new SceneGraph(leftDoc, leftDoc.getMap<Y.Map<unknown>>('nodes'), ORIGIN);
  const seed = createTestNode('rect', { behavior: { entries } });
  left.addNode(seed);
  const rightDoc = new Y.Doc();
  Y.applyUpdate(rightDoc, Y.encodeStateAsUpdate(leftDoc));
  const right = new SceneGraph(rightDoc, rightDoc.getMap<Y.Map<unknown>>('nodes'), ORIGIN);
  return { id: seed.id, leftDoc, left, rightDoc, right };
}

function sync(leftDoc: Y.Doc, rightDoc: Y.Doc): void {
  const leftUpdate = Y.encodeStateAsUpdate(leftDoc);
  const rightUpdate = Y.encodeStateAsUpdate(rightDoc);
  Y.applyUpdate(leftDoc, rightUpdate);
  Y.applyUpdate(rightDoc, leftUpdate);
}

function behaviorKeys(yNode: Y.Map<unknown>): string[] {
  return [...yNode.keys()].filter((key) => key.startsWith('behavior:')).sort();
}

describe('behavior component', () => {
  it('adds, reads, replaces and removes behavior through the scene graph', () => {
    const graph = createStandaloneSceneGraph();
    const n = createTestNode('rect', { behavior: { entries: [hover] } });
    graph.addNode(n);
    expect(graph.getNode(n.id)?.components.behavior).toEqual({ entries: [hover] });
    graph.updateComponent(n.id, 'behavior', { entries: [tap, hover] });
    expect(graph.getNode(n.id)?.components.behavior?.entries.map((e) => e.id)).toEqual(['t', 'h']);
    expect(graph.getNode(n.id)?.components.behavior?.entries).toEqual([tap, hover]);
    graph.removeComponent(n.id, 'behavior');
    expect(graph.getNode(n.id)?.components.behavior).toBeUndefined();
  });

  it('reports a behavior write as touching only the behavior component', () => {
    const graph = createStandaloneSceneGraph();
    const n = createTestNode('rect', { behavior: { entries: [hover] } });
    graph.addNode(n);
    graph.getRecentNodeChanges();
    graph.updateComponent(n.id, 'behavior', { entries: [{ ...hover, enabled: false }] });
    expect(graph.getRecentNodeChanges().get(n.id)?.touched).toEqual(new Set(['behavior']));
  });

  it('normalizes an empty entry list to an absent component at the write boundary', () => {
    const { doc, nodes, graph } = rawGraph();
    const n = createTestNode('rect', { behavior: { entries: [hover] } });
    graph.addNode(n);
    graph.updateComponent(n.id, 'behavior', { entries: [] });
    expect(graph.getNode(n.id)?.components).not.toHaveProperty('behavior');
    expect(behaviorKeys(nodes.get(n.id)!)).toEqual([]);

    const fresh = createTestNode('rect', { behavior: { entries: [] } });
    graph.addNode(fresh);
    expect(graph.getNode(fresh.id)?.components).not.toHaveProperty('behavior');
    const yNode = nodes.get(fresh.id)!;
    expect(behaviorKeys(yNode)).toEqual([]);

    // Raw keys: the present marker plus only malformed rows → no component.
    doc.transact(() => {
      yNode.set(BEHAVIOR_PRESENT, true);
      yNode.set(behaviorRowKey('bad'), { kind: 'explode' });
    });
    expect(graph.getNode(fresh.id)?.components).not.toHaveProperty('behavior');
  });

  it('merges two collaborators editing different entries of one node', () => {
    const p = peersWith([hover, tap]);
    p.left.updateComponent(p.id, 'behavior', { entries: [{ ...hover, enabled: false }, tap] });
    p.right.updateComponent(p.id, 'behavior', { entries: [hover, { ...tap, title: 'Tap 2' }] });
    sync(p.leftDoc, p.rightDoc);
    for (const graph of [p.left, p.right]) {
      expect(graph.getNode(p.id)?.components.behavior?.entries).toEqual([
        { ...hover, enabled: false },
        { ...tap, title: 'Tap 2' },
      ]);
    }
  });

  it('surfaces a remote peer row write as a behavior touch on the receiving graph', () => {
    const p = peersWith([hover]);
    p.right.getRecentNodeChanges();
    p.left.updateComponent(p.id, 'behavior', { entries: [hover, tap] });
    Y.applyUpdate(p.rightDoc, Y.encodeStateAsUpdate(p.leftDoc));
    const change = p.right.getRecentNodeChanges().get(p.id);
    expect(change).toBeDefined();
    // Either a classified behavior touch or a full update (no `touched`).
    if (change?.touched !== undefined) expect(change.touched.has('behavior')).toBe(true);
    expect(p.right.getNode(p.id)?.components.behavior?.entries).toEqual([hover, tap]);
  });

  it('re-reads behavior rows on a full-update rebuild', () => {
    const { doc, nodes, graph } = rawGraph();
    const n = createTestNode('rect', { behavior: { entries: [hover] } });
    graph.addNode(n);
    const yNode = nodes.get(n.id)!;
    graph.getRecentNodeChanges();
    // `sys:name` has no component prefix, so this batch is a full update; the
    // behavior row written alongside it must still reach the shadow.
    doc.transact(() => {
      yNode.set(SYS_NAME, 'renamed');
      yNode.set(behaviorRowKey('t'), { kind: 'press', title: 'Tap', enabled: true, js: '(el)=>{}' });
      yNode.set(behaviorOrderKey('t'), 'zz');
    });
    expect(graph.getRecentNodeChanges().get(n.id)?.touched).toBeUndefined();
    expect(graph.getNode(n.id)?.name).toBe('renamed');
    expect(graph.getNode(n.id)?.components.behavior?.entries).toEqual([hover, tap]);
  });

  it('refuses an over-cap or invalid entry list without writing anything', () => {
    const { nodes, graph } = rawGraph();
    const n = createTestNode('rect', { behavior: { entries: [hover] } });
    graph.addNode(n);
    const before = behaviorKeys(nodes.get(n.id)!).map((key) => [key, nodes.get(n.id)!.get(key)]);
    const tooMany = Array.from({ length: MAX_BEHAVIOR_ENTRIES_PER_NODE + 1 }, (_, i) => ({ ...hover, id: `e${i}` }));
    expect(() => graph.updateComponent(n.id, 'behavior', { entries: tooMany })).toThrow(/behavior/);
    expect(() => graph.updateComponent(n.id, 'behavior', { entries: [tap, { ...tap }] })).toThrow(/duplicate/);
    expect(() =>
      graph.updateComponent(n.id, 'behavior', { entries: [tap, { ...hover, kind: 'explode' } as never] }),
    ).toThrow(/invalid/);
    expect(behaviorKeys(nodes.get(n.id)!).map((key) => [key, nodes.get(n.id)!.get(key)])).toEqual(before);
    expect(graph.getNode(n.id)?.components.behavior).toEqual({ entries: [hover] });

    const capped = Array.from({ length: MAX_BEHAVIOR_ENTRIES_PER_NODE }, (_, i) => ({ ...hover, id: `e${i}` }));
    graph.updateComponent(n.id, 'behavior', { entries: capped });
    expect(graph.getNode(n.id)?.components.behavior?.entries).toHaveLength(MAX_BEHAVIOR_ENTRIES_PER_NODE);
  });

  it('refuses to add a node carrying an over-cap behavior list', () => {
    const { nodes, graph } = rawGraph();
    const tooMany = Array.from({ length: MAX_BEHAVIOR_ENTRIES_PER_NODE + 1 }, (_, i) => ({ ...hover, id: `e${i}` }));
    const n: BaseNode = createTestNode('rect', { behavior: { entries: tooMany } });
    expect(() => graph.addNode(n)).toThrow(/behavior/);
    expect(nodes.has(n.id)).toBe(false);
    expect(graph.getNode(n.id)).toBeUndefined();
  });
});
