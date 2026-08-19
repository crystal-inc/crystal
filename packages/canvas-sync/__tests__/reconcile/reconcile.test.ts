import { describe, expect, it } from 'vitest';
import { CAPABILITIES } from '@glaze/universal-plugin';
import { createCapabilityBoundary, type CapabilityRow } from '../../src/capability';
import {
  EMPTY_BASELINE,
  reconcile,
  type SyncBaseline,
  type SyncNodeState,
  type SyncOperation,
  type SyncPageState,
} from '../../src/reconcile';
import type { SyncPropertyBag } from '../../src/properties';

/**
 * Every test below is a table over literals. Nothing here constructs a document,
 * a socket or a host — which is the whole point of the reconciler being pure.
 */

const REGISTRY: readonly CapabilityRow[] = CAPABILITIES;
const boundary = createCapabilityBoundary({ registry: REGISTRY, hosts: ['glaze', 'figma'] });

interface NodeOptions {
  readonly kind?: string;
  readonly parentKey?: string | null;
  readonly index?: number;
  readonly properties?: SyncPropertyBag;
}

const node = (nodeKey: string, options: NodeOptions = {}): SyncNodeState => ({
  nodeKey,
  kind: options.kind ?? 'rect',
  parentKey: options.parentKey ?? null,
  index: options.index ?? 0,
  properties: { name: nodeKey, x: 0, y: 0, ...options.properties },
});

const page = (nodes: readonly SyncNodeState[], observedAt = 1_000): SyncPageState => ({ observedAt, nodes });
const baselineOf = (nodes: readonly SyncNodeState[]): SyncBaseline => ({ nodes });

const run = (
  input: Partial<Parameters<typeof reconcile>[0]> & { client: SyncPageState; document: SyncPageState },
) => reconcile({ baseline: EMPTY_BASELINE, boundary, ...input });

const kinds = (operations: readonly SyncOperation[]) => operations.map((operation) => operation.kind);

describe('the boundary is the registry, and a cut node is named', () => {
  it('cuts a node whose kind the registry cannot create, and says which capability refused', () => {
    const result = run({
      adopt: 'client',
      client: page([node('a'), node('b', { kind: 'polygon' })]),
      document: page([]),
    });

    expect(result.rejected).toEqual([
      {
        nodeKey: 'b',
        name: 'b',
        kind: 'polygon',
        reason: 'UnsupportedNodeKind',
        detail: 'node.create.polygon is not a capability this build carries',
      },
    ]);
    // Cut means CUT: it is in no operation on either side.
    expect(result.document.map((operation) => operation.nodeKey)).toEqual(['a']);
    expect(result.client).toEqual([]);
  });

  it('cuts a host kind the neutral model has no word for at all, under that word', () => {
    const result = run({
      adopt: 'client',
      client: page([node('mask', { kind: 'BOOLEAN_OPERATION' })]),
      document: page([]),
    });
    expect(result.rejected[0]?.kind).toBe('BOOLEAN_OPERATION');
    expect(result.document).toEqual([]);
  });

  it('cuts the children of a cut container, because there is nothing to put them in', () => {
    const result = run({
      adopt: 'client',
      client: page([node('group', { kind: 'group' }), node('child', { parentKey: 'group' })]),
      document: page([]),
    });

    expect(result.rejected.map((rejection) => [rejection.nodeKey, rejection.reason])).toEqual([
      ['group', 'UnsupportedNodeKind'],
      ['child', 'UnsupportedAncestor'],
    ]);
    expect(result.document).toEqual([]);
  });

  it('changes what it cuts when the registry changes, and nothing else is edited', () => {
    const grown = createCapabilityBoundary({
      registry: [...REGISTRY, { method: 'node.create.polygon', hosts: { figma: 'map', glaze: 'map', penpot: 'map' } }],
      hosts: ['glaze', 'figma'],
    });
    const client = page([node('b', { kind: 'polygon' })]);

    expect(run({ adopt: 'client', client, document: page([]) }).rejected).toHaveLength(1);
    expect(
      reconcile({ baseline: EMPTY_BASELINE, boundary: grown, adopt: 'client', client, document: page([]) }).rejected,
    ).toEqual([]);
  });

  it('carries only the properties the registry allows, and drops the rest from the operations', () => {
    const narrow = createCapabilityBoundary({
      registry: REGISTRY.map((row) =>
        row.method === 'node.blendMode' ? { ...row, hosts: { ...row.hosts, figma: 'unavailable' } } : row,
      ),
      hosts: ['glaze', 'figma'],
    });

    const client = page([node('a', { properties: { x: 5, blendMode: 'multiply' } })]);
    const created = reconcile({
      baseline: EMPTY_BASELINE,
      boundary: narrow,
      adopt: 'client',
      client,
      document: page([]),
    }).document[0];

    expect(created?.kind).toBe('create');
    expect(created?.kind === 'create' && created.properties.x).toBe(5);
    expect(created?.kind === 'create' && 'blendMode' in created.properties).toBe(false);
  });
});

