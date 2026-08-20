import { describe, expect, it } from 'vitest';
import { CAPABILITIES } from '@crystal/universal-plugin';
import { createCapabilityBoundary, type CapabilityRow } from '../../src/capability';
import {
  EMPTY_BASELINE,
  reconcile,
  seatAfter,
  splitPageOperations,
  type SyncBaseline,
  type SyncFileState,
  type SyncNodeState,
  type SyncOperation,
  type SyncPageOperation,
  type SyncPageState,
} from '../../src/reconcile';
import type { SyncPropertyBag } from '../../src/properties';

/**
 * Every test below is a table over literals. Nothing here constructs a document,
 * a socket or a host — which is the whole point of the reconciler being pure.
 */

const REGISTRY: readonly CapabilityRow[] = CAPABILITIES;
const boundary = createCapabilityBoundary({ registry: REGISTRY, hosts: ['crystal', 'figma'] });

/**
 * The page every one-page case sits on, present on BOTH sides.
 *
 * A pairing binds two files, so a state has to say which pages it holds even
 * when it holds one. Naming it here keeps every case below about the thing it is
 * actually testing, and it is the reduction that has to hold: a file with one
 * page must behave exactly as the one-page pairing did.
 */
const PAGE = 'page-1';
const pageRef = (pageKey: string, name = pageKey, index = 0): SyncPageState => ({ pageKey, name, index });
const ONE_PAGE: readonly SyncPageState[] = [pageRef(PAGE)];

interface NodeOptions {
  readonly kind?: string;
  readonly pageKey?: string;
  readonly parentKey?: string | null;
  readonly index?: number;
  readonly properties?: SyncPropertyBag;
  readonly componentKey?: string | null;
}

const node = (nodeKey: string, options: NodeOptions = {}): SyncNodeState => ({
  nodeKey,
  pageKey: options.pageKey ?? PAGE,
  kind: options.kind ?? 'rect',
  parentKey: options.parentKey ?? null,
  index: options.index ?? 0,
  properties: { name: nodeKey, x: 0, y: 0, ...options.properties },
  ...(options.componentKey === undefined ? {} : { componentKey: options.componentKey }),
});

/** A variant component, with the coordinates a designer chose on its set's axes. */
const variant = (nodeKey: string, setKey: string, coordinates: Record<string, string>, index = 0): SyncNodeState =>
  node(nodeKey, { kind: 'component', parentKey: setKey, index, properties: { variantProperties: coordinates } });

/** An instance of `componentKey`. A LEAF: an instance has no carried children. */
const instance = (nodeKey: string, componentKey: string, options: NodeOptions = {}): SyncNodeState =>
  node(nodeKey, { ...options, kind: 'instance', componentKey });

/**
 * A component set holding one component, which is the smallest thing a design
 * system can be — and the smallest thing that CROSSES, because a component only
 * exists inside a set.
 */
const componentIn = (setKey: string, nodeKey: string, options: NodeOptions = {}): readonly SyncNodeState[] => [
  node(setKey, { kind: 'componentSet' }),
  node(nodeKey, { ...options, kind: 'component', parentKey: setKey }),
];

/** A file holding exactly the one shared page, and these nodes on it. */
const page = (nodes: readonly SyncNodeState[], observedAt = 1_000): SyncFileState => ({
  observedAt,
  pages: ONE_PAGE,
  nodes,
});

/** A file holding named pages, for the cases that are ABOUT pages. */
const file = (
  pages: readonly SyncPageState[],
  nodes: readonly SyncNodeState[] = [],
  observedAt = 1_000,
): SyncFileState => ({ observedAt, pages, nodes });

const baselineOf = (nodes: readonly SyncNodeState[], pages: readonly SyncPageState[] = ONE_PAGE): SyncBaseline => ({
  pages,
  nodes,
});

const run = (
  input: Partial<Parameters<typeof reconcile>[0]> & { client: SyncFileState; document: SyncFileState },
) => reconcile({ baseline: EMPTY_BASELINE, boundary, ...input });

const kinds = (operations: readonly SyncOperation[]) => operations.map((operation) => operation.kind);
const pageKinds = (operations: readonly SyncPageOperation[]) => operations.map((operation) => operation.kind);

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
        // The KIND is named, and the reason is the closed enum beside it. The
        // sentence deliberately does not name the registry capability that
        // refused: that identifier is on the verdict, where a developer reads
        // it, rather than on the panel a designer reads.
        detail: 'this pairing has no way to carry it',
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
    // A PROPERTY is the registry's decision alone: withdraw the row and the
    // value stops crossing, with no edit in this package. (A KIND takes a second
    // half — something has to be able to build one — which is what
    // `SYNC_BUILDABLE_KINDS` says and `capability/boundary.test.ts` pins.)
    const withoutBlend = createCapabilityBoundary({
      registry: REGISTRY.map((row) =>
        row.method === 'node.blendMode' ? { ...row, hosts: { ...row.hosts, figma: 'unavailable' } } : row,
      ),
      hosts: ['crystal', 'figma'],
    });
    const client = page([node('b', { properties: { blendMode: 'multiply' } })]);

    expect(run({ adopt: 'client', client, document: page([]) }).document[0]).toMatchObject({
      properties: { blendMode: 'multiply' },
    });
    expect(
      reconcile({ baseline: EMPTY_BASELINE, boundary: withoutBlend, adopt: 'client', client, document: page([]) })
        .document[0],
    ).not.toHaveProperty('properties.blendMode');
  });

  it('carries only the properties the registry allows, and drops the rest from the operations', () => {
    const narrow = createCapabilityBoundary({
      registry: REGISTRY.map((row) =>
        row.method === 'node.blendMode' ? { ...row, hosts: { ...row.hosts, figma: 'unavailable' } } : row,
      ),
      hosts: ['crystal', 'figma'],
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
      { kind: 'create', nodeKey: 'c', nodeKind: 'ellipse', pageKey: PAGE, parentKey: null, after: 'b', componentKey: null, properties: { name: 'c', x: 0, y: 0 } },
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

    expect(result.document).toEqual([{ kind: 'place', nodeKey: 'a', pageKey: PAGE, parentKey: 'frame', after: null }]);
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
    expect(result.document).toContainEqual({ kind: 'place', nodeKey: 'c', pageKey: PAGE, parentKey: null, after: null });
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
      hosts: ['crystal', 'figma'],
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
        // The registry HAS the row now, and the row is what refuses. Which row
        // that is stays on the verdict; what a designer reads is the property
        // they can see on their own element, and then the plain fact.
        detail: 'isMask: one of the two tools has no way to carry it',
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
      registry: [...REGISTRY, { method: 'node.isMask', hosts: { figma: 'map', crystal: 'map', penpot: 'map' } }],
      hosts: ['crystal', 'figma'],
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
    expect(result.document).toContainEqual({ kind: 'place', nodeKey: 'a', pageKey: PAGE, parentKey: null, after: 'c' });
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
      { kind: 'place', nodeKey: 'b', pageKey: PAGE, parentKey: null, after: null },
      { kind: 'place', nodeKey: 'a', pageKey: PAGE, parentKey: null, after: 'b' },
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
      { kind: 'place', nodeKey: 'd', pageKey: PAGE, parentKey: null, after: null },
      { kind: 'place', nodeKey: 'c', pageKey: PAGE, parentKey: null, after: 'd' },
      { kind: 'place', nodeKey: 'b', pageKey: PAGE, parentKey: null, after: 'c' },
      { kind: 'place', nodeKey: 'a', pageKey: PAGE, parentKey: null, after: 'b' },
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
      { kind: 'create', nodeKey: 'c', nodeKind: 'ellipse', pageKey: PAGE, parentKey: null, after: 'b', componentKey: null, properties: { name: 'c', x: 0, y: 0 } },
    ]);
  });
});

