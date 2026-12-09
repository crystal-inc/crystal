/**
 * Transaction overlay equivalence (S2a).
 *
 * Inside an open transaction `SceneGraph` answers reads from the committed
 * shadow plus its own `SceneTransaction` overlay, instead of inspecting Yjs's
 * private change bookkeeping. These properties pin that the overlay answers
 * EVERY live read exactly as the frozen pre-overlay reader
 * (`_legacyTransactionReads.ts`) did, after every write of a random sequence:
 *
 *   - inside `batchUpdate` (an engine transaction: the overlay path);
 *   - inside a raw `ydoc.transact` (a transaction the engine did not open:
 *     the documented live-read fallback);
 *   - inside a transaction opened from an observer, queued behind an
 *     unpublished one (the fallback again).
 *
 * The committed starting state is itself random — including cycles and
 * orphans — so projected parent links are exercised too.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import * as Y from 'yjs';
import { uniformValue } from '@repo/shared';
import { createNode } from '../../../src/nodes/factory';
import type { BaseNode, NodeType } from '../../../src/nodes/types';
import { SceneGraph } from '../../../src/scene/SceneGraph';
import { legacyTransactionReader } from './_legacyTransactionReads';

const IDS = ['a', 'b', 'c', 'd', 'e', 'f', 'g'] as const;
const PARENTS = [null, ...IDS, 'missing'] as const;
const TYPES: readonly NodeType[] = ['rect', 'frame', 'text', 'ellipse'];

type Op =
  | {
      readonly kind: 'add';
      readonly id: string;
      readonly type: NodeType;
      readonly parent: string | null;
      readonly index?: number;
      readonly x: number;
    }
  | { readonly kind: 'remove'; readonly id: string }
  | { readonly kind: 'removeOnly'; readonly id: string }
  | {
      readonly kind: 'move';
      readonly id: string;
      readonly parent: string | null;
      readonly index?: number;
    }
  | { readonly kind: 'reorder'; readonly parent: string; readonly seed: number }
  | { readonly kind: 'rename'; readonly id: string; readonly name: string }
  | { readonly kind: 'retype'; readonly id: string; readonly type: NodeType }
  | {
      readonly kind: 'transform';
      readonly id: string;
      readonly x: number;
      readonly width: number;
    }
  | { readonly kind: 'opacity'; readonly id: string; readonly opacity: number }
  | { readonly kind: 'corner'; readonly id: string; readonly radius: number }
  | { readonly kind: 'clip'; readonly id: string; readonly clip: boolean }
  | { readonly kind: 'clearCorner'; readonly id: string }
  | { readonly kind: 'emptyPartial'; readonly id: string }
  | { readonly kind: 'insertFill'; readonly id: string; readonly g: number }
  | {
      readonly kind: 'updateFill';
      readonly id: string;
      readonly opacity: number;
    }
  | { readonly kind: 'removeFill'; readonly id: string }
  | {
      readonly kind: 'replaceFills';
      readonly id: string;
      readonly count: number;
    }
  | { readonly kind: 'clearFillField'; readonly id: string };

const arbId = fc.constantFrom(...IDS);
const arbParent = fc.constantFrom(...PARENTS);
const arbIndex = fc.option(fc.integer({ min: 0, max: 4 }), { nil: undefined });
const arbUnit = fc.double({ min: 0, max: 1, noNaN: true });

const arbOp: fc.Arbitrary<Op> = fc.oneof(
  {
    arbitrary: fc.record({
      kind: fc.constant('add' as const),
      id: arbId,
      type: fc.constantFrom(...TYPES),
      parent: arbParent,
      index: arbIndex,
      x: fc.integer({ min: -50, max: 50 }),
    }),
    weight: 4,
  },
  {
    arbitrary: fc.record({ kind: fc.constant('remove' as const), id: arbId }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('removeOnly' as const),
      id: arbId,
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('move' as const),
      id: arbId,
      parent: arbParent,
      index: arbIndex,
    }),
    weight: 3,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('reorder' as const),
      parent: arbId,
      seed: fc.integer({ min: 0, max: 1000 }),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('rename' as const),
      id: arbId,
      name: fc.constantFrom('one', 'two', 'three'),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('retype' as const),
      id: arbId,
      type: fc.constantFrom(...TYPES),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('transform' as const),
      id: arbId,
      x: fc.integer({ min: -50, max: 50 }),
      width: fc.integer({ min: 1, max: 200 }),
    }),
    weight: 2,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('opacity' as const),
      id: arbId,
      opacity: arbUnit,
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('corner' as const),
      id: arbId,
      radius: fc.integer({ min: 0, max: 20 }),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('clip' as const),
      id: arbId,
      clip: fc.boolean(),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('clearCorner' as const),
      id: arbId,
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('emptyPartial' as const),
      id: arbId,
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('insertFill' as const),
      id: arbId,
      g: arbUnit,
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('updateFill' as const),
      id: arbId,
      opacity: arbUnit,
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('removeFill' as const),
      id: arbId,
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('replaceFills' as const),
      id: arbId,
      count: fc.integer({ min: 0, max: 2 }),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('clearFillField' as const),
      id: arbId,
    }),
    weight: 1,
  },
);

function solidFill(g: number) {
  return {
    paint: { type: 'solid' as const, color: { r: 0.2, g, b: 0.4, a: 1 } },
    opacity: 1,
    visible: true,
  };
}

/** Apply one op through the SceneGraph API. Invalid targets are skipped. */
function apply(graph: SceneGraph, op: Op): void {
  const exists = (id: string) => graph.getNode(id) !== undefined;
  switch (op.kind) {
    case 'add': {
      if (exists(op.id)) return;
      const node = createNode(op.type, { transform: { x: op.x } });
      graph.addNode({ ...node, id: op.id }, op.parent, op.index);
      return;
    }
    case 'remove':
      graph.removeNode(op.id);
      return;
    case 'removeOnly':
      graph.removeNodeOnly(op.id);
      return;
    case 'move':
      if (exists(op.id)) graph.moveNode(op.id, op.parent, op.index);
      return;
    case 'reorder': {
      const children = [...graph.getChildIds(op.parent)];
      // Deterministic shuffle from the seed.
      let seed = op.seed;
      for (let i = children.length - 1; i > 0; i--) {
        seed = (seed * 9301 + 49297) % 233280;
        const j = seed % (i + 1);
        [children[i], children[j]] = [children[j]!, children[i]!];
      }
      if (children.length) graph.reorderChildren(op.parent, children);
      return;
    }
    case 'rename':
      graph.updateNode(op.id, { name: op.name });
      return;
    case 'retype':
      graph.updateNode(op.id, { type: op.type });
      return;
    case 'transform':
      graph.updateComponent(op.id, 'transform', { x: op.x, width: op.width });
      return;
    case 'opacity':
      graph.updateComponent(op.id, 'appearance', { opacity: op.opacity });
      return;
    case 'corner':
      graph.updateComponent(op.id, 'cornerRadius', {
        cornerRadius: uniformValue(op.radius),
      });
      return;
    case 'clip':
      graph.updateComponent(op.id, 'children', { clipContent: op.clip });
      return;
    case 'clearCorner':
      graph.removeComponent(op.id, 'cornerRadius');
      return;
    case 'emptyPartial':
      graph.updateComponent(op.id, 'appearance', {});
      return;
    case 'insertFill':
      graph.insertCollectionItem(op.id, 'fills', solidFill(op.g), 0);
      return;
    case 'updateFill': {
      const itemId = graph.ensureCollectionItemId(op.id, 'fills', 0);
      if (itemId !== undefined)
        graph.updateCollectionItem(op.id, 'fills', itemId, {
          opacity: op.opacity,
        });
      return;
    }
    case 'removeFill': {
      const itemId = graph.ensureCollectionItemId(op.id, 'fills', 0);
      if (itemId !== undefined)
        graph.removeCollectionItem(op.id, 'fills', itemId);
      return;
    }
    case 'replaceFills':
      graph.replaceCollectionItems(
        op.id,
        'fills',
        Array.from({ length: op.count }, (_, i) => solidFill(i / 4)),
      );
      return;
    case 'clearFillField': {
      const itemId = graph.ensureCollectionItemId(op.id, 'fills', 0);
      if (itemId !== undefined)
        graph.clearCollectionItemField(op.id, 'fills', itemId, 'blendMode');
      return;
    }
  }
}

