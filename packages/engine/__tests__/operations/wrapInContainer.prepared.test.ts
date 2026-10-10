import * as Y from 'yjs';
import { describe, expect, it, vi } from 'vitest';
import { fc, it as property } from '@fast-check/vitest';
import { createNode } from '../../src/nodes/factory';
import type { BaseNode } from '../../src/nodes/types';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { STROKES, TRANSFORM_WIDTH, TRANSFORM_X } from '../../src/scene/keys';
import {
  prepareWrapInContainer,
  wrapInContainer,
  type PreparedContainerWrap,
  type PreparedWrapTransform,
} from '../../src/operations/wrapInContainer';

function fixture(clientID?: number) {
  const doc = new Y.Doc();
  if (clientID !== undefined) doc.clientID = clientID;
  const nodes = doc.getMap<Y.Map<unknown>>('nodes');
  const origin = Symbol('prepared-wrap');
  const graph = new SceneGraph(doc, nodes, origin);
  const a = createNode('rect', {
    transform: { x: 100, y: 20, width: 20, height: 20, rotation: 0 },
  });
  const b = createNode('rect', {
    transform: { x: 200, y: 20, width: 20, height: 20, rotation: 0 },
  });
  a.id = 'a';
  b.id = 'b';
  graph.addNode(a);
  graph.addNode(b);
  return {
    doc,
    nodes,
    origin,
    graph,
    dispose() {
      graph.destroy();
      doc.destroy();
    },
  };
}

function requirePrepared(graph: SceneGraph): PreparedContainerWrap {
  const prepared = prepareWrapInContainer(graph, ['a', 'b'], 'frame');
  expect(prepared).toBeTruthy();
  if (!prepared) throw new Error('Expected a native prepared wrap');
  return prepared;
}

it('prepares the exact root placement without publishing and materializes one complete change', () => {
  const f = fixture();
  try {
    const version = f.graph.getVersion();
    const prepared = requirePrepared(f.graph);
    const read = prepared.project();
    expect(f.graph.getVersion()).toBe(version);
    expect(f.graph.getRootIds()).toEqual(['a', 'b']);
    expect(read.getRootIds()).toEqual([prepared.container.id]);
    expect(read.getParentId(prepared.container.id)).toBeNull();
    expect(read.getParentId('a')).toBe(prepared.container.id);
    expect(read.getChildIds(prepared.container.id)).toEqual(['a', 'b']);
    expect(read.getNode('a')?.components.transform).toMatchObject({
      x: 0,
      y: 0,
    });
    expect(read.getNode('b')?.components.transform).toMatchObject({
      x: 100,
      y: 0,
    });
    let publications = 0;
    f.doc.on('afterTransaction', (tx: Y.Transaction) => {
      if (tx.changed.size > 0) {
        publications += 1;
        expect(f.graph.getChildIds(prepared.container.id)).toEqual(['a', 'b']);
        expect(f.graph.getNode('b')?.parentId).toBe(prepared.container.id);
      }
    });
    prepared.materialize(prepared.container, new Map());
    expect(publications).toBe(1);
    expect(
      f.graph.getNode(prepared.container.id)?.components.transform,
    ).toMatchObject({
      x: 100,
      y: 20,
      width: 120,
      height: 20,
    });
    expect(() => prepared.materialize(prepared.container, new Map())).toThrow(
      /completed|consumed/,
    );
    expect(() => read.getRootIds()).toThrow(/completed|consumed/);
  } finally {
    f.dispose();
  }
});

it('retains full-node preflight while untouched children avoid repeat paint decoding', () => {
  const f = fixture();
  const prepared = requirePrepared(f.graph);
  const rawRead = vi.spyOn(f.nodes.get('b')!, 'get');
  try {
    prepared.materialize(
      prepared.container,
      new Map([
        [
          'a',
          {
            transform: { x: 0.25, width: 20.25 },
            preserveFractionalTransform: true,
          },
        ],
        [
          'b',
          {
            transform: { x: 100.25, width: 20.25 },
            preserveFractionalTransform: true,
          },
        ],
      ]),
    );
    // The observer reuses paint too. Reading a changed/reparented node at the
    // old geometry-plan preflight would instead inspect its nested paint slots.
    expect(rawRead.mock.calls.filter(([key]) => key === STROKES)).toHaveLength(
      0,
    );
    expect(f.graph.getNode('b')?.components.transform.width).toBe(20.25);
  } finally {
    rawRead.mockRestore();
    f.dispose();
  }
});