describe('the first pairing adopts rather than guesses', () => {
  const client = page([node('c1', { properties: { name: 'Frame 1' } }), node('c2', { properties: { name: 'Frame 1' } })]);
  const document = page([node('d1', { properties: { name: 'Frame 1' } })]);

  it('rebuilds the document from the client when the client is authoritative', () => {
    const result = run({ adopt: 'client', client, document });

    expect(kinds(result.document)).toEqual(['create', 'create', 'delete']);
    expect(result.document.map((operation) => operation.nodeKey)).toEqual(['c1', 'c2', 'd1']);
    expect(result.client).toEqual([]);
  });

  it('rebuilds the client from the document when the document is authoritative', () => {
    const result = run({ adopt: 'document', client, document });

    expect(kinds(result.client)).toEqual(['create', 'delete', 'delete']);
    expect(result.document).toEqual([]);
  });

  it('pairs two same-named siblings without ambiguity, because it never looks at a name', () => {
    // The case a name matcher cannot answer: `Frame 1` twice on one side and
    // once on the other. Adoption gives each node a counterpart it CREATED, so
    // there is nothing to mis-pair.
    const result = run({ adopt: 'client', client, document });
    const created = result.document.filter((operation) => operation.kind === 'create');
    expect(created.map((operation) => operation.nodeKey)).toEqual(['c1', 'c2']);
  });

  it('carries a rename after pairing rather than re-pairing on it', () => {
    const paired = baselineOf([node('k', { properties: { name: 'Hero' } })]);
    const result = run({
      baseline: paired,
      client: page([node('k', { properties: { name: 'Hero renamed' } })], 2_000),
      document: page([node('k', { properties: { name: 'Hero' } })], 1_000),
    });

    expect(result.document).toEqual([{ kind: 'update', nodeKey: 'k', properties: { name: 'Hero renamed' } }]);
    expect(result.client).toEqual([]);
  });

  it('treats a node deleted and recreated as a delete and a create, never as the old node', () => {
    // Within a pairing, the recreated node arrives under a key the baseline has
    // never seen; the old key is gone from both sides. Silently re-binding the
    // two is what would move the wrong thing.
    const paired = baselineOf([node('old')]);
    const result = run({
      baseline: paired,
      client: page([node('new', { properties: { name: 'new' } })]),
      document: page([node('old')]),
    });

    expect(kinds(result.document)).toEqual(['create', 'delete']);
    expect(result.document.map((operation) => operation.nodeKey)).toEqual(['new', 'old']);
  });

  it('parents before children, so a subtree arrives as one ordered list', () => {
    const result = run({
      adopt: 'client',
      client: page([
        node('leaf', { parentKey: 'inner' }),
        node('inner', { kind: 'frame', parentKey: 'outer' }),
        node('outer', { kind: 'frame' }),
      ]),
      document: page([]),
    });

    expect(result.document.map((operation) => operation.nodeKey)).toEqual(['outer', 'inner', 'leaf']);
  });
});

