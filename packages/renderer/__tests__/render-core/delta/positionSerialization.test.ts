import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
  createTestComponentIndex,
} from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { drainNodeChanges } from '../../_nodeChanges';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import {
  DeltaSerializerV2,
  type CommittedPositionChanges,
} from '../../../src/render-core/delta/DeltaSerializerV2';
import { AssetRegistry } from '../../../src/render-core/channels/assetRegistry';
import {
  OPS,
  HEADER_SIZE,
  RECORD_TAG_V2_SIZE,
  POSITION_OFFSETS,
} from '../../../src/render-core/generated/deltaLayoutV2';
import {
  DecodedPoolV2,
  applyDeltaV2ToPool,
  dumpPoolJsonV2,
} from './_deltaDecodeV2';
import {
  encodeRecords,
  type RecordV2,
} from '../../../src/render-core/delta/encodeDeltaBuffer';
import { DeltaWireRegistry } from '../../../src/render-core/delta/deltaWireRegistry';
import * as RootMembershipWire from '../../../src/render-core/delta/deltaWireRegistry';
import { coreBlendMode } from '../../../src/render-core/delta/coreBlendWire';
const disposables: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposables.splice(0)) dispose();
});
function recordOps(buffer: ArrayBuffer, positionIds?: number[]) {
  const view = new DataView(buffer),
    result: number[] = [];
  let cursor = HEADER_SIZE;
  for (let i = 0; i < view.getUint32(6, true); i++) {
    const op = view.getUint8(cursor);
    result.push(op);
    if (positionIds && op === OPS.POSITION) {
      positionIds.push(
        view.getUint32(cursor + RECORD_TAG_V2_SIZE + POSITION_OFFSETS.id, true),
      );
    }
    cursor += RECORD_TAG_V2_SIZE + view.getUint32(cursor + 4, true);
  }
  expect(cursor).toBe(buffer.byteLength);
  return result;
}
function fixture(node = createTestNode('rect')) {
  const graph = createStandaloneSceneGraph(),
    local = new LocalScene(graph);
  graph.addNode(node);
  const baseline = new DeltaSerializerV2(graph, local),
    candidate = new DeltaSerializerV2(graph, local);
  disposables.push(() => {
    baseline.dispose();
    candidate.dispose();
  });
  baseline.serializeBulk();
  candidate.serializeBulk();
  graph.getRecentNodeChanges();
  function changes(): CommittedPositionChanges {
    return { ...drainNodeChanges(graph), tokens: false };
  }
  return { graph, local, node, baseline, candidate, changes };
}
describe('exact committed POSITION serialization', () => {
  it.each(['unacknowledged', 'canonical edit', 'tokens', 'structure'] as const)(
    'keeps full overlay updates after %s',
    (boundary) => {
      const f = fixture(createTestNode('frame'));
      const owner = f.local.forOwner('live-fit');
      owner.replaceOverride(f.node.id, { transform: { x: 10 } });
      f.candidate.serializeIncremental(new Set(), f.changes());
      owner.replaceOverride(f.node.id, { transform: { x: 20 } });
      if (boundary === 'canonical edit')
        f.graph.updateComponent(f.node.id, 'transform', { y: 30 });
      if (boundary === 'structure') owner.setHidden(f.node.id, true);
      const witness = f.changes();
      const guardedWitness =
        boundary === 'tokens' ? { ...witness, tokens: true } : witness;
      const delta = f.candidate.serializeIncremental(
        witness.nodes,
        boundary === 'unacknowledged' ? undefined : guardedWitness,
      );
      expect(recordOps(delta)).not.toContain(OPS.POSITION);
      expect(recordOps(delta).length).toBeGreaterThan(0);
    },
  );

  it('sends only root positions for an acknowledged overlay with unchanged content and topology', () => {
    const f = fixture(createTestNode('frame'));
    const owner = f.local.forOwner('live-fit');
    const reference = new DecodedPoolV2(),
      optimized = new DecodedPoolV2();
    applyDeltaV2ToPool(reference, f.baseline.serializeBulk());
    applyDeltaV2ToPool(optimized, f.candidate.serializeBulk());
    for (const x of [10, 20, -13.5]) {
      owner.replaceOverride(f.node.id, { transform: { x } });
      const witness = f.changes();
      const full = f.baseline.serializeIncremental(witness.nodes);
      const narrow = f.candidate.serializeIncremental(witness.nodes, witness);
      applyDeltaV2ToPool(reference, full);
      applyDeltaV2ToPool(optimized, narrow);
      expect(dumpPoolJsonV2(optimized)).toEqual(dumpPoolJsonV2(reference));
      expect(recordOps(narrow)).toEqual([x === 10 ? OPS.UPSERT : OPS.POSITION]);
    }
    owner.replaceOverride(f.node.id, {
      transform: { x: 35, width: f.node.components.transform.width + 5 },
    });
    const witness = f.changes();
    expect(
      recordOps(f.candidate.serializeIncremental(witness.nodes, witness)),
    ).toEqual([OPS.UPSERT]);
    owner.clear();
    expect(
      recordOps(f.candidate.serializeIncremental(new Set(), f.changes())),
    ).toContain(OPS.UPSERT);
  });

  it.each([
    [1, false],
    [2, false],
    [10000, false],
    [4000, true],
  ] as const)(
    'preserves complete decoded scene, root order and text receipts at %i roots, ordinary=%s',
    (size, ordinary) => {
      const f = fixture(
        ordinary ? { ...createTestNode('rect'), id: 'position-0' } : undefined,
      );
      const kinds = [
        'rect',
        'text',
        'image',
        'path',
        'line',
        'arrow',
        'ellipse',
        'frame',
        'section',
      ] as const;
      f.graph.batchUpdate(() => {
        for (let i = 1; i < size; i++) {
          const node = createTestNode(
            ordinary ? 'rect' : kinds[i % kinds.length]!,
          );
          if (ordinary) node.id = `position-${i}`;
          f.graph.addNode(node);
        }
      });
      const a = new DecodedPoolV2(),
        b = new DecodedPoolV2();
      applyDeltaV2ToPool(a, f.baseline.serializeBulk());
      applyDeltaV2ToPool(b, f.candidate.serializeBulk());
      const roots = [...b.childrenOf(0)];
      f.changes();
      const merge = vi.spyOn(RootMembershipWire, 'preserveReceiverRootOrder');
      try {
        // Fractional moves cross rect snapping; the ordinary rows retain the
        // original absolute 10/20 receiver regression and synthetic witness.
        for (const delta of ordinary ? [null] : [2.173, -3.211]) {
          const previous = f.graph.getNode(f.node.id)!.components.transform;
          f.graph.batchUpdate(() => {
            for (const id of f.graph.getRootIds()) {
              const t = f.graph.getNode(id)!.components.transform;
              f.graph.updateComponent(id, 'transform', {
                x: delta === null ? 10 : t.x + delta,
                y: delta === null ? 20 : t.y - delta,
              });
            }
          });
          const translated = f.graph.getNode(f.node.id)!.components.transform;
          expect(translated.x).not.toBe(previous.x);
          expect(translated.y).not.toBe(previous.y);
          const dirty = f.changes();
          const full = f.baseline.serializeIncremental(dirty.nodes);
          merge.mockClear();
          const hint = ordinary
            ? {
                nodes: dirty.nodes,
                nodeTouches: new Map(
                  [...dirty.nodes].map((id) => [
                    id,
                    new Set(['transform'] as const),
                  ]),
                ),
                transformPositionOnly: new Map(
                  [...dirty.nodes].map((id) => [id, true]),
                ),
              }
            : dirty;
          const position = f.candidate.serializeIncremental(dirty.nodes, hint);
          expect(recordOps(position)).toEqual(
            Array.from({ length: size }, () => OPS.POSITION),
          );
          expect(merge).not.toHaveBeenCalled();
          applyDeltaV2ToPool(a, full);
          applyDeltaV2ToPool(b, position);
          expect(dumpPoolJsonV2(b)).toBe(dumpPoolJsonV2(a));
          expect(b.childrenOf(0)).toEqual(roots);
          for (const node of f.graph.getAllNodes().values())
            if (ordinary) {
              expect(b.get(f.candidate.internedId(node.id)!)).toMatchObject({
                x: 10,
                y: 20,
                w: 100,
                h: 100,
              });
            } else if (node.type === 'text') {
              expect(f.candidate.expectedTextLayoutRevision(node.id)).toBe(
                f.baseline.expectedTextLayoutRevision(node.id),
              );
            }
        }
      } finally {
        merge.mockRestore();
        f.baseline.dispose();
        f.candidate.dispose();
        f.graph.destroy();
      }
    },
    60000,
  );
  it.each([
    'omission',
    'full',
    'token',
    'rotation',
    'appearance',
    'metadata',
    'recreated',
    'flex',
    'nested',
    'overlay',
    'prior-overlay',
  ])('falls back conservatively for %s', (control) => {
    const f = fixture();
    f.graph.updateComponent(f.node.id, 'transform', { x: 123 });
    if (control === 'rotation')
      f.graph.updateComponent(f.node.id, 'transform', { rotation: 20 });
    if (control === 'appearance')
      f.graph.updateComponent(f.node.id, 'appearance', { opacity: 0.5 });
    if (control === 'metadata')
      f.graph.updateNode(f.node.id, { name: 'renamed' });
    if (control === 'recreated') {
      f.graph.removeNode(f.node.id);
      f.graph.addNode(f.node);
      f.graph.updateComponent(f.node.id, 'transform', { x: 222 });
    }
    if (control === 'flex')
      f.graph.updateComponent(f.node.id, 'children', {
        flexLayout: DEFAULT_FLEX_LAYOUT,
      });
    if (control === 'nested') {
      const frame = createTestNode('frame');
      f.graph.addNode(frame);
      f.graph.moveNode(f.node.id, frame.id);
    }
    if (control === 'overlay' || control === 'prior-overlay') {
      const scope = f.local.forOwner('position-test');
      scope.overrideNode(f.node.id, { appearance: { opacity: 0.5 } });
      if (control === 'prior-overlay') {
        f.candidate.serializeIncremental();
        scope.clear();
      }
    }
    const dirty = f.changes();
    const hint =
      control === 'omission'
        ? undefined
        : control === 'full'
          ? { ...dirty, nodeTouches: new Map() }
          : control === 'token'
            ? { ...dirty, tokens: true }
            : dirty;
    expect(
      recordOps(f.candidate.serializeIncremental(dirty.nodes, hint)),
    ).not.toContain(OPS.POSITION);
  });
  it('does not reconcile unchanged hierarchy for an admitted root translation', () => {
    const f = fixture();
    const frame = createTestNode('frame');
    const child = createTestNode('rect');
    f.graph.addNode(frame);
    f.graph.addNode(child, frame.id);
    const expected = new DecodedPoolV2();
    const actual = new DecodedPoolV2();
    applyDeltaV2ToPool(expected, f.baseline.serializeBulk());
    applyDeltaV2ToPool(actual, f.candidate.serializeBulk());
    f.changes();
    f.graph.batchUpdate(() => {
      f.graph.updateComponent(f.node.id, 'transform', { x: 0.173 });
      f.graph.updateComponent(frame.id, 'transform', { y: -0.211 });
    });
    const dirty = f.changes();
    applyDeltaV2ToPool(expected, f.baseline.serializeIncremental(dirty.nodes));
    const roots = vi.spyOn(f.graph, 'getRootIds');
    const children = vi.spyOn(f.graph, 'getChildIds');
    try {
      const delta = f.candidate.serializeIncremental(dirty.nodes, dirty);
      expect(recordOps(delta)).toEqual([OPS.POSITION, OPS.POSITION]);
      expect(roots).not.toHaveBeenCalled();
      expect(children).not.toHaveBeenCalled();
      applyDeltaV2ToPool(actual, delta);
      expect(dumpPoolJsonV2(actual)).toBe(dumpPoolJsonV2(expected));
    } finally {
      roots.mockRestore();
      children.mockRestore();
      f.graph.destroy();
    }
  });

  it('keeps POSITION and reconciles each hierarchy change in successive mixed batches', () => {
    const f = fixture();
    disposables.push(() => f.graph.destroy());
    const frame = createTestNode('frame');
    const first = createTestNode('rect');
    const second = createTestNode('rect');
    const sibling = createTestNode('rect');
    f.graph.addNode(frame);
    f.graph.addNode(first, frame.id);
    f.graph.addNode(second, frame.id);
    f.graph.addNode(sibling);
    const expected = new DecodedPoolV2();
    const actual = new DecodedPoolV2();
    applyDeltaV2ToPool(expected, f.baseline.serializeBulk());
    applyDeltaV2ToPool(actual, f.candidate.serializeBulk());
    f.changes();

    const updates = {
      'root-order': () => f.graph.moveNode(sibling.id, null, 0),
      remove: () => f.graph.removeNode(first.id),
      insert: () => f.graph.addNode(createTestNode('rect'), frame.id, 0),
      'child-order': () => f.graph.moveNode(second.id, frame.id, 0),
      reparent: () => f.graph.moveNode(sibling.id, frame.id, 1),
    };
    for (const [change, mutate] of Object.entries(updates)) {
      f.graph.batchUpdate(() => {
        const { x, y } = f.graph.getNode(f.node.id)!.components.transform;
        f.graph.updateComponent(f.node.id, 'transform', {
          x: x + 12.375,
          y: y - 9.625,
        });
        mutate();
      });
      const dirty = f.changes();
      const full = f.baseline.serializeIncremental(dirty.nodes);
      const position = f.candidate.serializeIncremental(dirty.nodes, dirty);
      const positionIds: number[] = [];
      recordOps(position, positionIds);
      expect(positionIds, change).toEqual([f.candidate.internedId(f.node.id)]);
      applyDeltaV2ToPool(expected, full);
      applyDeltaV2ToPool(actual, position);
      expect(dumpPoolJsonV2(actual), change).toBe(dumpPoolJsonV2(expected));
    }
  });

  it('retains image asset references without section re-encoding', async () => {
    const graph = createStandaloneSceneGraph(),
      local = new LocalScene(graph);
    const image = createTestNode('image', {
      image: { src: 'retained-image', fit: 'cover' },
    });
    graph.addNode(image);
    const requested: string[] = [],
      assets = new AssetRegistry((src) => {
        requested.push(src);
        return Uint8Array.of(1, 2, 3);
      });
    const serializer = new DeltaSerializerV2(
      graph,
      local,
      undefined,
      undefined,
      assets,
    );
    disposables.push(() => {
      serializer.dispose();
      assets.dispose();
    });
    serializer.serializeBulk();
    graph.getRecentNodeChanges();
    graph.updateComponent(image.id, 'transform', { x: 0.123 });
    const hint: CommittedPositionChanges = drainNodeChanges(graph);
    expect(
      recordOps(serializer.serializeIncremental(hint.nodes, hint)),
    ).toEqual([OPS.POSITION]);
    expect(await serializer.awaitReferencedAssets()).toBe(true);
    expect(requested).toEqual(['retained-image']);
  });
});