it.each([
  { preserve: false, width: 101, x: 11 },
  { preserve: true, width: 100.6, x: 10.6 },
])(
  'normalizes final wrapper and child geometry according to fractional authority ($preserve)',
  ({ preserve, width, x }) => {
    const f = fixture();
    try {
      const prepared = requirePrepared(f.graph);
      const transforms = new Map<string, PreparedWrapTransform>([
        [
          prepared.container.id,
          {
            transform: { width: 100.6, rotation: 450, skew: 10 },
            preserveFractionalTransform: preserve,
          },
        ],
        [
          'a',
          {
            transform: { x: 10.6, width: 100.6, rotation: 450, skew: 10 },
            preserveFractionalTransform: preserve,
          },
        ],
      ]);
      prepared.materialize(prepared.container, transforms);
      expect(
        f.graph.getNode(prepared.container.id)?.components.transform,
      ).toMatchObject({
        width,
        rotation: 90,
        skew: 10,
      });
      expect(f.graph.getNode('a')?.components.transform).toMatchObject({
        x,
        width,
        rotation: 90,
        skew: 10,
      });
    } finally {
      f.dispose();
    }
  },
);

it.each(['prepared', 'legacy'])(
  'owns an equal authored child XY write across concurrent peer edits (%s)',
  (mode) => {
    const f = fixture(200);
    const peer = new Y.Doc();
    peer.clientID = 100;
    try {
      Y.applyUpdate(peer, Y.encodeStateAsUpdate(f.doc));
      const peerNodes = peer.getMap<Y.Map<unknown>>('nodes');
      peerNodes.get('a')!.set(TRANSFORM_X, 100);
      Y.applyUpdate(f.doc, Y.encodeStateAsUpdate(peer));
      if (mode === 'prepared') {
        const prepared = requirePrepared(f.graph);
        prepared.materialize(prepared.container, new Map());
      } else wrapInContainer(f.graph, ['a', 'b'], 'frame');
      Y.applyUpdate(peer, Y.encodeStateAsUpdate(f.doc));
      // The peer deliberately authors the exact already-stored local value.
      peerNodes.get('a')!.set(TRANSFORM_X, 0);
      Y.applyUpdate(f.doc, Y.encodeStateAsUpdate(peer));
      const beforeClock = Y.decodeStateVector(Y.encodeStateVector(f.doc)).get(
        f.doc.clientID,
      )!;
      expect(f.nodes.get('a')!._map.get(TRANSFORM_X)?.id.client).toBe(
        peer.clientID,
      );
      if (mode === 'prepared') {
        const next = prepareWrapInContainer(f.graph, ['a'], 'frame');
        if (!next) throw new Error('Expected a second native prepared wrap');
        next.materialize(next.container, new Map());
      } else {
        const id = wrapInContainer(f.graph, ['a'], 'frame');
        if (!id) throw new Error('Expected a second legacy wrap');
      }
      const authored = f.nodes.get('a')!._map.get(TRANSFORM_X)!;
      expect(authored.id.client).toBe(f.doc.clientID);
      expect(authored.id.clock).toBeGreaterThanOrEqual(beforeClock);
      // This lower-id peer branches from its own equal-X Item, without the wrap.
      peerNodes.get('a')!.set(TRANSFORM_X, 37);
      Y.applyUpdate(f.doc, Y.encodeStateAsUpdate(peer));
      expect(f.graph.getNode('a')?.components.transform.x).toBe(0);
      expect(f.nodes.get('a')!._map.get(TRANSFORM_X)?.id).toEqual(authored.id);
    } finally {
      peer.destroy();
      f.dispose();
    }
  },
);

it('restores the complete source through one undo and redo', () => {
  const f = fixture();
  const manager = new Y.UndoManager(f.nodes, {
    trackedOrigins: new Set([f.origin]),
    captureTimeout: 0,
  });
  try {
    const before = f.graph.getAllNodes();
    const prepared = requirePrepared(f.graph);
    prepared.materialize(prepared.container, new Map());
    const after = f.graph.getAllNodes();
    expect(manager.undoStack).toHaveLength(1);
    manager.undo();
    expect(f.graph.getAllNodes()).toEqual(before);
    expect(f.graph.getRootIds()).toEqual(['a', 'b']);
    manager.redo();
    expect(f.graph.getAllNodes()).toEqual(after);
    expect(f.graph.getRootIds()).toEqual([prepared.container.id]);
  } finally {
    manager.destroy();
    f.dispose();
  }
});

it('declines live or pending observer transactions before reading an unpublished source', () => {
  const f = fixture();
  try {
    f.doc.transact(() => {
      expect(
        prepareWrapInContainer(f.graph, ['a', 'b'], 'frame'),
      ).toBeUndefined();
    });
    let declined = false;
    f.doc.on('beforeObserverCalls', () => {
      declined =
        prepareWrapInContainer(f.graph, ['a', 'b'], 'frame') === undefined;
    });
    f.graph.updateNode('a', { name: 'changed' });
    expect(declined).toBe(true);
  } finally {
    f.dispose();
  }
});