describe('a design system crosses: sets, components and instances', () => {
  it('carries a component created on either side to the other', () => {
    const system = componentIn('set', 'button');

    const fromClient = run({ adopt: 'client', client: page(system), document: page([]) });
    expect(fromClient.document).toEqual([
      expect.objectContaining({ kind: 'create', nodeKey: 'set', nodeKind: 'componentSet' }),
      expect.objectContaining({ kind: 'create', nodeKey: 'button', nodeKind: 'component' }),
    ]);
    expect(fromClient.rejected).toEqual([]);

    const fromDocument = run({ adopt: 'document', client: page([]), document: page(system) });
    expect(fromDocument.client).toEqual([
      expect.objectContaining({ kind: 'create', nodeKey: 'set', nodeKind: 'componentSet' }),
      expect.objectContaining({ kind: 'create', nodeKey: 'button', nodeKind: 'component' }),
    ]);
  });

  it('carries an instance bound to the corresponding component, both ways', () => {
    const nodes = [...componentIn('set', 'button'), instance('use', 'button', { index: 1 })];

    for (const [adopt, side] of [
      ['client', 'document'],
      ['document', 'client'],
    ] as const) {
      const result = run({
        adopt,
        client: page(adopt === 'client' ? nodes : []),
        document: page(adopt === 'document' ? nodes : []),
      });
      const created = result[side].filter((operation) => operation.kind === 'create');
      expect(created.map((operation) => operation.nodeKey)).toEqual(['set', 'button', 'use']);
      // The binding travels in the pairing's own key space, so the far side can
      // resolve it against the component IT is about to build in the same batch.
      expect(created[2]).toMatchObject({ nodeKind: 'instance', componentKey: 'button' });
      // …and the component has no `componentKey`, which is a different fact
      // from being an instance of nothing.
      expect(created[1]).toMatchObject({ componentKey: null });
    }
  });

  it('creates the component before any instance of it, however the page is arranged', () => {
    // Depth alone would order these the wrong way round: the instance sits at
    // the top of the page and the component is three frames deep.
    const nodes = [
      instance('use', 'button'),
      node('outer', { kind: 'frame', index: 1 }),
      node('middle', { kind: 'frame', parentKey: 'outer' }),
      node('inner', { kind: 'frame', parentKey: 'middle' }),
      node('set', { kind: 'componentSet', parentKey: 'inner' }),
      node('button', { kind: 'component', parentKey: 'set' }),
    ];

    const result = run({ adopt: 'client', client: page(nodes), document: page([]) });
    const order = result.document.map((operation) => operation.nodeKey);

    expect(order.indexOf('button')).toBeLessThan(order.indexOf('use'));
  });

  it('round-trips a component set with its variants, values preserved', () => {
    const nodes = [
      node('set', { kind: 'componentSet', properties: { name: 'Button' } }),
      variant('large', 'set', { Size: 'Large', State: 'Rest' }),
      variant('small', 'set', { Size: 'Small', State: 'Rest' }, 1),
    ];

    const result = run({ adopt: 'client', client: page(nodes), document: page([]) });

    expect(result.rejected).toEqual([]);
    expect(result.document.map((operation) => [operation.nodeKey, operation.kind])).toEqual([
      ['set', 'create'],
      ['large', 'create'],
      ['small', 'create'],
    ]);
    const [, large, small] = result.document;
    expect(large).toMatchObject({ properties: { variantProperties: { Size: 'Large', State: 'Rest' } } });
    expect(small).toMatchObject({ properties: { variantProperties: { Size: 'Small', State: 'Rest' } } });
  });

  it('carries a change to a variant value, and calls it a change to that variant', () => {
    const before = variant('large', 'set', { Size: 'Large' });
    const after = variant('large', 'set', { Size: 'Huge' });
    const set = node('set', { kind: 'componentSet' });

    const result = run({
      baseline: baselineOf([set, before]),
      client: page([set, after], 2_000),
      document: page([set, before], 1_000),
    });

    expect(result.document).toEqual([
      { kind: 'update', nodeKey: 'large', properties: { variantProperties: { Size: 'Huge' } } },
    ]);
  });
});

describe('what an instance carries, and what it does not', () => {
  it('round-trips the typed component properties the registry supports', () => {
    const system = componentIn('set', 'button');
    const before = instance('use', 'button', { properties: { componentProperties: { Label: 'Save' } } });
    const after = instance('use', 'button', { properties: { componentProperties: { Label: 'Publish' } } });

    const result = run({
      baseline: baselineOf([...system, before]),
      client: page([...system, after], 2_000),
      document: page([...system, before], 1_000),
    });

    expect(result.document).toEqual([
      { kind: 'update', nodeKey: 'use', properties: { componentProperties: { Label: 'Publish' } } },
    ]);
  });

  it('never puts a per-layer override in an operation, because no host can read the other one', () => {
    const used = instance('use', 'button', {
      properties: { componentProperties: { Label: 'Save' }, instanceOverrides: [{ layer: 'label', text: 'Save' }] },
    });

    const result = run({ adopt: 'client', client: page([...componentIn('set', 'button'), used]), document: page([]) });
    const created = result.document.find((operation) => operation.nodeKey === 'use');

    // The instance crosses — it is still an instance of that component, placed
    // there — and the override does not.
    expect(created).toMatchObject({ kind: 'create', nodeKind: 'instance' });
    expect(created && 'properties' in created ? created.properties : {}).toEqual({
      name: 'use',
      x: 0,
      y: 0,
      componentProperties: { Label: 'Save' },
    });
    // Cut, not silently absent: the pairing names it once, from the registry.
    expect(boundary.carriesProperty('instanceOverrides')).toBe(false);
  });

  it('starts carrying overrides the moment a registry row says a host can', () => {
    const permissive = createCapabilityBoundary({
      registry: [
        ...REGISTRY.filter((row) => row.method !== 'node.instanceOverrides'),
        { method: 'node.instanceOverrides', hosts: { figma: 'map', crystal: 'map', penpot: 'map' } },
      ],
      hosts: ['crystal', 'figma'],
    });
    const overrides = [{ layer: 'label', text: 'Save' }];
    const result = reconcile({
      baseline: EMPTY_BASELINE,
      boundary: permissive,
      adopt: 'client',
      client: page([
        ...componentIn('set', 'button'),
        instance('use', 'button', { properties: { instanceOverrides: overrides } }),
      ]),
      document: page([]),
    });

    const created = result.document.find((operation) => operation.nodeKey === 'use');
    expect(created && 'properties' in created ? created.properties.instanceOverrides : undefined).toEqual(overrides);
  });
});