describe('POSITION batch layout work', () => {
  it.each([1, 2, 400])(
    'does not resolve unchanged parent geometry for %s root positions',
    (size) => {
      const graph = createStandaloneSceneGraph();
      const local = new LocalScene(graph);
      const registry = new DeltaWireRegistry();
      disposables.push(() => {
        registry.dispose();
        local.clearAll();
        graph.destroy();
      });
      const records: RecordV2[] = [];
      graph.batchUpdate(() => {
        for (let i = 0; i < size; i++) {
          const node = createTestNode(i % 2 === 0 ? 'rect' : 'frame');
          graph.addNode(node);
          if (node.type === 'frame')
            graph.addNode(createTestNode('rect'), node.id);
          registry.intern(node.id);
          records.push({ op: OPS.POSITION, node, parentId: null });
        }
      });
      const parents = vi.spyOn(local, 'getEffectiveParentId');
      try {
        const buffer = encodeRecords(records, 0, {
          registry,
          graph,
          coreBlendMode,
          effectiveScene: local,
        });
        expect(recordOps(buffer)).toEqual(
          Array.from({ length: size }, () => OPS.POSITION),
        );
        expect(parents).not.toHaveBeenCalled();
      } finally {
        parents.mockRestore();
      }
    },
  );

  it('preserves duplicate record order and the final float32 bits', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const registry = new DeltaWireRegistry();
    disposables.push(() => {
      registry.dispose();
      local.clearAll();
      graph.destroy();
    });
    const node = createTestNode('rect');
    graph.addNode(node);
    registry.intern(node.id);

    for (const [label, x] of [
      ['negative zero', -0],
      ['fractional', 0.137],
      ['NaN', NaN],
      ['positive infinity', Infinity],
      ['negative infinity', -Infinity],
    ] as const) {
      const final = {
        ...node,
        components: {
          ...node.components,
          transform: { ...node.components.transform, x, y: -x },
        },
      };
      const records: RecordV2[] = [
        { op: OPS.POSITION, node, parentId: null },
        { op: OPS.REORDER, parent: 0, childIds: [] },
        { op: OPS.REMOVE, removeId: 19 },
        { op: OPS.POSITION, node: final, parentId: null },
      ];
      const buffer = encodeRecords(records, 0, {
        registry,
        graph,
        coreBlendMode,
        effectiveScene: local,
      });
      expect(recordOps(buffer)).toEqual([
        OPS.POSITION,
        OPS.REORDER,
        OPS.REMOVE,
        OPS.POSITION,
      ]);
      // The wire has one zero (`setWireF32`): -0 is written as +0.
      const expected = new DataView(new ArrayBuffer(8));
      expected.setFloat32(0, x + 0, true);
      expected.setFloat32(4, -x + 0, true);
      const view = new DataView(buffer);
      for (
        let cursor = HEADER_SIZE;
        cursor < buffer.byteLength;
        cursor += RECORD_TAG_V2_SIZE + view.getUint32(cursor + 4, true)
      ) {
        if (view.getUint8(cursor) !== OPS.POSITION) continue;
        const body = cursor + RECORD_TAG_V2_SIZE;
        expect(view.getUint32(body + POSITION_OFFSETS.x, true), label).toBe(
          expected.getUint32(0, true),
        );
        expect(view.getUint32(body + POSITION_OFFSETS.y, true), label).toBe(
          expected.getUint32(4, true),
        );
      }
      expect(records[0]).toEqual({ op: OPS.POSITION, node, parentId: null });
    }
  });

  it('still resolves a mixed UPSERT and POSITION batch against effective parents', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const registry = new DeltaWireRegistry();
    disposables.push(() => {
      registry.dispose();
      local.clearAll();
      graph.destroy();
    });
    const node = createTestNode('rect');
    const other = createTestNode('rect');
    graph.addNode(node);
    graph.addNode(other);
    registry.intern(node.id);
    registry.intern(other.id);
    const parents = vi.spyOn(local, 'getEffectiveParentId');
    try {
      const buffer = encodeRecords(
        [
          { op: OPS.POSITION, node, parentId: null },
          { op: OPS.UPSERT, node: other, parentId: null },
        ],
        0,
        { registry, graph, coreBlendMode, effectiveScene: local },
      );
      expect(recordOps(buffer)).toEqual([OPS.POSITION, OPS.UPSERT]);
      expect(parents).toHaveBeenCalledWith(node.id);
      expect(parents).toHaveBeenCalledWith(other.id);
    } finally {
      parents.mockRestore();
    }
  });
});

