import { describe, expect, it } from 'vitest';
import { reconcile } from '../../src/reconcile/reconcile';
import { EMPTY_BASELINE, type SyncNodeState } from '../../src/reconcile/state';

function rect(nodeKey: string, x: number, y: number, name = nodeKey): SyncNodeState {
  return { nodeKey, kind: 'rectangle', name, x, y };
}

describe('reconcile', () => {
  it('emits nothing when the client reports exactly what we last wrote', () => {
    const written = rect('a', 100, 40);
    const result = reconcile({
      baseline: { nodes: [written] },
      client: { observedAt: 20, nodes: [written] },
      document: { observedAt: 10, nodes: [written] },
    });

    expect(result.document).toEqual([]);
    expect(result.client).toEqual([]);
    expect(result.rejected).toEqual([]);
    expect(result.baseline.nodes).toEqual([written]);
  });

  it('treats a normalized read-back as the same position', () => {
    const result = reconcile({
      baseline: { nodes: [rect('a', 100, 40)] },
      client: { observedAt: 20, nodes: [rect('a', 99.99999, 40.000004)] },
      document: { observedAt: 10, nodes: [rect('a', 100, 40)] },
    });

    expect(result.document).toEqual([]);
    expect(result.client).toEqual([]);
  });

  it('carries a client move into the document', () => {
    const result = reconcile({
      baseline: { nodes: [rect('a', 0, 0)] },
      client: { observedAt: 20, nodes: [rect('a', 120, 55)] },
      document: { observedAt: 10, nodes: [rect('a', 0, 0)] },
    });

    expect(result.document).toEqual([{ kind: 'move', nodeKey: 'a', x: 120, y: 55 }]);
    expect(result.client).toEqual([]);
    expect(result.baseline.nodes).toEqual([rect('a', 120, 55)]);
  });

  it('carries a document move back to the client', () => {
    const result = reconcile({
      baseline: { nodes: [rect('a', 0, 0)] },
      client: { observedAt: 20, nodes: [rect('a', 0, 0)] },
      document: { observedAt: 30, nodes: [rect('a', 7, 8)] },
    });

    expect(result.document).toEqual([]);
    expect(result.client).toEqual([{ kind: 'move', nodeKey: 'a', x: 7, y: 8 }]);
  });

  it('gives a simultaneous edit exactly one winner — the later write', () => {
    const bothChanged = {
      baseline: { nodes: [rect('a', 0, 0)] },
      client: { observedAt: 200, nodes: [rect('a', 10, 10)] },
      document: { observedAt: 100, nodes: [rect('a', 20, 20)] },
    } as const;

    const clientLater = reconcile(bothChanged);
    expect(clientLater.document).toEqual([{ kind: 'move', nodeKey: 'a', x: 10, y: 10 }]);
    expect(clientLater.client).toEqual([]);

    const documentLater = reconcile({
      ...bothChanged,
      client: { observedAt: 100, nodes: [rect('a', 10, 10)] },
      document: { observedAt: 200, nodes: [rect('a', 20, 20)] },
    });
    expect(documentLater.document).toEqual([]);
    expect(documentLater.client).toEqual([{ kind: 'move', nodeKey: 'a', x: 20, y: 20 }]);
  });

  it('breaks an exact clock tie for the document, deterministically', () => {
    const result = reconcile({
      baseline: { nodes: [rect('a', 0, 0)] },
      client: { observedAt: 500, nodes: [rect('a', 10, 10)] },
      document: { observedAt: 500, nodes: [rect('a', 20, 20)] },
    });

    expect(result.document).toEqual([]);
    expect(result.client).toEqual([{ kind: 'move', nodeKey: 'a', x: 20, y: 20 }]);
  });

  it('cuts an unsupported element into the rejected set and never into the operations', () => {
    const result = reconcile({
      baseline: EMPTY_BASELINE,
      client: {
        observedAt: 20,
        nodes: [{ nodeKey: 'v', kind: 'vector', name: 'Squiggle', x: 5, y: 5 }, rect('a', 1, 1)],
      },
      document: { observedAt: 10, nodes: [rect('a', 0, 0)] },
    });

    expect(result.rejected).toEqual([
      { nodeKey: 'v', name: 'Squiggle', kind: 'vector', reason: 'UnsupportedNodeKind' },
    ]);
    expect(result.document.map((operation) => operation.nodeKey)).toEqual(['a']);
    expect(result.baseline.nodes.map((node) => node.nodeKey)).toEqual(['a']);
  });

  it('cuts a client node with no counterpart rather than inventing one', () => {
    const result = reconcile({
      baseline: EMPTY_BASELINE,
      client: { observedAt: 20, nodes: [rect('ghost', 5, 5, 'Ghost')] },
      document: { observedAt: 10, nodes: [] },
    });

    expect(result.rejected).toEqual([
      { nodeKey: 'ghost', name: 'Ghost', kind: 'rectangle', reason: 'UnmappedNode' },
    ]);
    expect(result.document).toEqual([]);
  });

  it('converges a week-old baseline in one pass instead of replaying history', () => {
    const weekOld = { nodes: [rect('a', 0, 0)] };
    const result = reconcile({
      baseline: weekOld,
      // The client moved this rectangle many times since; only where it ended matters.
      client: { observedAt: 900, nodes: [rect('a', 640, 480)] },
      document: { observedAt: 100, nodes: [rect('a', 0, 0)] },
    });

    expect(result.document).toEqual([{ kind: 'move', nodeKey: 'a', x: 640, y: 480 }]);
    expect(result.baseline.nodes).toEqual([rect('a', 640, 480)]);
  });

  it('accumulates a disconnected period on both sides without losing either', () => {
    const result = reconcile({
      baseline: { nodes: [rect('a', 0, 0), rect('b', 0, 0)] },
      // While disconnected the client moved `a` and the document moved `b`.
      client: { observedAt: 900, nodes: [rect('a', 300, 0), rect('b', 0, 0)] },
      document: { observedAt: 800, nodes: [rect('a', 0, 0), rect('b', 0, 400)] },
    });

    expect(result.document).toEqual([{ kind: 'move', nodeKey: 'a', x: 300, y: 0 }]);
    expect(result.client).toEqual([{ kind: 'move', nodeKey: 'b', x: 0, y: 400 }]);
    expect(result.baseline.nodes).toEqual([rect('a', 300, 0), rect('b', 0, 400)]);
  });

  it('adopts the document position for a node it has never seen before', () => {
    const result = reconcile({
      baseline: EMPTY_BASELINE,
      client: { observedAt: 20, nodes: [rect('a', 10, 10)] },
      document: { observedAt: 30, nodes: [rect('a', 10, 10)] },
    });

    expect(result.document).toEqual([]);
    expect(result.client).toEqual([]);
    expect(result.baseline.nodes).toEqual([rect('a', 10, 10)]);
  });

  it('honours a caller-supplied tolerance, per property TYPE', () => {
    const input = {
      baseline: { nodes: [rect('a', 0, 0)] },
      client: { observedAt: 20, nodes: [rect('a', 0.5, 0)] },
      document: { observedAt: 10, nodes: [rect('a', 0, 0)] },
    } as const;

    expect(reconcile(input).document).toHaveLength(1);
    expect(reconcile({ ...input, tolerances: { 'length-px': 1 } }).document).toHaveLength(0);
  });

  it('does not launder a rename into a move', () => {
    // A name is not measured, so the two sides differ on it exactly — and it is
    // still not a placement, so nothing moves. Comparing whole nodes with one
    // epsilon would emit a move here for a node that never moved.
    const result = reconcile({
      baseline: { nodes: [rect('a', 10, 10, 'Hero')] },
      client: { observedAt: 20, nodes: [rect('a', 10, 10, 'Hero renamed')] },
      document: { observedAt: 10, nodes: [rect('a', 10, 10, 'Hero')] },
    });

    expect(result.document).toEqual([]);
    expect(result.client).toEqual([]);
  });

  it('suppresses a whole page of normalized read-backs, not just one node', () => {
    // The loop this prevents is per node: one node classified wrongly is enough
    // to write, re-read, and go round again.
    const baseline = [rect('a', 100, 40), rect('b', 300, 300), rect('c', 0, 0)];
    const result = reconcile({
      baseline: { nodes: baseline },
      client: {
        observedAt: 20,
        nodes: [rect('a', 99.99999, 40.000004), rect('b', 300.0000001, 299.999999), rect('c', 0, -0.0000003)],
      },
      document: { observedAt: 10, nodes: baseline },
    });

    expect(result.document).toEqual([]);
    expect(result.client).toEqual([]);
    expect(result.baseline.nodes).toEqual(baseline);
  });
});