describe('an instance with nothing to be an instance of', () => {
  it('cuts an instance whose component was cut, and names the component that refused', () => {
    const result = run({
      adopt: 'client',
      client: page([node('group', { kind: 'group' }), instance('use', 'group')]),
      document: page([]),
    });

    const rejected = result.rejected.find((entry) => entry.nodeKey === 'use');
    expect(rejected?.reason).toBe('UnboundInstance');
    expect(rejected?.detail).toContain('the component it is of does not cross');
    expect(result.document.map((operation) => operation.nodeKey)).not.toContain('use');
  });

  it('cuts an instance whose component is not on this page at all', () => {
    const result = run({
      adopt: 'client',
      client: page([instance('use', 'elsewhere')]),
      document: page([]),
    });

    expect(result.rejected).toEqual([
      expect.objectContaining({ nodeKey: 'use', reason: 'UnboundInstance', detail: expect.stringContaining('not on this page') }),
    ]);
    expect(result.document).toEqual([]);
  });

  it('cuts an instance of no component at all, rather than building an empty frame', () => {
    const result = run({
      adopt: 'client',
      client: page([instance('use', null as unknown as string)]),
      document: page([]),
    });

    expect(result.rejected[0]).toMatchObject({ reason: 'UnboundInstance', detail: 'it is an instance of no component' });
  });

  it('cuts an instance the two sides no longer agree about, and says no host can rebind one', () => {
    const nodes = [node('one', { kind: 'component' }), node('two', { kind: 'component', index: 1 })];

    const result = run({
      client: page([...nodes, instance('use', 'one', { index: 2 })]),
      document: page([...nodes, instance('use', 'two', { index: 2 })]),
    });

    const rejected = result.rejected.find((entry) => entry.nodeKey === 'use');
    expect(rejected?.reason).toBe('UnboundInstance');
    expect(rejected?.detail).toContain('disagree about which component');
    // What a designer needs is that nothing here can rebind it, which the second
    // half of the sentence says. WHICH registry capability withholds it stays on
    // the verdict — this text reaches a panel, and `node.instanceSwap` means
    // nothing to anybody reading one.
    expect(rejected?.detail).toContain('no way to carry it');
    expect(rejected?.detail).not.toContain('node.instanceSwap');
    // Cut means cut: neither side is asked to do anything about it.
    expect(result.document.map((operation) => operation.nodeKey)).not.toContain('use');
    expect(result.client.map((operation) => operation.nodeKey)).not.toContain('use');
  });

  it('carries the deletion of a component, and takes the instances out of the sync with it', () => {
    const system = componentIn('set', 'button');
    const used = instance('use', 'button', { index: 1 });

    // Both sides agreed every node existed; the client has since deleted the
    // component, and its own tool has done whatever it does with the instance.
    const result = run({
      baseline: baselineOf([...system, used]),
      client: page([system[0]!, used], 2_000),
      document: page([...system, used], 1_000),
    });

    expect(result.document).toEqual([{ kind: 'delete', nodeKey: 'button' }]);
    // The instance is no longer something either side can be asked about: its
    // component is gone. Named, so nobody has to notice it went quiet.
    const orphan = result.rejected.find((entry) => entry.nodeKey === 'use');
    expect(orphan?.reason).toBe('UnboundInstance');
    expect(orphan?.detail).toBe('the component it is of is being removed');
  });
});

describe('a component edit fans out, and the fan-out is not news', () => {
  /** One component, and `count` instances of it. An instance is a LEAF. */
  const designSystem = (count: number, label: string): readonly SyncNodeState[] => [
    node('set', { kind: 'componentSet' }),
    node('button', {
      kind: 'component',
      parentKey: 'set',
      properties: { name: 'Button', x: 0, y: 0, characters: label },
    }),
    ...Array.from({ length: count }, (_, at) =>
      instance(`use-${at}`, 'button', { index: at + 1, properties: { x: at * 10, y: 0 } }),
    ),
  ];

  it('answers an edit to a component used 300 times with exactly one operation', () => {
    const before = designSystem(300, 'Save');
    const after = designSystem(300, 'Publish');

    const result = run({
      baseline: baselineOf(before),
      client: page(after, 2_000),
      document: page(before, 1_000),
    });

    // ONE node changed, so one operation — not one per place the component is
    // used. The instances are not in the operation list at all, in EITHER
    // direction: a storm heading for the client would be just as fatal.
    expect(result.document).toEqual([
      { kind: 'update', nodeKey: 'button', properties: { characters: 'Publish' } },
    ]);
    expect(result.client).toEqual([]);
  });

  it('goes quiet on the next pass, once the far side reports what the fan-out did', () => {
    const before = designSystem(300, 'Save');
    const after = designSystem(300, 'Publish');

    const first = run({
      baseline: baselineOf(before),
      client: page(after, 2_000),
      document: page(before, 1_000),
    });
    expect(first.document).toHaveLength(1);

    // The document applied it, and BOTH sides now report the same page — which
    // is what a fan-out looks like from outside: 300 instances re-rendered, and
    // not one of them a fact either side has to be told about.
    const second = reconcile({
      baseline: first.baseline,
      boundary,
      client: page(after, 3_000),
      document: page(after, 4_000),
    });

    expect(second.document).toEqual([]);
    expect(second.client).toEqual([]);
    expect(second.rejected).toEqual([]);
  });

  it('does not become news when the instances re-report their own resolved geometry', () => {
    // The failure this guards. A side that resolved each instance against the
    // component would report 300 changed nodes for one edit; if any of that
    // reached the reconciler it would come back as 300 operations, be written,
    // be reported again, and never stop.
    const before = designSystem(300, 'Save');
    const resolved = designSystem(300, 'Publish').map((entry) =>
      entry.kind === 'instance'
        ? { ...entry, properties: { ...entry.properties, characters: 'Publish' } }
        : entry,
    );

    const first = run({
      baseline: baselineOf(before),
      client: page(resolved, 2_000),
      document: page(before, 1_000),
    });

    // The document has no `characters` on an instance to compare against — a
    // property only one side reports is one the node does not have — so the
    // resolved values move nothing.
    expect(first.document).toEqual([
      { kind: 'update', nodeKey: 'button', properties: { characters: 'Publish' } },
    ]);
    // …and nothing goes back the other way either. Asserting only one direction
    // would let a storm heading for the client pass unnoticed.
    expect(first.client).toEqual([]);
  });
});