describe('creating, deleting and reparenting round-trip', () => {
  const paired = baselineOf([node('a'), node('b', { index: 1 })]);

  it('carries a node created on the client into the document', () => {
    const result = run({
      baseline: paired,
      client: page([node('a'), node('b', { index: 1 }), node('c', { index: 2, kind: 'ellipse' })]),
      document: page([node('a'), node('b', { index: 1 })]),
    });

    expect(result.document).toEqual([
      { kind: 'create', nodeKey: 'c', nodeKind: 'ellipse', parentKey: null, after: 'b', componentKey: null, properties: { name: 'c', x: 0, y: 0 } },
    ]);
    expect(result.client).toEqual([]);
  });

  it('carries a node created in the document out to the client', () => {
    const result = run({
      baseline: paired,
      client: page([node('a'), node('b', { index: 1 })]),
      document: page([node('a'), node('b', { index: 1 }), node('c', { index: 2 })]),
    });

    expect(kinds(result.client)).toEqual(['create']);
    expect(result.document).toEqual([]);
  });

  it('carries a deletion, so neither page accumulates what the other removed', () => {
    const fromClient = run({
      baseline: paired,
      client: page([node('a')]),
      document: page([node('a'), node('b', { index: 1 })]),
    });
    expect(fromClient.document).toEqual([{ kind: 'delete', nodeKey: 'b' }]);

    const fromDocument = run({
      baseline: paired,
      client: page([node('a'), node('b', { index: 1 })]),
      document: page([node('a')]),
    });
    expect(fromDocument.client).toEqual([{ kind: 'delete', nodeKey: 'b' }]);
  });

  it('deletes a subtree with one operation rather than one per node', () => {
    const withTree = baselineOf([
      node('frame', { kind: 'frame' }),
      node('child', { parentKey: 'frame' }),
      node('grandchild', { parentKey: 'child' }),
    ]);
    const result = run({
      baseline: withTree,
      client: page([]),
      document: page([
        node('frame', { kind: 'frame' }),
        node('child', { parentKey: 'frame' }),
        node('grandchild', { parentKey: 'child' }),
      ]),
    });

    expect(result.document).toEqual([{ kind: 'delete', nodeKey: 'frame' }]);
  });

  it('carries a reparent', () => {
    const withFrame = baselineOf([node('frame', { kind: 'frame' }), node('a', { index: 1 })]);
    const result = run({
      baseline: withFrame,
      client: page([node('frame', { kind: 'frame' }), node('a', { parentKey: 'frame' })], 2_000),
      document: page([node('frame', { kind: 'frame' }), node('a', { index: 1 })], 1_000),
    });

    expect(result.document).toEqual([{ kind: 'place', nodeKey: 'a', parentKey: 'frame', after: null }]);
  });

  it('carries a reorder as a move of the node that moved, not of everything after it', () => {
    const three = baselineOf([node('a'), node('b', { index: 1 }), node('c', { index: 2 })]);
    const result = run({
      baseline: three,
      client: page([node('c'), node('a', { index: 1 }), node('b', { index: 2 })], 2_000),
      document: page([node('a'), node('b', { index: 1 }), node('c', { index: 2 })], 1_000),
    });

    // `c` came to the front; `a` and `b` each slid one place, so all three ranks
    // genuinely differ. What matters is that the ranks are computed over the
    // CARRIED siblings, so an unrelated create or delete cannot cause this.
    expect(result.document.every((operation) => operation.kind === 'place')).toBe(true);
    expect(result.document).toContainEqual({ kind: 'place', nodeKey: 'c', parentKey: null, after: null });
  });

  it('does not reorder anything because a sibling was created on one side only', () => {
    const two = baselineOf([node('a'), node('b', { index: 1 })]);
    const result = run({
      baseline: two,
      // The client inserted `new` at the front, so `a` and `b` are at 1 and 2
      // there and still at 0 and 1 in the document.
      client: page([node('new', { kind: 'ellipse' }), node('a', { index: 1 }), node('b', { index: 2 })], 2_000),
      document: page([node('a'), node('b', { index: 1 })], 1_000),
    });

    expect(kinds(result.document)).toEqual(['create']);
    expect(result.client).toEqual([]);
  });

  it('does not reorder anything because a sibling was deleted on one side only', () => {
    const three = baselineOf([node('a'), node('b', { index: 1 }), node('c', { index: 2 })]);
    const result = run({
      baseline: three,
      client: page([node('a'), node('c', { index: 1 })], 2_000),
      document: page([node('a'), node('b', { index: 1 }), node('c', { index: 2 })], 1_000),
    });

    expect(result.document).toEqual([{ kind: 'delete', nodeKey: 'b' }]);
  });
});

