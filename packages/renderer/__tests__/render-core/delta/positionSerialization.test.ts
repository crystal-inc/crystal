import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
  createTestComponentIndex,
} from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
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
import { coreBlendMode } from '../../../src/render-core/delta/coreBlendWire';
const disposables: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposables.splice(0)) dispose();
});
function recordOps(buffer: ArrayBuffer) {
  const view = new DataView(buffer),
    result: number[] = [];
  for (let cursor = HEADER_SIZE; cursor < buffer.byteLength; ) {
    result.push(view.getUint8(cursor));
    cursor += RECORD_TAG_V2_SIZE + view.getUint32(cursor + 4, true);
  }
  return result;
}
function fixture() {
  const graph = createStandaloneSceneGraph(),
    local = new LocalScene(graph);
  const node = createTestNode('rect');
  graph.addNode(node);
  const baseline = new DeltaSerializerV2(graph, local),
    candidate = new DeltaSerializerV2(graph, local);
  disposables.push(() => {
    baseline.dispose();
    candidate.dispose();
  });
  baseline.serializeBulk();
  candidate.serializeBulk();
  graph.getRecentTouchedComponents();
  graph.getRecentTransformPositionOnly();
  graph.getRecentChangedNodeIds();
  function changes(): CommittedPositionChanges {
    const nodeTouches = graph.getRecentTouchedComponents(),
      transformPositionOnly = graph.getRecentTransformPositionOnly();
    return {
      nodes: new Set(graph.getRecentChangedNodeIds()),
      nodeTouches,
      transformPositionOnly,
      tokens: false,
    };
  }
  return { graph, local, node, baseline, candidate, changes };
}
describe('exact committed POSITION serialization', () => {
  it.each([1, 2, 400, 6400, 10000])(
    'preserves complete decoded scene and text receipts at %s roots',
    (size) => {
      const f = fixture();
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
        for (let i = 1; i < size; i++)
          f.graph.addNode(createTestNode(kinds[i % kinds.length]!));
      });
      const a = new DecodedPoolV2(),
        b = new DecodedPoolV2();
      applyDeltaV2ToPool(a, f.baseline.serializeBulk());
      applyDeltaV2ToPool(b, f.candidate.serializeBulk());
      f.changes();
      // Rect creation/writes snap fractional geometry. Moves must also cross
      // that boundary; otherwise full-vs-POSITION could compare no-op positions.
      for (const delta of [2.173, -3.211]) {
        const previous = f.graph.getNode(f.node.id)!.components.transform;
        f.graph.batchUpdate(() => {
          for (const id of f.graph.getRootIds()) {
            const t = f.graph.getNode(id)!.components.transform;
            f.graph.updateComponent(id, 'transform', {
              x: t.x + delta,
              y: t.y - delta,
            });
          }
        });
        const translated = f.graph.getNode(f.node.id)!.components.transform;
        expect(translated.x).not.toBe(previous.x);
        expect(translated.y).not.toBe(previous.y);
        const dirty = f.changes();
        const full = f.baseline.serializeIncremental(dirty.nodes),
          position = f.candidate.serializeIncremental(dirty.nodes, dirty);
        expect(recordOps(position).every((op) => op === OPS.POSITION)).toBe(
          true,
        );
        applyDeltaV2ToPool(a, full);
        applyDeltaV2ToPool(b, position);
        expect(dumpPoolJsonV2(b)).toBe(dumpPoolJsonV2(a));
        for (const node of f.graph.getAllNodes().values())
          if (node.type === 'text') {
            expect(f.candidate.expectedTextLayoutRevision(node.id)).toBe(
              f.baseline.expectedTextLayoutRevision(node.id),
            );
          }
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

  it.each([
    'root-order',
    'child-order',
    'insert',
    'remove',
    'reparent',
  ] as const)(
    'still reconciles %s beside an admitted translation in the same batch',
    (control) => {
      const f = fixture();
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
      f.graph.batchUpdate(() => {
        f.graph.updateComponent(f.node.id, 'transform', {
          x: 12.375,
          y: -9.625,
        });
        switch (control) {
          case 'root-order':
            f.graph.moveNode(sibling.id, null, 0);
            break;
          case 'child-order':
            f.graph.moveNode(second.id, frame.id, 0);
            break;
          case 'insert':
            f.graph.addNode(createTestNode('rect'), frame.id, 0);
            break;
          case 'remove':
            f.graph.removeNode(first.id);
            break;
          case 'reparent':
            f.graph.moveNode(sibling.id, frame.id, 1);
            break;
        }
      });
      const dirty = f.changes();
      const full = f.baseline.serializeIncremental(dirty.nodes);
      const position = f.candidate.serializeIncremental(dirty.nodes, dirty);
      expect(recordOps(position)).toContain(OPS.POSITION);
      applyDeltaV2ToPool(expected, full);
      applyDeltaV2ToPool(actual, position);
      expect(dumpPoolJsonV2(actual)).toBe(dumpPoolJsonV2(expected));
      f.graph.destroy();
    },
  );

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
    graph.getRecentTouchedComponents();
    graph.getRecentTransformPositionOnly();
    graph.getRecentChangedNodeIds();
    graph.updateComponent(image.id, 'transform', { x: 0.123 });
    const hint: CommittedPositionChanges = {
      nodes: new Set([image.id]),
      nodeTouches: graph.getRecentTouchedComponents(),
      transformPositionOnly: graph.getRecentTransformPositionOnly(),
    };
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

  it.each([-0, 0.137, NaN, Infinity, -Infinity])(
    'preserves duplicate record order and final float32 position for %s',
    (x) => {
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
      const expected = new DataView(new ArrayBuffer(8));
      expected.setFloat32(0, x, true);
      expected.setFloat32(4, -x, true);
      const view = new DataView(buffer);
      for (
        let cursor = HEADER_SIZE;
        cursor < buffer.byteLength;
        cursor += RECORD_TAG_V2_SIZE + view.getUint32(cursor + 4, true)
      ) {
        if (view.getUint8(cursor) !== OPS.POSITION) continue;
        const body = cursor + RECORD_TAG_V2_SIZE;
        expect(view.getUint32(body + POSITION_OFFSETS.x, true)).toBe(
          expected.getUint32(0, true),
        );
        expect(view.getUint32(body + POSITION_OFFSETS.y, true)).toBe(
          expected.getUint32(4, true),
        );
      }
      expect(records[0]).toEqual({ op: OPS.POSITION, node, parentId: null });
    },
  );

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