describe('a component only exists inside a set', () => {
  it('cuts a lone component, and the instances that were of it', () => {
    // A design tool may have a component standing on its own. The neutral model
    // has nowhere to put one — crystal has no component outside a set, which is
    // what its registry row says — so carrying it would ask the far side to
    // build something it must refuse, taking the whole page write with it.
    const result = run({
      adopt: 'client',
      client: page([node('lone', { kind: 'component' }), instance('use', 'lone', { index: 1 })]),
      document: page([]),
    });

    expect(result.rejected.map((entry) => [entry.nodeKey, entry.reason])).toEqual([
      ['lone', 'UnsupportedNodeKind'],
      ['use', 'UnboundInstance'],
    ]);
    expect(result.rejected[0]?.detail).toContain('only inside a component set');
    expect(result.document).toEqual([]);
  });

  it('carries the same component the moment it is inside a set', () => {
    const result = run({
      adopt: 'client',
      client: page([
        node('set', { kind: 'componentSet' }),
        node('lone', { kind: 'component', parentKey: 'set' }),
        instance('use', 'lone', { index: 1 }),
      ]),
      document: page([]),
    });

    expect(result.rejected).toEqual([]);
    expect(result.document.map((operation) => operation.nodeKey)).toEqual(['set', 'lone', 'use']);
  });

  it('cuts the children of a lone component too, having nothing to put them in', () => {
    const result = run({
      adopt: 'client',
      client: page([node('lone', { kind: 'component' }), node('inside', { parentKey: 'lone' })]),
      document: page([]),
    });

    expect(result.rejected.map((entry) => entry.reason)).toEqual(['UnsupportedNodeKind', 'UnsupportedAncestor']);
  });
});

describe('a node a side could not READ is cut and named, not lost', () => {
  const gradient = (nodeKey: string, kind = 'rect') => ({
    nodeKey,
    name: nodeKey,
    kind,
    reason: 'UnreadableProperty' as const,
    detail: 'neutral paint has no angular-gradient representation',
  });

  it('names the element and the reason its reader gave, verbatim', () => {
    // Re-deriving a reason here would put "this kind cannot be created" on a
    // rectangle whose gradient simply had no neutral reading — a sentence that
    // sends a designer looking for a product limitation instead of at the fill.
    const result = run({
      client: page([node('a'), node('b', { index: 1 })]),
      document: page([node('a')]),
      baseline: baselineOf([node('a'), node('b', { index: 1 })]),
      unreadable: [gradient('b')],
    });

    expect(result.rejected).toEqual([gradient('b')]);
  });

  it('does NOT delete the other side’s copy of it', () => {
    // The defect this channel exists for. Left out of the page state, an
    // unreadable node is indistinguishable from a deleted one, and the two
    // sides having agreed it exists is exactly what turns that into a delete.
    const input = {
      client: page([node('a'), node('b', { index: 1 })]),
      document: page([node('a')]),
      baseline: baselineOf([node('a'), node('b', { index: 1 })]),
    };

    // Without the channel, the document not reporting it reads as "the document
    // removed it", and the CLIENT is asked to delete its perfectly good copy.
    expect(run(input).client).toEqual([{ kind: 'delete', nodeKey: 'b' }]);
    expect(run({ ...input, unreadable: [gradient('b')] }).client).toEqual([]);
    expect(run({ ...input, unreadable: [gradient('b')] }).document).toEqual([]);
  });

  it('does not build a second copy of it on the other side either', () => {
    // The mirror-image failure: with no baseline, a node only the client holds
    // reads as new and would be created here — for a node this side already has
    // and merely cannot describe.
    const result = run({
      adopt: 'client',
      client: page([node('a'), node('b', { index: 1 })]),
      document: page([node('a')]),
      unreadable: [gradient('b')],
    });

    expect(result.document).toEqual([]);
    expect(result.rejected.map((entry) => entry.nodeKey)).toEqual(['b']);
  });

  it('cuts what it contains, which has nothing to sit in', () => {
    const result = run({
      adopt: 'client',
      client: page([
        node('frame', { kind: 'frame' }),
        node('inside', { parentKey: 'frame' }),
        node('beside', { index: 1 }),
      ]),
      document: page([]),
      unreadable: [gradient('frame', 'frame')],
    });

    expect(result.rejected.map((entry) => [entry.nodeKey, entry.reason])).toEqual([
      ['frame', 'UnreadableProperty'],
      ['inside', 'UnsupportedAncestor'],
    ]);
    expect(result.document.map((operation) => operation.nodeKey)).toEqual(['beside']);
  });

  it('leaves it out of the baseline, so it is never recorded as agreed', () => {
    const result = run({
      adopt: 'client',
      client: page([node('a'), node('b', { index: 1 })]),
      document: page([node('a')]),
      unreadable: [gradient('b')],
    });

    expect(result.baseline.nodes.map((entry) => entry.nodeKey)).toEqual(['a']);
  });
});

describe('a node the two sides hold as different kinds', () => {
  it('cuts it and names both kinds, rather than letting the two documents part company in silence', () => {
    // The shape nothing used to notice: every comparison the reconciler makes is
    // about properties or placement, and a node's KIND was read off whichever
    // side answered first. So a rectangle that became a frame here and stayed a
    // rectangle there simply diverged, and went on diverging.
    const result = run({
      baseline: baselineOf([node('a')]),
      client: page([node('a', { kind: 'rect' })]),
      document: page([node('a', { kind: 'frame' })]),
    });

    expect(result.rejected).toEqual([
      {
        nodeKey: 'a',
        name: 'a',
        kind: 'frame',
        reason: 'KindDisagreement',
        detail:
          "the paired file holds this as a rect and this document holds it as a frame; changing a node's kind does not cross, so the two are left as they are",
      },
    ]);
    // Cut means cut: neither side is asked to do anything about it, which is
    // what leaves both documents as their owners made them.
    expect(result.document).toEqual([]);
    expect(result.client).toEqual([]);
  });

  it('does not resolve it by last-write-wins, even when one side is plainly newer', () => {
    // Last-write-wins on a KIND means deleting the node on one side and building
    // a different one in its place — losing whatever it contains, on a guess
    // between two clocks. A property difference is resolvable; this is not.
    const result = run({
      baseline: baselineOf([node('a')]),
      client: page([node('a', { kind: 'ellipse', properties: { x: 50 } })], 9_000),
      document: page([node('a', { kind: 'rect' })], 1_000),
    });

    expect(result.rejected.map((entry) => entry.reason)).toEqual(['KindDisagreement']);
    // …and the property difference on the same node is NOT carried either,
    // because the node it is about is cut.
    expect(result.document).toEqual([]);
  });

  it('takes the subtree with it, like any other cut container', () => {
    const result = run({
      baseline: baselineOf([node('frame'), node('kid', { parentKey: 'frame' })]),
      client: page([node('frame', { kind: 'frame' }), node('kid', { parentKey: 'frame' })]),
      document: page([node('frame', { kind: 'group' }), node('kid', { parentKey: 'frame' })]),
    });

    expect(result.rejected.map((entry) => [entry.nodeKey, entry.reason])).toEqual([
      ['frame', 'KindDisagreement'],
      ['kid', 'UnsupportedAncestor'],
    ]);
  });

  it('says nothing about a node only ONE side holds, which is a creation or a deletion', () => {
    // Two sides that both hold it can disagree. One side alone cannot, and
    // reading a creation as a disagreement would refuse every new node.
    const result = run({
      adopt: 'client',
      client: page([node('a', { kind: 'ellipse' })]),
      document: page([]),
    });

    expect(result.rejected).toEqual([]);
    expect(kinds(result.document)).toEqual(['create']);
  });

  it('leaves an agreeing node entirely alone', () => {
    const result = run({
      baseline: baselineOf([node('a')]),
      client: page([node('a', { kind: 'rect', properties: { x: 7 } })], 9_000),
      document: page([node('a', { kind: 'rect' })], 1_000),
    });

    expect(result.rejected).toEqual([]);
    expect(kinds(result.document)).toEqual(['update']);
  });
});