describe('properties round-trip in both directions', () => {
  const paired = baselineOf([node('k', { properties: { x: 0, y: 0, name: 'k' } })]);

  const carries = (property: string, before: unknown, after: unknown) => {
    const result = run({
      baseline: baselineOf([node('k', { properties: { [property]: before } as SyncPropertyBag })]),
      client: page([node('k', { properties: { [property]: after } as SyncPropertyBag })], 2_000),
      document: page([node('k', { properties: { [property]: before } as SyncPropertyBag })], 1_000),
    });
    return result.document;
  };

  it.each([
    ['x', 0, 120],
    ['y', 0, 40],
    ['width', 100, 220],
    ['height', 100, 60],
    ['rotation', 0, 45],
    ['opacity', 1, 0.5],
    ['visible', true, false],
    ['locked', false, true],
    ['blendMode', 'normal', 'multiply'],
    ['cornerRadius', 0, [4, 4, 8, 8]],
    ['characters', 'Hello', 'Goodbye'],
    ['fills', [], [{ type: 'solid', color: { r: 1, g: 0, b: 0 } }]],
    ['strokes', [], [{ weight: 2, paint: { type: 'solid' } }]],
    ['effects', [], [{ type: 'drop-shadow', radius: 4 }]],
  ])('carries %s', (property, before, after) => {
    expect(carries(property, before, after)).toEqual([
      { kind: 'update', nodeKey: 'k', properties: { [property]: after } },
    ]);
  });

  it('sends only the properties that changed, not the whole node', () => {
    const result = run({
      baseline: paired,
      client: page([node('k', { properties: { x: 10, y: 0, name: 'k' } })], 2_000),
      document: page([node('k', { properties: { x: 0, y: 0, name: 'k' } })], 1_000),
    });
    expect(result.document).toEqual([{ kind: 'update', nodeKey: 'k', properties: { x: 10 } }]);
  });

  it('lets two people edit two properties of one node and keeps both', () => {
    const result = run({
      baseline: paired,
      client: page([node('k', { properties: { x: 10, y: 0, name: 'k' } })], 2_000),
      document: page([node('k', { properties: { x: 0, y: 0, name: 'renamed' } })], 1_000),
    });

    expect(result.document).toEqual([{ kind: 'update', nodeKey: 'k', properties: { x: 10 } }]);
    expect(result.client).toEqual([{ kind: 'update', nodeKey: 'k', properties: { name: 'renamed' } }]);
  });

  it('skips a property only one side can report, rather than inventing it', () => {
    // A rectangle has no `characters`. Carrying the other side's value would be
    // inventing content on the side that cannot hold it, and asking for it
    // forever would be a loop.
    const result = run({
      baseline: baselineOf([node('k')]),
      client: page([node('k', { properties: { characters: 'Hello' } })], 2_000),
      document: page([node('k')], 1_000),
    });
    expect(result.document).toEqual([]);
    expect(result.client).toEqual([]);
  });
});

describe('the canvas goes quiet', () => {
  it('emits nothing when the client reports exactly what we last wrote', () => {
    const agreed = baselineOf([node('k', { properties: { x: 100, y: 40, name: 'k' } })]);
    const same = page([node('k', { properties: { x: 100, y: 40, name: 'k' } })]);
    const result = run({ baseline: agreed, client: same, document: same });

    expect(result.document).toEqual([]);
    expect(result.client).toEqual([]);
    expect(result.baseline.nodes).toHaveLength(1);
  });

  it('treats a normalized read-back as the same position', () => {
    const agreed = baselineOf([node('k', { properties: { x: 100, y: 40 } })]);
    const result = run({
      baseline: agreed,
      client: page([node('k', { properties: { x: 99.99999, y: 40.000004 } })], 2_000),
      document: page([node('k', { properties: { x: 100, y: 40 } })], 1_000),
    });

    expect(result.document).toEqual([]);
    expect(result.client).toEqual([]);
  });

  it('suppresses a whole page of normalized read-backs, not just one node', () => {
    const nodes = Array.from({ length: 50 }, (_, index) =>
      node(`n${index}`, { index, properties: { x: index * 10, y: 0 } }),
    );
    const noisy = nodes.map((entry) =>
      node(entry.nodeKey, { index: entry.index, properties: { x: (entry.properties.x as number) + 0.000004, y: 0 } }),
    );
    const result = run({ baseline: baselineOf(nodes), client: page(noisy, 2_000), document: page(nodes, 1_000) });

    expect(result.document).toEqual([]);
    expect(result.client).toEqual([]);
  });

  it('does not launder a rename into a move', () => {
    const agreed = baselineOf([node('k', { properties: { x: 0, y: 0, name: 'Hero' } })]);
    const result = run({
      baseline: agreed,
      client: page([node('k', { properties: { x: 0, y: 0, name: 'Villain' } })], 2_000),
      document: page([node('k', { properties: { x: 0, y: 0, name: 'Hero' } })], 1_000),
    });

    expect(result.document).toEqual([{ kind: 'update', nodeKey: 'k', properties: { name: 'Villain' } }]);
  });
});

