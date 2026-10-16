import * as Y from 'yjs';
import fc from 'fast-check';
import { it } from '@fast-check/vitest';
import { expect } from 'vitest';
import {
  createNode,
  NODE_TYPE_DEFINITIONS,
  type BaseNode,
  type NodeType,
  type TransformComponent,
} from '@repo/engine/nodes';
import { SceneGraph } from '@repo/engine/scene';
import { inferCurrentLayoutFromBounds } from '@repo/engine/layout';
import {
  prepareWrapInContainer,
  type PreparedContainerWrap,
} from '@repo/engine/operations';
import {
  materializePreparedContainerWrap,
  SceneGeometryProjection,
} from '../../../src/systems/SceneGeometryProjection';

function fixture(
  rows: readonly { type: NodeType; transform: TransformComponent }[],
) {
  const doc = new Y.Doc();
  doc.clientID = 17;
  const origin = Symbol('wrap');
  const nodes = doc.getMap<Y.Map<unknown>>('nodes');
  const graph = new SceneGraph(doc, nodes, origin);
  rows.forEach((row, index) => {
    const node = createNode(row.type, { transform: row.transform });
    node.id = `child-${index}`;
    graph.addNode(node);
  });
  const ids = rows.map((_, index) => `child-${index}`);
  const prepare = (): PreparedContainerWrap => {
    const layout = inferCurrentLayoutFromBounds(
      ids.map((id) => graph.getNode(id)!.components.transform),
    );
    const prepared = prepareWrapInContainer(
      graph,
      ids,
      'frame',
      undefined,
      layout,
    );
    if (!prepared) throw new Error('Expected native wrap');
    return prepared;
  };
  const dispose = () => {
    graph.destroy();
    doc.destroy();
  };
  return { graph, doc, nodes, origin, ids, prepare, dispose };
}

const rows = fc.array(
  fc.record({
    type: fc.constantFrom<NodeType>(
      'rect',
      'ellipse',
      'path',
      'line',
      'polygon',
      'star',
      'image',
    ),
    transform: fc.record({
      x: fc.integer({ min: -2000, max: 2000 }),
      y: fc.integer({ min: -2000, max: 2000 }),
      width: fc.integer({ min: 0, max: 500 }),
      height: fc.integer({ min: 0, max: 500 }),
      rotation: fc.constantFrom(0, 45, -45, 90, 180, 270),
      flipHorizontal: fc.boolean(),
    }),
  }),
  { minLength: 1, maxLength: 30 },
);

it.prop([rows], { numRuns: 150 })(
  'one-shot root wrapping matches canonical geometry, hierarchy, CRDT clocks and one undo/redo',
  (input) => {
    const run = (fast: boolean) => {
      const f = fixture(input);
      const undo = new Y.UndoManager(f.nodes, {
        trackedOrigins: new Set([f.origin]),
        captureTimeout: 0,
      });
      try {
        const before = [...f.graph.getAllNodes()];
        const clock = () =>
          Y.decodeStateVector(Y.encodeStateVector(f.doc)).get(f.doc.clientID)!;
        const initialClock = clock();
        const prepared = f.prepare();
        if (!fast) prepared.project(); // Deliberately revoke private ownership; same canonical input.
        let publications = 0;
        const changed = (transaction: Y.Transaction) => {
          if (transaction.changed.size) publications++;
        };
        f.doc.on('afterTransaction', changed);
        const projection = materializePreparedContainerWrap(
          prepared,
          prepared.container,
          new SceneGeometryProjection({ textLayoutMetrics: null }),
        );
        f.doc.off('afterTransaction', changed);
        const alias = (node: BaseNode) => ({
          ...node,
          id: node.id === prepared.container.id ? '$frame' : node.id,
          parentId:
            node.parentId === prepared.container.id ? '$frame' : node.parentId,
        });
        const after = [...f.graph.getAllNodes()].map(([, node]) => alias(node));
        const output = {
          after,
          children: [...f.graph.getChildIds(prepared.container.id)],
          clockDelta: clock() - initialClock,
        };
        expect(projection.diagnostics).toEqual([]);
        if (fast) expect(projection.passes).toBe(1);
        expect(publications).toBe(1);
        expect(undo.undoStack).toHaveLength(1);
        undo.undo();
        expect([...f.graph.getAllNodes()]).toEqual(before);
        undo.redo();
        expect(
          [...f.graph.getAllNodes()].map(([, node]) => alias(node)),
        ).toEqual(after);
        return output;
      } finally {
        undo.destroy();
        f.dispose();
      }
    };
    expect(run(true)).toEqual(run(false));
  },
);