describe('the five the registry declared and nothing carried', () => {
  /** A flex layout, in the neutral shape both hosts speak. */
  const layout = (overrides: Record<string, unknown> = {}) => ({
    mode: 'horizontal',
    primaryAxisAlign: 'min',
    crossAxisAlign: 'min',
    paddingTop: 0,
    paddingRight: 0,
    paddingBottom: 0,
    paddingLeft: 0,
    gap: 0,
    itemReverseZIndex: false,
    widthSizing: 'fixed',
    heightSizing: 'fixed',
    ...overrides,
  });

  const grid = (overrides: Record<string, unknown> = {}) => ({
    pattern: 'columns',
    visible: true,
    color: '#ff00001a',
    count: 12,
    size: 60,
    gutter: 20,
    margin: 16,
    alignment: 'stretch',
    ...overrides,
  });

  /** One property, one difference, in both directions. */
  const carriesBothWays = (property: string, before: unknown, after: unknown) => {
    const outbound = run({
      baseline: baselineOf([node('a', { properties: { [property]: before } as SyncPropertyBag })]),
      client: page([node('a', { properties: { [property]: before } as SyncPropertyBag })], 1_000),
      document: page([node('a', { properties: { [property]: after } as SyncPropertyBag })], 9_000),
    });
    const inbound = run({
      baseline: baselineOf([node('a', { properties: { [property]: before } as SyncPropertyBag })]),
      client: page([node('a', { properties: { [property]: after } as SyncPropertyBag })], 9_000),
      document: page([node('a', { properties: { [property]: before } as SyncPropertyBag })], 1_000),
    });
    return { inbound, outbound };
  };

  it.each([
    ['clipContent', false, true],
    ['constraints', { horizontal: 'min', vertical: 'min' }, { horizontal: 'stretch', vertical: 'scale' }],
    ['layoutGrids', [], [grid()]],
    ['flexLayout', null, layout({ gap: 8 })],
    [
      'flexChild',
      { sizingAlongPrimary: 'fixed', sizingAlongCross: 'fixed', isAbsolute: false },
      { sizingAlongPrimary: 'fill', sizingAlongCross: 'fixed', isAbsolute: false },
    ],
  ])('carries %s in both directions', (property, before, after) => {
    const { inbound, outbound } = carriesBothWays(property, before, after);

    // Crystal edited it: the change goes OUT to the client.
    expect(outbound.client).toEqual([{ kind: 'update', nodeKey: 'a', properties: { [property]: after } }]);
    expect(outbound.document).toEqual([]);
    // The client edited it: the change comes IN to the document.
    expect(inbound.document).toEqual([{ kind: 'update', nodeKey: 'a', properties: { [property]: after } }]);
    expect(inbound.client).toEqual([]);
    // …and nothing is cut on the way, in either direction.
    expect(outbound.rejected).toEqual([]);
    expect(inbound.rejected).toEqual([]);
  });

  it.each([
    ['clipContent', true],
    ['constraints', { horizontal: 'max', vertical: 'center' }],
    ['layoutGrids', [grid()]],
    ['flexLayout', layout({ paddingLeft: 4 })],
    ['flexChild', { sizingAlongPrimary: 'hug', sizingAlongCross: 'fill', isAbsolute: true }],
  ])('says nothing about %s when the two sides agree, however deeply nested the value', (property, value) => {
    // A composite compared STRUCTURALLY, not by reference: two readings built
    // independently must compare equal, or every pass would push the same
    // layout at the other side for ever.
    const result = run({
      baseline: baselineOf([node('a')]),
      client: page([node('a', { properties: { [property]: JSON.parse(JSON.stringify(value)) } as SyncPropertyBag })]),
      document: page([node('a', { properties: { [property]: value } as SyncPropertyBag })]),
    });

    expect(result.document).toEqual([]);
    expect(result.client).toEqual([]);
  });

  it('carries a layout being TAKEN AWAY, which is what null is for', () => {
    // `null` is the value "this container can hold a layout and has none".
    // Reporting absence instead would mean the reconciler left the property
    // alone — a property only one side reports is not carried — and the far side
    // would keep the layout for ever.
    const result = run({
      baseline: baselineOf([node('a', { kind: 'frame', properties: { flexLayout: layout() } })]),
      client: page([node('a', { kind: 'frame', properties: { flexLayout: layout() } })], 1_000),
      document: page([node('a', { kind: 'frame', properties: { flexLayout: null } })], 9_000),
    });

    expect(result.client).toEqual([{ kind: 'update', nodeKey: 'a', properties: { flexLayout: null } }]);
  });

  it('leaves a property alone when only one side has the notion at all', () => {
    // A rectangle neither clips nor fails to clip. Carrying `clipContent` onto
    // it would ask the far side to turn off a switch that is not there.
    const result = run({
      baseline: baselineOf([node('a')]),
      client: page([node('a', { kind: 'frame', properties: { clipContent: true } })], 9_000),
      document: page([node('a', { kind: 'frame' })], 1_000),
    });

    expect(result.document).toEqual([]);
    expect(result.client).toEqual([]);
  });

  it('resolves two sides editing two different new properties without either losing', () => {
    // The same per-property resolution the older properties get, which is what
    // makes "both people keep their edit" true of the new ones too.
    const result = run({
      baseline: baselineOf([node('a', { properties: { clipContent: false, flexLayout: null } })]),
      client: page([node('a', { properties: { clipContent: true, flexLayout: null } })], 9_000),
      document: page([node('a', { properties: { clipContent: false, flexLayout: layout() } })], 1_000),
    });

    expect(result.document).toEqual([{ kind: 'update', nodeKey: 'a', properties: { clipContent: true } }]);
    expect(result.client).toEqual([{ kind: 'update', nodeKey: 'a', properties: { flexLayout: layout() } }]);
  });

  it('carries every one of them on a CREATE, not only on an update', () => {
    const born = node('a', {
      kind: 'frame',
      properties: {
        clipContent: true,
        constraints: { horizontal: 'stretch', vertical: 'min' },
        layoutGrids: [grid()],
        flexLayout: layout({ gap: 12 }),
        flexChild: { sizingAlongPrimary: 'fill', sizingAlongCross: 'fixed', isAbsolute: false },
      },
    });
    const result = run({ adopt: 'client', client: page([born]), document: page([]) });

    expect(result.document[0]).toMatchObject({
      kind: 'create',
      properties: {
        clipContent: true,
        constraints: { horizontal: 'stretch', vertical: 'min' },
        layoutGrids: [grid()],
        flexLayout: layout({ gap: 12 }),
        flexChild: { sizingAlongPrimary: 'fill', sizingAlongCross: 'fixed', isAbsolute: false },
      },
    });
  });

  it("stops carrying one the moment the registry withdraws its row, with no edit here", () => {
    // The rule the whole boundary rests on, checked on a new property: the
    // registry decides, and this package holds only the translation.
    const withoutClip = createCapabilityBoundary({
      registry: REGISTRY.map((row) =>
        row.method === 'node.clipContent' ? { ...row, hosts: { ...row.hosts, figma: 'unavailable' } } : row,
      ),
      hosts: ['crystal', 'figma'],
    });
    const result = reconcile({
      baseline: baselineOf([node('a', { properties: { clipContent: false } })]),
      boundary: withoutClip,
      client: page([node('a', { properties: { clipContent: false } })], 1_000),
      document: page([node('a', { properties: { clipContent: true } })], 9_000),
    });

    expect(result.client).toEqual([]);
  });
});