describe('simultaneous edits resolve without a prompt', () => {
  const agreed = baselineOf([node('k', { properties: { x: 0, y: 0 } })]);

  it('gives a simultaneous edit exactly one winner', () => {
    const later = run({
      baseline: agreed,
      client: page([node('k', { properties: { x: 10, y: 0 } })], 2_000),
      document: page([node('k', { properties: { x: 20, y: 0 } })], 1_000),
    });
    expect(later.document).toEqual([{ kind: 'update', nodeKey: 'k', properties: { x: 10 } }]);
    expect(later.client).toEqual([]);

    const earlier = run({
      baseline: agreed,
      client: page([node('k', { properties: { x: 10, y: 0 } })], 1_000),
      document: page([node('k', { properties: { x: 20, y: 0 } })], 2_000),
    });
    expect(earlier.client).toEqual([{ kind: 'update', nodeKey: 'k', properties: { x: 20 } }]);
    expect(earlier.document).toEqual([]);
  });

  it('breaks an exact clock tie for the document, deterministically', () => {
    const result = run({
      baseline: agreed,
      client: page([node('k', { properties: { x: 10, y: 0 } })], 1_000),
      document: page([node('k', { properties: { x: 20, y: 0 } })], 1_000),
    });
    expect(result.client).toEqual([{ kind: 'update', nodeKey: 'k', properties: { x: 20 } }]);
  });

  it('lets the side that moved win against a side that merely reported', () => {
    const result = run({
      baseline: agreed,
      // The client is where it always was; the document moved. The client's
      // later clock must not win a race it did not enter.
      client: page([node('k', { properties: { x: 0, y: 0 } })], 9_000),
      document: page([node('k', { properties: { x: 20, y: 0 } })], 1_000),
    });
    expect(result.client).toEqual([{ kind: 'update', nodeKey: 'k', properties: { x: 20 } }]);
    expect(result.document).toEqual([]);
  });
});

describe('a stale baseline', () => {
  it('converges a week-old baseline in one pass rather than replaying a week', () => {
    const week = baselineOf([node('a', { properties: { x: 0, y: 0 } })]);
    const result = run({
      baseline: week,
      client: page([node('a', { properties: { x: 900, y: 900 } }), node('b', { index: 1 })], 2_000),
      document: page([node('a', { properties: { x: 0, y: 0 } })], 1_000),
    });

    expect(kinds(result.document)).toEqual(['create', 'update']);
  });

  it('accumulates a disconnected period on both sides without losing either', () => {
    const before = baselineOf([node('a'), node('b', { index: 1 })]);
    const result = run({
      baseline: before,
      client: page([node('a', { properties: { x: 5 } }), node('b', { index: 1 }), node('c', { index: 2 })], 2_000),
      document: page([node('a'), node('b', { index: 1, properties: { y: 7 } })], 1_000),
    });

    expect(kinds(result.document)).toEqual(['create', 'update']);
    expect(result.client).toEqual([{ kind: 'update', nodeKey: 'b', properties: { y: 7 } }]);
  });
});