const simpleRows = [0, 1].map((index) => ({
  type: 'rect' as const,
  transform: { x: index * 30, y: 0, width: 20, height: 20, rotation: 0 },
}));

it('uses one pass only before the native prepared read escapes', () => {
  const f = fixture(simpleRows);
  try {
    const first = f.prepare();
    const projection = new SceneGeometryProjection();
    expect(
      SceneGeometryProjection.projectPreparedWrap(
        projection,
        first,
        first.container,
      )?.passes,
    ).toBe(1);
    expect(
      SceneGeometryProjection.projectPreparedWrap(
        projection,
        first,
        first.container,
      ),
    ).toBeUndefined();
    const exposed = f.prepare();
    exposed.project().getChildIds(exposed.container.id);
    expect(
      SceneGeometryProjection.projectPreparedWrap(
        projection,
        exposed,
        exposed.container,
      ),
    ).toBeUndefined();
  } finally {
    f.dispose();
  }
});

it.each([
  'text',
  'nested-frame',
  'layout-child',
  'constraints',
  'hidden',
  'nested-parent',
  'measurement-callback',
  'pass-cap',
] as const)('retains canonical projection for %s', (kind) => {
  const f = fixture(simpleRows);
  try {
    const id = f.ids[0]!;
    if (kind === 'text' || kind === 'nested-frame') {
      f.graph.removeNode(id);
      const node = createNode(kind === 'text' ? 'text' : 'frame');
      node.id = id;
      f.graph.addNode(node);
    }
    if (kind === 'hidden')
      f.graph.updateComponent(id, 'appearance', { visible: false });
    if (kind === 'constraints')
      f.graph.updateComponent(id, 'constraints', {
        horizontal: 'min',
        vertical: 'min',
      });
    if (kind === 'layout-child')
      f.graph.updateComponent(id, 'layoutChild', {
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        participation: 'flow',
        bounds: { horizontal: {}, vertical: {} },
      });
    if (kind === 'nested-parent') {
      const parent = createNode('frame');
      f.graph.addNode(parent);
      for (const child of f.ids) f.graph.moveNode(child, parent.id);
    }
    const prepared = f.prepare();
    const projection = new SceneGeometryProjection(
      kind === 'pass-cap'
        ? { maxPasses: 1 }
        : kind === 'measurement-callback'
          ? { getTextLayoutMetrics: () => null }
          : {},
    );
    expect(
      SceneGeometryProjection.projectPreparedWrap(
        projection,
        prepared,
        prepared.container,
      ),
    ).toBeUndefined();
  } finally {
    f.dispose();
  }
});

it('declines foreign appearance proxies and visible accessors on unpublished container drafts without executing them', () => {
  for (const mode of ['proxy', 'getter']) {
    const f = fixture(simpleRows);
    try {
      const prepared = f.prepare();
      const appearance = prepared.container.components.appearance;
      let probes = 0;
      if (mode === 'proxy')
        prepared.container.components.appearance = new Proxy(appearance, {
          get(target, key, receiver) {
            probes++;
            return Reflect.get(target, key, receiver);
          },
          getOwnPropertyDescriptor(target, key) {
            probes++;
            return Reflect.getOwnPropertyDescriptor(target, key);
          },
          getPrototypeOf(target) {
            probes++;
            return Reflect.getPrototypeOf(target);
          },
        });
      if (mode === 'getter')
        Object.defineProperty(appearance, 'visible', {
          get() {
            probes++;
            return true;
          },
          configurable: true,
        });
      probes = 0;
      expect(
        SceneGeometryProjection.projectPreparedWrap(
          new SceneGeometryProjection(),
          prepared,
          prepared.container,
        ),
      ).toBeUndefined();
      expect(probes).toBe(0);
    } finally {
      f.dispose();
    }
  }
});

it('blocks appearance replacement and visible accessors on current native snapshots', () => {
  const f = fixture(simpleRows);
  try {
    const node = f.graph.getNode(f.ids[0]!)!;
    const appearance = node.components.appearance;
    expect(
      Reflect.set(node.components, 'appearance', {
        ...appearance,
        visible: false,
      }),
    ).toBe(false);
    expect(
      Reflect.defineProperty(appearance, 'visible', { get: () => false }),
    ).toBe(false);
    expect(node.components.appearance).toBe(appearance);
    expect(appearance.visible).toBe(true);
  } finally {
    f.dispose();
  }
});