describe('a pairing binds two FILES, and pages are carried content', () => {
  it('carries content on every page, not only on one', () => {
    const result = run({
      adopt: 'client',
      client: file(
        [pageRef('p1', 'Home', 0), pageRef('p2', 'Settings', 1)],
        [node('a', { pageKey: 'p1' }), node('b', { pageKey: 'p2' })],
      ),
      document: file([pageRef('p1', 'Home', 0), pageRef('p2', 'Settings', 1)]),
    });

    expect(result.document.map((operation) => operation.nodeKey)).toEqual(['a', 'b']);
    expect(result.document).toContainEqual(expect.objectContaining({ nodeKey: 'a', pageKey: 'p1' }));
    expect(result.document).toContainEqual(expect.objectContaining({ nodeKey: 'b', pageKey: 'p2' }));
  });

  it('ranks each page\'s top level on its OWN page, so two pages do not share one order', () => {
    // Both pages have a first child. Grouping every parentless node together
    // would rank one of them second and emit a placement nobody asked for.
    const both = file(
      [pageRef('p1', 'One', 0), pageRef('p2', 'Two', 1)],
      [node('a', { pageKey: 'p1', index: 0 }), node('b', { pageKey: 'p2', index: 0 })],
    );
    const result = run({ baseline: baselineOf(both.nodes, both.pages), client: both, document: both });

    expect(result.document).toEqual([]);
    expect(result.client).toEqual([]);
  });

  it('carries a page created on either side, and nothing else with it', () => {
    const result = run({
      baseline: baselineOf([], [pageRef('p1', 'Home', 0)]),
      client: file([pageRef('p1', 'Home', 0), pageRef('p2', 'Drafts', 1)]),
      document: file([pageRef('p1', 'Home', 0)]),
    });

    expect(result.documentPages).toEqual([{ kind: 'create-page', pageKey: 'p2', name: 'Drafts', after: 'p1' }]);
    expect(result.clientPages).toEqual([]);
  });

  it('carries a page deletion, so neither file accumulates what the other removed', () => {
    const result = run({
      baseline: baselineOf([], [pageRef('p1', 'Home', 0), pageRef('p2', 'Drafts', 1)]),
      client: file([pageRef('p1', 'Home', 0)]),
      document: file([pageRef('p1', 'Home', 0), pageRef('p2', 'Drafts', 1)]),
    });

    expect(result.documentPages).toEqual([{ kind: 'delete-page', pageKey: 'p2' }]);
  });

  it('removes a deleted page\'s content WITH the page, never node by node', () => {
    const result = run({
      baseline: baselineOf(
        [node('a', { pageKey: 'p2' })],
        [pageRef('p1', 'Home', 0), pageRef('p2', 'Drafts', 1)],
      ),
      client: file([pageRef('p1', 'Home', 0)]),
      document: file([pageRef('p1', 'Home', 0), pageRef('p2', 'Drafts', 1)], [node('a', { pageKey: 'p2' })]),
    });

    expect(result.documentPages).toEqual([{ kind: 'delete-page', pageKey: 'p2' }]);
    // No per-node deletion: asking for both would ask the far side to delete
    // something the page deletion already took.
    expect(result.document).toEqual([]);
  });

  it('carries a rename, resolved by the same last-write-wins rule a property is', () => {
    const later = run({
      baseline: baselineOf([], [pageRef('p1', 'Home', 0)]),
      client: file([pageRef('p1', 'Landing', 0)], [], 9_000),
      document: file([pageRef('p1', 'Home', 0)], [], 1_000),
    });
    expect(later.documentPages).toEqual([{ kind: 'rename-page', pageKey: 'p1', name: 'Landing' }]);

    const earlier = run({
      baseline: baselineOf([], [pageRef('p1', 'Home', 0)]),
      client: file([pageRef('p1', 'Landing', 0)], [], 1_000),
      document: file([pageRef('p1', 'Hub', 0)], [], 9_000),
    });
    expect(earlier.clientPages).toEqual([{ kind: 'rename-page', pageKey: 'p1', name: 'Hub' }]);
  });

  it('carries a reorder as a move of the page that moved, anchored to a neighbour', () => {
    const result = run({
      baseline: baselineOf([], [pageRef('p1', 'One', 0), pageRef('p2', 'Two', 1), pageRef('p3', 'Three', 2)]),
      client: file([pageRef('p2', 'Two', 0), pageRef('p1', 'One', 1), pageRef('p3', 'Three', 2)], [], 9_000),
      document: file([pageRef('p1', 'One', 0), pageRef('p2', 'Two', 1), pageRef('p3', 'Three', 2)], [], 1_000),
    });

    expect(result.documentPages).toEqual([
      { kind: 'move-page', pageKey: 'p2', after: null },
      { kind: 'move-page', pageKey: 'p1', after: 'p2' },
    ]);
  });

  it('CUTS an element the two sides hold on different pages, and names why', () => {
    // No pairing carries a relocation today: Crystal's scene graphs are per
    // page and nothing can move a node between them. So the element is cut and
    // named, exactly as a kind disagreement is, rather than left in two places
    // with nobody told.
    const pages = [pageRef('p1', 'One', 0), pageRef('p2', 'Two', 1)];
    const result = run({
      baseline: baselineOf([node('a', { pageKey: 'p1' })], pages),
      client: file(pages, [node('a', { pageKey: 'p2' })], 9_000),
      document: file(pages, [node('a', { pageKey: 'p1' })], 1_000),
    });

    expect(result.rejected).toEqual([
      {
        nodeKey: 'a',
        name: 'a',
        kind: 'rect',
        reason: 'PageDisagreement',
        detail: 'the two sides hold this element on different pages, and this pairing has no way to carry it',
      },
    ]);
    expect(result.document).toEqual([]);
    expect(result.client).toEqual([]);
  });

  it('carries the move as an ordinary placement the moment a pairing CAN relocate', () => {
    // The mechanism, pinned against a boundary whose two ends both have a port
    // that can move an element between pages. Widening `SYNC_PAGE_RELOCATE_HOSTS`
    // is the whole edit that turns this on for a real pairing.
    const relocating = createCapabilityBoundary({ registry: REGISTRY, hosts: ['figma'] });
    const pages = [pageRef('p1', 'One', 0), pageRef('p2', 'Two', 1)];
    const result = reconcile({
      baseline: baselineOf([node('a', { pageKey: 'p1' })], pages),
      boundary: relocating,
      client: file(pages, [node('a', { pageKey: 'p2' })], 9_000),
      document: file(pages, [node('a', { pageKey: 'p1' })], 1_000),
    });

    expect(result.rejected).toEqual([]);
    expect(result.document).toEqual([{ kind: 'place', nodeKey: 'a', pageKey: 'p2', parentKey: null, after: null }]);
  });

  it('says nothing at all when the two files already agree about their pages', () => {
    const pages = [pageRef('p1', 'One', 0), pageRef('p2', 'Two', 1)];
    const result = run({
      baseline: baselineOf([], pages),
      client: file(pages),
      document: file(pages),
    });

    expect(result.documentPages).toEqual([]);
    expect(result.clientPages).toEqual([]);
    expect(result.baseline.pages).toEqual([pageRef('p1', 'One', 0), pageRef('p2', 'Two', 1)]);
  });
});