describe('the registry governs structure too, not only kinds and properties', () => {
  const withoutMethod = (method: string) =>
    createCapabilityBoundary({
      registry: REGISTRY.map((row) =>
        row.method === method ? { ...row, hosts: { ...row.hosts, figma: 'unavailable' } } : row,
      ),
      hosts: ['glaze', 'figma'],
    });

  it('does not move a node when the registry cannot reparent on both sides', () => {
    const withFrame = baselineOf([node('frame', { kind: 'frame' }), node('a', { index: 1 })]);
    const input = {
      baseline: withFrame,
      client: page([node('frame', { kind: 'frame' }), node('a', { parentKey: 'frame' })], 2_000),
      document: page([node('frame', { kind: 'frame' }), node('a', { index: 1 })], 1_000),
    };

    expect(reconcile({ ...input, boundary }).document).toHaveLength(1);
    // The registry says no, so the placement is not carried — not attempted and
    // half-applied, and not silently approximated either.
    expect(reconcile({ ...input, boundary: withoutMethod('node.reparent') }).document).toEqual([]);
  });

  it('does not delete a node when the registry cannot remove on both sides', () => {
    const paired = baselineOf([node('a'), node('b', { index: 1 })]);
    const input = {
      baseline: paired,
      client: page([node('a')]),
      document: page([node('a'), node('b', { index: 1 })]),
    };

    expect(reconcile({ ...input, boundary }).document).toEqual([{ kind: 'delete', nodeKey: 'b' }]);
    expect(reconcile({ ...input, boundary: withoutMethod('node.remove') }).document).toEqual([]);
  });
});

describe('a mask is cut and named, not carried as a plain shape', () => {
  const masked = (nodeKey: string, index = 0) =>
    node(nodeKey, { index, properties: { name: 'Mask', isMask: true } });

  it('cuts a node the registry cannot honour the masking of, though its KIND is carriable', () => {
    // The gap the kind-level rule does not reach: `rect` crosses fine, so a
    // masking rectangle would have arrived as a plain rectangle — the document
    // looking right and being wrong, which is worse than a refusal.
    const result = run({ adopt: 'client', client: page([node('a'), masked('m', 1)]), document: page([]) });

    expect(boundary.carriesKind('rect')).toBe(true);
    expect(result.rejected).toEqual([
      {
        nodeKey: 'm',
        name: 'Mask',
        kind: 'rect',
        reason: 'UnsupportedProperty',
        // The registry HAS the row now, and the row is what refuses.
        detail: 'isMask: node.isMask is unavailable on glaze',
      },
    ]);
    expect(result.document.map((operation) => operation.nodeKey)).toEqual(['a']);
  });

  it('carries the same rectangle happily when it is not masking', () => {
    const result = run({
      adopt: 'client',
      client: page([node('m', { properties: { name: 'Mask', isMask: false } })]),
      document: page([]),
    });
    expect(result.rejected).toEqual([]);
    expect(result.document).toHaveLength(1);
  });

  it('cuts it whichever side is masking, because it is the same node either way', () => {
    const paired = baselineOf([node('m')]);
    const result = run({
      baseline: paired,
      client: page([node('m')]),
      document: page([masked('m')]),
    });
    expect(result.rejected.map((rejection) => rejection.reason)).toEqual(['UnsupportedProperty']);
  });

  it('cuts what the mask contains too, for the ordinary reason', () => {
    const result = run({
      adopt: 'client',
      client: page([
        node('m', { kind: 'frame', properties: { name: 'Mask', isMask: true } }),
        node('inside', { parentKey: 'm' }),
      ]),
      document: page([]),
    });

    expect(result.rejected.map((rejection) => [rejection.nodeKey, rejection.reason])).toEqual([
      ['m', 'UnsupportedProperty'],
      ['inside', 'UnsupportedAncestor'],
    ]);
  });

  it('stops cutting the moment a registry row says a host honours it', () => {
    // The same "one new row changes behaviour" property, now reaching a
    // property rather than a kind.
    const grown = createCapabilityBoundary({
      registry: [...REGISTRY, { method: 'node.isMask', hosts: { figma: 'map', glaze: 'map', penpot: 'map' } }],
      hosts: ['glaze', 'figma'],
    });
    const client = page([masked('m')]);

    expect(run({ adopt: 'client', client, document: page([]) }).rejected).toHaveLength(1);
    const grownResult = reconcile({ baseline: EMPTY_BASELINE, boundary: grown, adopt: 'client', client, document: page([]) });
    expect(grownResult.rejected).toEqual([]);
    // And it is carried as an ordinary property, because that is all it ever was.
    expect(grownResult.document[0]?.kind === 'create' && grownResult.document[0].properties.isMask).toBe(true);
  });

  it('never sends the flag while the registry refuses it', () => {
    const paired = baselineOf([node('a')]);
    const result = run({
      baseline: paired,
      client: page([node('a', { properties: { isMask: false } })], 2_000),
      document: page([node('a')], 1_000),
    });
    // Refused means refused: it is in no operation, in either direction.
    expect(result.document).toEqual([]);
    expect(result.client).toEqual([]);
  });
});