/** Plain-data equality; Yjs types (a text body) compare by identity. */
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  if (a instanceof Map && b instanceof Map) {
    if (a.size !== b.size) return false;
    for (const [key, value] of a)
      if (!b.has(key) || !same(value, b.get(key))) return false;
    return true;
  }
  const proto = Object.getPrototypeOf(a);
  if (proto !== Object.prototype && proto !== Array.prototype) return false;
  if (Object.getPrototypeOf(b) !== proto) return false;
  const keys = (o: object) =>
    Object.keys(o).filter(
      (k) => (o as Record<string, unknown>)[k] !== undefined,
    );
  const ka = keys(a);
  const kb = keys(b);
  return (
    ka.length === kb.length &&
    ka.every((k) =>
      same(
        (a as Record<string, unknown>)[k],
        (b as Record<string, unknown>)[k],
      ),
    )
  );
}

function outcome<T>(read: () => T): T | { readonly threw: string } {
  try {
    return read();
  } catch (error) {
    return { threw: String(error) };
  }
}

/** Every live read, new against frozen, at this instant. */
function assertReadsMatchLegacy(graph: SceneGraph, label: string): void {
  const legacy = legacyTransactionReader(graph);
  expect(legacy.requiresLiveTransactionRead(), label).toBe(true);
  const check = (what: string, actual: unknown, expected: unknown) => {
    if (!same(actual, expected))
      expect({ what, actual }, `${label}: ${what}`).toEqual({
        what,
        actual: expected,
      });
  };
  for (const id of [...IDS, 'missing']) {
    check(
      `getNode(${id})`,
      outcome(() => graph.getNode(id)),
      outcome(() => legacy.getNode(id)),
    );
    check(
      `getNodePlacement(${id})`,
      outcome(() => graph.getNodePlacement(id)),
      outcome(() => legacy.getNodePlacement(id)),
    );
    check(
      `getNodeLive(${id})`,
      outcome(() => graph.getNodeLive(id)),
      outcome(() => legacy.getNodeLive(id)),
    );
  }
  for (const parent of PARENTS) {
    check(
      `getChildEntries(${parent})`,
      outcome(() => graph.getChildEntries(parent)),
      outcome(() => legacy.getChildEntries(parent)),
    );
    check(
      `getChildIds(${parent})`,
      outcome(() => graph.getChildIds(parent)),
      outcome(() => legacy.getChildIds(parent)),
    );
  }
  check(
    'getAllNodes()',
    // Compared as entries in order: the snapshot may be a layered map.
    outcome(() => new Map(graph.getAllNodes())),
    outcome(() => new Map(legacy.getAllNodes())),
  );
}