describe('page identity is never a name, and never a position', () => {
  /**
   * The criterion that decides whether this is safe to ship.
   *
   * A mis-paired node moves one element; a mis-paired page moves everything on
   * it. `Page 1` and `Page 2` exist in every file ever made, so any rule that
   * treated the NAME as the identity would take two unrelated documents and lay
   * one over the other. There is no such rule: a page's identity is the sync key
   * the pairing minted, and a first pairing mints one per page as ADOPTION
   * builds it.
   */
  const clientPages = [pageRef('c1', 'Page 1', 0), pageRef('c2', 'Page 2', 1)];
  const documentPages = [pageRef('d1', 'Page 1', 0), pageRef('d2', 'Page 2', 1)];
  const clientWork = [node('marketing-hero', { pageKey: 'c1' }), node('marketing-cta', { pageKey: 'c2' })];
  const documentWork = [node('design-system-token', { pageKey: 'd1' }), node('design-system-icon', { pageKey: 'd2' })];

  it('does not pair two files\' identically named pages — it adopts one side and builds the other', () => {
    const result = run({
      adopt: 'client',
      client: file(clientPages, clientWork),
      document: file(documentPages, documentWork),
    });

    // The document's own `Page 1` and `Page 2` are REMOVED, and the client's are
    // built beside them. Nothing was laid over anything.
    expect(result.documentPages).toEqual([
      { kind: 'create-page', pageKey: 'c1', name: 'Page 1', after: null },
      { kind: 'create-page', pageKey: 'c2', name: 'Page 2', after: 'c1' },
      { kind: 'delete-page', pageKey: 'd1' },
      { kind: 'delete-page', pageKey: 'd2' },
    ]);
    // The client's work lands on the pages this pass just created — named by the
    // key the pairing minted, never by "the page called Page 1".
    expect(result.document).toEqual([
      expect.objectContaining({ kind: 'create', nodeKey: 'marketing-hero', pageKey: 'c1' }),
      expect.objectContaining({ kind: 'create', nodeKey: 'marketing-cta', pageKey: 'c2' }),
    ]);
    // And the document's own work is not touched at all: it leaves with its page.
    expect(result.document.map((operation) => operation.nodeKey)).not.toContain('design-system-token');
    expect(result.client).toEqual([]);
  });

  it('adopts the document just as symmetrically, with the client rebuilt from it', () => {
    const result = run({
      adopt: 'document',
      client: file(clientPages, clientWork),
      document: file(documentPages, documentWork),
    });

    expect(pageKinds(result.clientPages)).toEqual(['create-page', 'create-page', 'delete-page', 'delete-page']);
    expect(result.clientPages.slice(0, 2)).toEqual([
      { kind: 'create-page', pageKey: 'd1', name: 'Page 1', after: null },
      { kind: 'create-page', pageKey: 'd2', name: 'Page 2', after: 'd1' },
    ]);
    expect(result.documentPages).toEqual([]);
  });

  it('never lets a shared NAME make one page out of two, however many they share', () => {
    // Four pages, one name between them. If anything anywhere matched on names,
    // this is where it would collapse.
    const result = run({
      adopt: 'client',
      client: file([pageRef('c1', 'Page 1', 0), pageRef('c2', 'Page 1', 1)]),
      document: file([pageRef('d1', 'Page 1', 0), pageRef('d2', 'Page 1', 1)]),
    });

    const created = result.documentPages.flatMap((operation) =>
      operation.kind === 'create-page' ? [operation.pageKey] : [],
    );
    const deleted = result.documentPages.flatMap((operation) =>
      operation.kind === 'delete-page' ? [operation.pageKey] : [],
    );
    expect(created).toEqual(['c1', 'c2']);
    expect(deleted).toEqual(['d1', 'd2']);
    expect(result.baseline.pages).toEqual([]);
  });

  it('keeps a correspondence once it exists, and reconciles rather than re-adopting', () => {
    // The SAME two files, one pass later: the keys are shared now, so the pages
    // are common and only what actually changed crosses.
    const pages = [pageRef('c1', 'Page 1', 0), pageRef('c2', 'Page 2', 1)];
    const result = run({
      baseline: baselineOf([], pages),
      client: file([pageRef('c1', 'Page One', 0), pageRef('c2', 'Page 2', 1)], [], 9_000),
      document: file(pages, [], 1_000),
    });

    expect(result.documentPages).toEqual([{ kind: 'rename-page', pageKey: 'c1', name: 'Page One' }]);
  });
});