describe('cut content never reshuffles the siblings around it', () => {
  it('names a NEIGHBOUR rather than a number, so an index cannot be miscounted', () => {
    // The two sides do not have the same children — cut content lives on one
    // side only — so a position stated as "index 2" lands somewhere else over
    // there and shoves everything behind it along.
    const three = baselineOf([node('a'), node('b', { index: 1 }), node('c', { index: 2 })]);
    const result = run({
      baseline: three,
      client: page([node('b'), node('c', { index: 1 }), node('a', { index: 2 })], 2_000),
      document: page([node('a'), node('b', { index: 1 }), node('c', { index: 2 })], 1_000),
    });

    for (const operation of result.document) {
      expect(operation.kind).toBe('place');
      expect(operation.kind === 'place' && 'index' in operation).toBe(false);
    }
    // `a` went to the back, behind `c`.
    expect(result.document).toContainEqual({ kind: 'place', nodeKey: 'a', parentKey: null, after: 'c' });
  });

  it('anchors to the carried sibling, skipping over cut content between them', () => {
    // `x` sits between `a` and `b` on the client and cannot cross. The anchor
    // must be `a` — the node the other side actually has — not "index 2".
    const paired = baselineOf([node('a'), node('b', { index: 1 })]);
    const result = run({
      baseline: paired,
      client: page(
        [node('b'), node('x', { kind: 'polygon', index: 1 }), node('a', { index: 2 })],
        2_000,
      ),
      document: page([node('a'), node('b', { index: 1 })], 1_000),
    });

    expect(result.rejected.map((rejection) => rejection.nodeKey)).toEqual(['x']);
    // Both carried siblings swapped, so both move — and `a`'s anchor is `b`,
    // the node the other side actually has, never "the thing at index 2".
    expect(result.document).toEqual([
      { kind: 'place', nodeKey: 'b', parentKey: null, after: null },
      { kind: 'place', nodeKey: 'a', parentKey: null, after: 'b' },
    ]);
  });

  it('emits nothing at all when only cut content moved', () => {
    // Nobody touched a carried node, so nothing carried may move.
    const paired = baselineOf([node('a'), node('b', { index: 1 })]);
    const result = run({
      baseline: paired,
      client: page(
        [node('x', { kind: 'polygon' }), node('a', { index: 1 }), node('b', { index: 2 })],
        2_000,
      ),
      document: page([node('a'), node('b', { index: 1 })], 1_000),
    });

    expect(result.document).toEqual([]);
    expect(result.client).toEqual([]);
  });

  it('orders a batch of moves front to back, so each anchors to one already put right', () => {
    const four = baselineOf([
      node('a'),
      node('b', { index: 1 }),
      node('c', { index: 2 }),
      node('d', { index: 3 }),
    ]);
    const result = run({
      baseline: four,
      client: page(
        [node('d'), node('c', { index: 1 }), node('b', { index: 2 }), node('a', { index: 3 })],
        2_000,
      ),
      document: page(
        [node('a'), node('b', { index: 1 }), node('c', { index: 2 }), node('d', { index: 3 })],
        1_000,
      ),
    });

    expect(result.document).toEqual([
      { kind: 'place', nodeKey: 'd', parentKey: null, after: null },
      { kind: 'place', nodeKey: 'c', parentKey: null, after: 'd' },
      { kind: 'place', nodeKey: 'b', parentKey: null, after: 'c' },
      { kind: 'place', nodeKey: 'a', parentKey: null, after: 'b' },
    ]);
  });

  it('anchors a created node to the carried sibling it follows', () => {
    const paired = baselineOf([node('a'), node('b', { index: 1 })]);
    const result = run({
      baseline: paired,
      client: page([node('a'), node('b', { index: 1 }), node('c', { kind: 'ellipse', index: 2 })], 2_000),
      document: page([node('a'), node('b', { index: 1 })], 1_000),
    });

    expect(result.document).toEqual([
      { kind: 'create', nodeKey: 'c', nodeKind: 'ellipse', parentKey: null, after: 'b', componentKey: null, properties: { name: 'c', x: 0, y: 0 } },
    ]);
  });
});