it.each([
  'getRootIds',
  'getNodeNames',
  'updateComponent',
  'removeNodeOnly',
  'addNodeWithReparentedChildren',
])('declines an own $0 getter without invoking it', (name) => {
  const f = fixture();
  let invoked = false;
  try {
    Object.defineProperty(f.graph, name, {
      configurable: true,
      get() {
        invoked = true;
        throw new Error('The admission must not invoke overrides');
      },
    });
    expect(
      prepareWrapInContainer(f.graph, ['a', 'b'], 'frame'),
    ).toBeUndefined();
    expect(invoked).toBe(false);
  } finally {
    Object.defineProperty(f.graph, name, {
      configurable: true,
      value: undefined,
    });
    f.dispose();
  }
});

it('rejects a stale source and consumes the failed prepared mutation', () => {
  const f = fixture();
  try {
    const prepared = requirePrepared(f.graph);
    f.graph.updateComponent('a', 'transform', { width: 75 });
    expect(() => prepared.materialize(prepared.container, new Map())).toThrow(
      /stale/,
    );
    expect(f.graph.getNode(prepared.container.id)).toBeUndefined();
    expect(f.graph.getNode('a')?.components.transform).toMatchObject({
      x: 100,
      width: 75,
    });
    expect(() => prepared.materialize(prepared.container, new Map())).toThrow(
      /completed|consumed/,
    );
  } finally {
    f.dispose();
  }
});

it('rejects writes from beforeTransaction before any prepared geometry or hierarchy survives', () => {
  const f = fixture();
  try {
    const prepared = requirePrepared(f.graph);
    let armed = true;
    f.doc.on('beforeTransaction', () => {
      if (armed) {
        armed = false;
        f.nodes.get('b')!.set(TRANSFORM_WIDTH, 75);
      }
    });
    expect(() =>
      prepared.materialize(
        prepared.container,
        new Map([
          ['a', { transform: { x: 40 }, preserveFractionalTransform: false }],
        ]),
      ),
    ).toThrow(/stale|changed/);
    expect(f.graph.getNode(prepared.container.id)).toBeUndefined();
    expect(f.graph.getNode('a')?.components.transform.x).toBe(100);
    expect(f.graph.getNode('b')?.components.transform.width).toBe(75);
  } finally {
    f.dispose();
  }
});

it.each(['id', 'type', 'parentId'])(
  'rejects a public container with a changed $0',
  (field) => {
    const f = fixture();
    try {
      const prepared = requirePrepared(f.graph);
      const container: BaseNode = { ...prepared.container };
      if (field === 'id') container.id = 'different';
      if (field === 'type') container.type = 'section';
      if (field === 'parentId') container.parentId = 'a';
      expect(() => prepared.materialize(container, new Map())).toThrow(
        /container/,
      );
      expect(f.graph.getRootIds()).toEqual(['a', 'b']);
    } finally {
      f.dispose();
    }
  },
);

describe('prepared placement oracle', () => {
  property.prop({
    placements: fc.array(
      fc.record({
        x: fc.integer({ min: -200, max: 200 }),
        y: fc.integer({ min: -200, max: 200 }),
        width: fc.integer({ min: 1, max: 50 }),
        height: fc.integer({ min: 1, max: 50 }),
      }),
      { minLength: 1, maxLength: 6 },
    ),
  })(
    'materializes the same native geometry and child order as legacy wrapping',
    ({ placements }) => {
      const left = fixture();
      const right = fixture();
      try {
        const ids = placements.map((placement, index) => {
          const node = createNode('rect', {
            transform: { ...placement, rotation: 0 },
          });
          node.id = `item-${index}`;
          left.graph.addNode(node);
          right.graph.addNode(node);
          return node.id;
        });
        const prepared = prepareWrapInContainer(left.graph, ids, 'frame');
        if (!prepared) throw new Error('Expected a native prepared wrap');
        prepared.materialize(prepared.container, new Map());
        const legacyId = wrapInContainer(right.graph, ids, 'frame');
        if (!legacyId) throw new Error('Expected a legacy wrap');
        expect(left.graph.getNode(prepared.container.id)?.components).toEqual(
          right.graph.getNode(legacyId)?.components,
        );
        expect(left.graph.getChildIds(prepared.container.id)).toEqual(
          right.graph.getChildIds(legacyId),
        );
        for (const id of ids) {
          expect(left.graph.getNode(id)?.components).toEqual(
            right.graph.getNode(id)?.components,
          );
        }
      } finally {
        left.dispose();
        right.dispose();
      }
    },
  );
});