describe('a page that cannot be made on the other side is cut, and named', () => {
  const FOURTH = pageRef('p4', 'Explorations', 3);
  const refusal = {
    nodeKey: 'p4',
    name: 'Explorations',
    kind: 'page',
    reason: 'UnavailablePage',
    detail: 'this file is capped at 3 pages on its current plan',
  } as const;

  it('names the page itself, with the reason, in the same list every other cut is in', () => {
    const result = run({
      baseline: baselineOf([], [pageRef('p1', 'Home', 0)]),
      client: file([pageRef('p1', 'Home', 0), FOURTH], [node('a', { pageKey: 'p4' })]),
      document: file([pageRef('p1', 'Home', 0)]),
      unavailablePages: [refusal],
    });

    expect(result.rejected[0]).toEqual(refusal);
    expect(result.documentPages).toEqual([]);
  });

  it('cuts every element on it, and names the page as the reason', () => {
    const result = run({
      baseline: baselineOf([], [pageRef('p1', 'Home', 0)]),
      client: file(
        [pageRef('p1', 'Home', 0), FOURTH],
        [node('hero', { pageKey: 'p4' }), node('label', { pageKey: 'p4', parentKey: 'hero' })],
      ),
      document: file([pageRef('p1', 'Home', 0)]),
      unavailablePages: [refusal],
    });

    expect(result.rejected.map((rejection) => [rejection.nodeKey, rejection.reason])).toEqual([
      ['p4', 'UnavailablePage'],
      ['hero', 'UnavailablePage'],
      ['label', 'UnavailablePage'],
    ]);
    expect(result.rejected[1]?.detail).toContain('Explorations');
    // Cut means CUT: nothing on that page reaches an operation on either side.
    expect(result.document).toEqual([]);
    expect(result.client).toEqual([]);
  });

  it('leaves every OTHER page carrying normally', () => {
    const result = run({
      baseline: baselineOf([], [pageRef('p1', 'Home', 0)]),
      client: file(
        [pageRef('p1', 'Home', 0), FOURTH],
        [node('kept', { pageKey: 'p1' }), node('lost', { pageKey: 'p4' })],
      ),
      document: file([pageRef('p1', 'Home', 0)]),
      unavailablePages: [refusal],
    });

    expect(result.document).toEqual([expect.objectContaining({ nodeKey: 'kept', pageKey: 'p1' })]);
  });

  it('cuts a page a pairing cannot create AT ALL, and says which build cannot', () => {
    // A pairing whose far side has no page port: the whole of page structure is
    // refused, once, and the content of a page that would have had to be made
    // goes with it — named, never silently skipped.
    const pagelessBoundary = createCapabilityBoundary({ registry: REGISTRY, hosts: ['crystal', 'penpot'] });
    const result = reconcile({
      baseline: { pages: [pageRef('p1', 'Home', 0)], nodes: [] },
      boundary: pagelessBoundary,
      client: file([pageRef('p1', 'Home', 0), pageRef('p2', 'Drafts', 1)], [node('a', { pageKey: 'p2' })]),
      document: file([pageRef('p1', 'Home', 0)]),
    });

    expect(result.rejected[0]).toMatchObject({
      nodeKey: 'p2',
      kind: 'page',
      reason: 'UnavailablePage',
      detail: 'this pairing has no way to carry it',
    });
    expect(result.documentPages).toEqual([]);
    expect(result.document).toEqual([]);
  });
});

describe('page operations are applied in three phases, and the split says so', () => {
  it('puts every deletion after everything else', () => {
    const { before, after } = splitPageOperations<SyncPageOperation>([
      { kind: 'create-page', pageKey: 'p2', name: 'New', after: null },
      { kind: 'delete-page', pageKey: 'p1' },
      { kind: 'rename-page', pageKey: 'p3', name: 'Renamed' },
    ]);

    expect(pageKinds(before)).toEqual(['create-page', 'rename-page']);
    expect(pageKinds(after)).toEqual(['delete-page']);
  });

  it('seats an element after its neighbour without counting the element itself', () => {
    // The trap every applier hits and no easy case reveals: an element moving
    // FORWARD is currently before its anchor, so an index that counts it lands
    // one seat too far right. `after: null` and a backward move both agree
    // either way, which is why several hand-written copies of this got it wrong
    // in one place and nothing noticed.
    expect(seatAfter(['a', 'b', 'c'], 'a', 'b')).toBe(1);
    expect(seatAfter(['a', 'b', 'c'], 'c', 'a')).toBe(1);
    expect(seatAfter(['a', 'b', 'c'], 'a', null)).toBe(0);
    // An element not in the order yet — one about to be created — answers the
    // same.
    expect(seatAfter(['a', 'b'], 'fresh', 'a')).toBe(1);
    // An anchor this list does not hold means "first": there is nothing to sit
    // after.
    expect(seatAfter(['a', 'b'], 'a', 'elsewhere')).toBe(0);
    // Moving to the very end asks for a seat past the shortened list, which is
    // an append rather than an out-of-range index — the case a copy that
    // counted the moving element got wrong by producing `4` for a list of 3.
    expect(seatAfter(['a', 'b', 'c'], 'a', 'c')).toBe(2);
    // Pages and nodes are the same question asked of different lists, which is
    // why this is one function rather than one per kind of thing.
    expect(seatAfter(['title', 'body', 'footer'], 'title', 'body')).toBe(1);
  });

  it('lets a node move OFF a page that is being deleted, because the move runs first', () => {
    // The case the phases exist for. Without them the page deletion destroys a
    // node that exists on both sides and was only being moved.
    //
    // Reachable only on a pairing that CAN relocate — see the relocation cut
    // above — which is why the boundary here is a relocating one. The phases
    // are kept regardless, because they cost one filter and the alternative is
    // discovering this the day the relocate set is widened.
    const relocating = createCapabilityBoundary({ registry: REGISTRY, hosts: ['figma'] });
    const result = reconcile({
      boundary: relocating,
      baseline: baselineOf(
        [node('a', { pageKey: 'p1' })],
        [pageRef('p1', 'Going', 0), pageRef('p2', 'Staying', 1)],
      ),
      client: file([pageRef('p2', 'Staying', 0)], [node('a', { pageKey: 'p2' })], 9_000),
      document: file(
        [pageRef('p1', 'Going', 0), pageRef('p2', 'Staying', 1)],
        [node('a', { pageKey: 'p1' })],
        1_000,
      ),
    });

    expect(result.document).toContainEqual({
      kind: 'place',
      nodeKey: 'a',
      pageKey: 'p2',
      parentKey: null,
      after: null,
    });
    const { before, after } = splitPageOperations(result.documentPages);
    expect(before).toEqual([]);
    expect(after).toEqual([{ kind: 'delete-page', pageKey: 'p1' }]);
  });
});
