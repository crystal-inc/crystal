import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { SceneGraph } from '../../src/scene/SceneGraph';
import {
  BEHAVIOR_PRESENT,
  SYS_NAME,
  behaviorOrderKey,
  behaviorRowKey,
} from '../../src/scene/keys';
import {
  MAX_BEHAVIOR_ENTRIES_PER_NODE,
  type BehaviorEntry,
} from '../../src/nodes/behavior';
import type { BaseNode } from '../../src/nodes/types';
import { createTestNode } from '../../src/testing';

const ORIGIN = Symbol('behavior-component-test');

const hover = {
  id: 'h',
  kind: 'hover',
  title: 'Lift',
  enabled: true,
  css: '&:hover{translate:0 -2px}',
} as const;
const tap = {
  id: 't',
  kind: 'press',
  title: 'Tap',
  enabled: true,
  js: '(el)=>{}',
} as const;

function rawGraph() {
  const doc = new Y.Doc();
  const nodes = doc.getMap<Y.Map<unknown>>('nodes');
  return { doc, nodes, graph: new SceneGraph(doc, nodes, ORIGIN) };
}

function peersWith(entries: readonly BehaviorEntry[]) {
  const leftDoc = new Y.Doc();
  const left = new SceneGraph(
    leftDoc,
    leftDoc.getMap<Y.Map<unknown>>('nodes'),
    ORIGIN,
  );
  const seed = createTestNode('rect', { behavior: { entries } });
  left.addNode(seed);
  const rightDoc = new Y.Doc();
  Y.applyUpdate(rightDoc, Y.encodeStateAsUpdate(leftDoc));
  const right = new SceneGraph(
    rightDoc,
    rightDoc.getMap<Y.Map<unknown>>('nodes'),
    ORIGIN,
  );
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
  it('updates, reports and removes behavior through the canonical scene graph', () => {
    const { doc, nodes, graph } = rawGraph();
    try {
      const n = createTestNode('rect', { behavior: { entries: [hover] } });
      graph.addNode(n);
      expect(graph.getNode(n.id)?.components.behavior).toEqual({
        entries: [hover],
      });

      graph.getRecentNodeChanges();
      const disabled = { ...hover, enabled: false };
      graph.updateComponent(n.id, 'behavior', { entries: [disabled] });
      expect(graph.getRecentNodeChanges().get(n.id)?.touched).toEqual(
        new Set(['behavior']),
      );
      expect(graph.getNode(n.id)?.components.behavior).toEqual({
        entries: [disabled],
      });

      graph.updateComponent(n.id, 'behavior', { entries: [tap, hover] });
      expect(graph.getNode(n.id)?.components.behavior?.entries).toEqual([
        tap,
        hover,
      ]);
      graph.removeComponent(n.id, 'behavior');
      expect(graph.getNode(n.id)?.components).not.toHaveProperty('behavior');
      expect(behaviorKeys(nodes.get(n.id)!)).toEqual([]);

      graph.updateComponent(n.id, 'behavior', { entries: [hover] });
      expect(graph.getNode(n.id)?.components.behavior?.entries).toEqual([
        hover,
      ]);
      graph.updateComponent(n.id, 'behavior', { entries: [] });
      expect(graph.getNode(n.id)?.components).not.toHaveProperty('behavior');
      expect(behaviorKeys(nodes.get(n.id)!)).toEqual([]);

      const fresh = createTestNode('rect', { behavior: { entries: [] } });
      graph.addNode(fresh);
      expect(graph.getNode(fresh.id)?.components).not.toHaveProperty(
        'behavior',
      );
      const raw = nodes.get(fresh.id)!;
      expect(behaviorKeys(raw)).toEqual([]);

      doc.transact(() => {
        raw.set(BEHAVIOR_PRESENT, true);
        raw.set(behaviorRowKey('bad'), { kind: 'explode' });
      });
      expect(graph.getNode(fresh.id)?.components).not.toHaveProperty(
        'behavior',
      );
    } finally {
      graph.destroy();
      doc.destroy();
    }
  });

  it('reports the remote append and then merges different collaborator edits', () => {
    const p = peersWith([hover]);
    try {
      p.right.getRecentNodeChanges();
      p.left.updateComponent(p.id, 'behavior', { entries: [hover, tap] });
      Y.applyUpdate(p.rightDoc, Y.encodeStateAsUpdate(p.leftDoc));
      const change = p.right.getRecentNodeChanges().get(p.id);
      expect(change).toBeDefined();
      // The receiver may classify this as a behavior touch or a full update.
      if (change?.touched !== undefined)
        expect(change.touched.has('behavior')).toBe(true);
      expect(p.right.getNode(p.id)?.components.behavior?.entries).toEqual([
        hover,
        tap,
      ]);

      const hoverEdited = { ...hover, enabled: false };
      const tapEdited = { ...tap, title: 'Tap 2' };
      p.left.updateComponent(p.id, 'behavior', { entries: [hoverEdited, tap] });
      p.right.updateComponent(p.id, 'behavior', {
        entries: [hover, tapEdited],
      });
      sync(p.leftDoc, p.rightDoc);
      for (const graph of [p.left, p.right]) {
        expect(graph.getNode(p.id)?.components.behavior?.entries).toEqual([
          hoverEdited,
          tapEdited,
        ]);
      }
    } finally {
      p.left.destroy();
      p.right.destroy();
      p.leftDoc.destroy();
      p.rightDoc.destroy();
    }
  });

  it('re-reads behavior rows on a full-update rebuild', () => {
    const { doc, nodes, graph } = rawGraph();
    try {
      const n = createTestNode('rect', { behavior: { entries: [hover] } });
      graph.addNode(n);
      const yNode = nodes.get(n.id)!;
      graph.getRecentNodeChanges();
      // sys:name has no component prefix. A behavior row delivered in that
      // full-update batch must still reach the renderer's canonical shadow.
      doc.transact(() => {
        yNode.set(SYS_NAME, 'renamed');
        yNode.set(behaviorRowKey('t'), {
          kind: 'press',
          title: 'Tap',
          enabled: true,
          js: '(el)=>{}',
        });
        yNode.set(behaviorOrderKey('t'), 'zz');
      });
      const change = graph.getRecentNodeChanges().get(n.id);
      expect(change).toBeDefined();
      expect(change?.touched).toBeUndefined();
      expect(graph.getNode(n.id)?.name).toBe('renamed');
      expect(graph.getNode(n.id)?.components.behavior?.entries).toEqual([
        hover,
        tap,
      ]);
    } finally {
      graph.destroy();
      doc.destroy();
    }
  });

  it('rejects invalid additions and updates without a canonical or stored write', () => {
    const { doc, nodes, graph } = rawGraph();
    try {
      const n = createTestNode('rect', { behavior: { entries: [hover] } });
      graph.addNode(n);
      const initial = Y.encodeStateAsUpdate(doc);
      const makeEntries = (count: number) =>
        Array.from({ length: count }, (_, index) => ({
          ...hover,
          id: `e${index}`,
        }));
      const tooMany = makeEntries(MAX_BEHAVIOR_ENTRIES_PER_NODE + 1);
      const rejected = [
        [tooMany, /behavior/],
        [[tap, { ...tap }], /duplicate/],
        [[tap, { ...hover, kind: 'explode' } as never], /invalid/],
      ] as const;
      for (const [entries, diagnostic] of rejected) {
        expect
          .soft(() => graph.updateComponent(n.id, 'behavior', { entries }))
          .toThrow(diagnostic);
        expect.soft(Y.encodeStateAsUpdate(doc)).toEqual(initial);
        expect
          .soft(graph.getNode(n.id)?.components.behavior)
          .toEqual({ entries: [hover] });
      }

      const invalid: BaseNode = createTestNode('rect', {
        behavior: { entries: tooMany },
      });
      expect(() => graph.addNode(invalid)).toThrow(/behavior/);
      expect(nodes.has(invalid.id)).toBe(false);
      expect(graph.getNode(invalid.id)).toBeUndefined();
      expect(Y.encodeStateAsUpdate(doc)).toEqual(initial);

      const capped = makeEntries(MAX_BEHAVIOR_ENTRIES_PER_NODE);
      graph.updateComponent(n.id, 'behavior', { entries: capped });
      expect(graph.getNode(n.id)?.components.behavior?.entries).toEqual(capped);
    } finally {
      graph.destroy();
      doc.destroy();
    }
  });
});