it('does not read unrelated appearance getters, and rejects replaced container bags before reflection', () => {
  const f = fixture(simpleRows);
  try {
    const prepared = f.prepare();
    let reads = 0;
    Object.defineProperty(prepared.container.components.appearance, 'opacity', {
      get() {
        reads++;
        return 0.4;
      },
    });
    expect(
      SceneGeometryProjection.projectPreparedWrap(
        new SceneGeometryProjection(),
        prepared,
        prepared.container,
      )?.passes,
    ).toBe(1);
    expect(reads).toBe(0);
    const foreign = f.prepare();
    foreign.container.components = new Proxy(foreign.container.components, {
      getPrototypeOf() {
        throw new Error('foreign reflection');
      },
      getOwnPropertyDescriptor() {
        throw new Error('foreign reflection');
      },
    });
    expect(
      SceneGeometryProjection.projectPreparedWrap(
        new SceneGeometryProjection(),
        foreign,
        foreign.container,
      ),
    ).toBeUndefined();
  } finally {
    f.dispose();
  }
});

it('accepts frozen inference and keeps non-frame preparations on the existing path', () => {
  const f = fixture(simpleRows);
  try {
    const layout = Object.freeze(
      inferCurrentLayoutFromBounds(simpleRows.map((row) => row.transform)),
    );
    Object.freeze(layout.sizing);
    const prepared = prepareWrapInContainer(
      f.graph,
      f.ids,
      'frame',
      undefined,
      layout,
    )!;
    expect(
      SceneGeometryProjection.projectPreparedWrap(
        new SceneGeometryProjection(),
        prepared,
        prepared.container,
      )?.passes,
    ).toBe(1);
    const group = prepareWrapInContainer(
      f.graph,
      f.ids,
      'group',
      undefined,
      layout,
    )!;
    expect(
      SceneGeometryProjection.projectPreparedWrap(
        new SceneGeometryProjection(),
        group,
        group.container,
      ),
    ).toBeUndefined();
  } finally {
    f.dispose();
  }
});

it.each(['iterator', 'foreign-bag', 'foreign-factory'] as const)(
  'declines %s stroke input without running foreign code',
  (kind) => {
    const f = fixture(simpleRows);
    const defaults = NODE_TYPE_DEFINITIONS.frame.defaults;
    const original = defaults.createComponents;
    let calls = 0;
    const foreign = new Proxy(
      { strokes: [] },
      {
        get() {
          calls++;
          throw new Error('foreign stroke get');
        },
        getOwnPropertyDescriptor() {
          calls++;
          throw new Error('foreign stroke reflection');
        },
        getPrototypeOf() {
          calls++;
          throw new Error('foreign stroke prototype');
        },
      },
    );
    try {
      if (kind === 'foreign-factory')
        defaults.createComponents = (context) => ({
          ...original(context),
          strokes: foreign,
        });
      const prepared = f.prepare();
      if (kind === 'foreign-bag')
        prepared.container.components.strokes = foreign;
      if (kind === 'iterator')
        Object.defineProperty(
          prepared.container.components.strokes!.strokes,
          Symbol.iterator,
          {
            get() {
              calls++;
              throw new Error('foreign iteration');
            },
          },
        );
      calls = 0;
      expect(
        SceneGeometryProjection.projectPreparedWrap(
          new SceneGeometryProjection(),
          prepared,
          prepared.container,
        ),
      ).toBeUndefined();
      expect(calls).toBe(0);
    } finally {
      defaults.createComponents = original;
      f.dispose();
    }
  },
);

it.each(['coercion', 'precision-getter'] as const)(
  'declines %s before normalizing twice',
  (kind) => {
    const f = fixture(simpleRows);
    const geometry = NODE_TYPE_DEFINITIONS.frame.geometry;
    const original = Object.getOwnPropertyDescriptor(
      geometry,
      'transformWritePrecision',
    )!;
    try {
      const prepared = f.prepare();
      let reads = 0;
      if (kind === 'coercion')
        Object.defineProperty(prepared.container.components.transform, 'x', {
          value: {
            valueOf() {
              reads++;
              return 12;
            },
          },
          enumerable: true,
        });
      else
        Object.defineProperty(geometry, 'transformWritePrecision', {
          configurable: true,
          get() {
            reads++;
            return 'rounded';
          },
        });
      expect(
        SceneGeometryProjection.projectPreparedWrap(
          new SceneGeometryProjection(),
          prepared,
          prepared.container,
        ),
      ).toBeUndefined();
      expect(reads).toBe(0);
      prepared.project();
      expect(reads).toBe(1);
    } finally {
      Object.defineProperty(geometry, 'transformWritePrecision', original);
      f.dispose();
    }
  },
);