function freshGraph() {
  const ydoc = new Y.Doc();
  const graph = new SceneGraph(
    ydoc,
    ydoc.getMap<Y.Map<unknown>>('nodes'),
    Symbol('overlay-test'),
  );
  return { ydoc, graph };
}

const arbScenario = fc.record({
  committed: fc.array(arbOp, { minLength: 0, maxLength: 14 }),
  pending: fc.array(arbOp, { minLength: 1, maxLength: 14 }),
});

type Opener = (ydoc: Y.Doc, graph: SceneGraph, body: () => void) => void;

const OPENERS: Record<string, Opener> = {
  // The engine's own transaction: reads answer from the overlay.
  batchUpdate: (_ydoc, graph, body) => graph.batchUpdate(body),
  // A transaction the engine did not open: the live-read fallback.
  'raw ydoc.transact': (ydoc, _graph, body) => ydoc.transact(body),
  // A transaction queued behind an unpublished one: the fallback again.
  'queued behind an unpublished transaction': (ydoc, graph, body) => {
    const marker = ydoc.getMap('marker');
    let ran = false;
    const observer = () => {
      if (ran) return;
      ran = true;
      graph.batchUpdate(body);
    };
    marker.observe(observer);
    try {
      ydoc.transact(() => marker.set('k', Math.random()));
    } finally {
      marker.unobserve(observer);
    }
    expect(ran).toBe(true);
  },
};

describe('SceneTransaction overlay answers every live read as the Yjs-internals reader did', () => {
  for (const [name, open] of Object.entries(OPENERS)) {
    it(`after every write inside ${name}`, () => {
      fc.assert(
        fc.property(arbScenario, ({ committed, pending }) => {
          const { ydoc, graph } = freshGraph();
          try {
            for (const op of committed) apply(graph, op);
            open(ydoc, graph, () => {
              assertReadsMatchLegacy(graph, 'before any write');
              for (const [step, op] of pending.entries()) {
                apply(graph, op);
                assertReadsMatchLegacy(graph, `after #${step} ${op.kind}`);
              }
            });
          } finally {
            graph.destroy();
            ydoc.destroy();
          }
        }),
        { numRuns: 150 },
      );
    });
  }

  it('hands back the committed node itself for every node the transaction left alone', () => {
    fc.assert(
      fc.property(arbScenario, ({ committed, pending }) => {
        const { ydoc, graph } = freshGraph();
        try {
          for (const op of committed) apply(graph, op);
          const before = new Map(graph.getAllNodes());
          const written = new Set<string>();
          graph.batchUpdate(() => {
            for (const op of pending) {
              if (
                op.kind === 'reorder' ||
                op.kind === 'add' ||
                op.kind === 'remove' ||
                op.kind === 'removeOnly' ||
                op.kind === 'move'
              )
                continue;
              apply(graph, op);
              written.add(op.id);
            }
            for (const [id, node] of before) {
              if (!written.has(id)) expect(graph.getNode(id)).toBe(node);
            }
          });
        } finally {
          graph.destroy();
          ydoc.destroy();
        }
      }),
      { numRuns: 100 },
    );
  });
});

// Keep the arbitrary's node shape honest: every type the ops create decodes.
it('creates decodable nodes of every arbitrary type', () => {
  const { ydoc, graph } = freshGraph();
  try {
    for (const type of TYPES) {
      const node: BaseNode = { ...createNode(type), id: `t-${type}` };
      graph.addNode(node);
      expect(graph.getNode(node.id)?.type).toBe(type);
    }
  } finally {
    graph.destroy();
    ydoc.destroy();
  }
});