describe('POSITION projection boundaries', () => {
  it('does not let an inactive foreign duplicate replace an active position', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const registry = new DeltaWireRegistry();
    disposables.push(() => {
      registry.dispose();
      local.clearAll();
      graph.destroy();
    });
    const node = createTestNode('rect', { transform: { x: 13, y: -22 } });
    graph.addNode(node);
    registry.intern(node.id);
    const foreign = {
      ...node,
      components: {
        ...node.components,
        transform: { ...node.components.transform, x: 900, y: 901 },
      },
    };
    const buffer = encodeRecords(
      [
        { op: OPS.POSITION, node, parentId: null },
        {
          op: OPS.UPSERT,
          node: foreign,
          parentId: null,
          sourcePageId: 'foreign',
        },
      ],
      0,
      {
        registry,
        graph,
        coreBlendMode,
        effectiveScene: local,
        instanceResolution: {
          pageId: 'active',
          components: createTestComponentIndex(graph, 'active'),
        },
      },
    );
    const view = new DataView(buffer);
    const body = HEADER_SIZE + RECORD_TAG_V2_SIZE;
    expect(recordOps(buffer)).toEqual([OPS.POSITION, OPS.UPSERT]);
    expect(view.getFloat32(body + POSITION_OFFSETS.x, true)).toBe(
      Math.fround(13),
    );
    expect(view.getFloat32(body + POSITION_OFFSETS.y, true)).toBe(
      Math.fround(-22),
    );
  });

  it.each(['instance', 'flex'] as const)(
    'keeps layout resolution for an unsafe %s POSITION',
    (kind) => {
      const graph = createStandaloneSceneGraph();
      const local = new LocalScene(graph);
      const registry = new DeltaWireRegistry();
      disposables.push(() => {
        registry.dispose();
        local.clearAll();
        graph.destroy();
      });
      const set = createTestNode('frame', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      });
      const variant = {
        ...createTestNode('frame', { componentVariant: { coordinates: {} } }),
        id: 'variant',
      };
      graph.addNode(set);
      graph.addNode(variant, set.id);
      const node = createTestNode(
        'frame',
        kind === 'instance'
          ? {
              instance: { componentSetId: set.id, variantId: variant.id },
              instanceOverrides: { properties: [] },
            }
          : {
              children: { clipContent: false, flexLayout: DEFAULT_FLEX_LAYOUT },
            },
      );
      graph.addNode(node);
      const child = createTestNode('rect');
      if (kind === 'flex') graph.addNode(child, node.id);
      registry.intern(node.id);
      const components = createTestComponentIndex(graph, 'page');
      const resolve = vi.spyOn(components, 'resolveComponentSet');
      const parents = vi.spyOn(local, 'getEffectiveParentId');
      try {
        const buffer = encodeRecords(
          [{ op: OPS.POSITION, node: graph.getNode(node.id)!, parentId: null }],
          0,
          {
            registry,
            graph,
            coreBlendMode,
            effectiveScene: local,
            instanceResolution: { pageId: 'page', components },
          },
        );
        expect(recordOps(buffer)).toEqual([OPS.POSITION]);
        expect(parents).toHaveBeenCalledWith(node.id);
        if (kind === 'instance') expect(resolve).toHaveBeenCalled();
        else expect(parents).toHaveBeenCalledWith(child.id);
      } finally {
        parents.mockRestore();
        resolve.mockRestore();
      }
    },
  );
});
