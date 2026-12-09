/**
 * A departure removed child by child costs each part only its own nodes: the
 * Flex islands around a removed node are not re-encoded or re-solved while the
 * container it left is departing. When the departure ends, whatever the parts
 * changed reaches the mirror, which then equals a fresh bulk of the scene.
 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
  type FlexLayout,
} from '@repo/engine/layout';
import { LocalScene, type SceneGraph } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import {
  HEADER_OFFSETS,
  HEADER_SIZE,
} from '../../../src/render-core/generated/deltaLayoutV2';
import { materializeSceneGeometry } from '../../../src/systems/SceneGeometryProjection';
import { createStagingHarness } from '../../core/arrivalStaging/_stagingHarness';
import { applyDeltaV2ToPool, DecodedPoolV2 } from './_deltaDecodeV2';

const column = (direction: FlexLayout['direction']): FlexLayout => ({
  ...DEFAULT_FLEX_LAYOUT,
  direction,
  sizing: { horizontal: 'fixed', vertical: 'hug' },
  padding: { top: 0, right: 0, bottom: 0, left: 0 },
  distribution: { mode: 'packed', gap: 4 },
});
const fill = {
  ...DEFAULT_FLEX_ITEM_LAYOUT,
  sizing: { horizontal: 'fill' as const, vertical: 'hug' as const },
};

/** A page column of Fill sections of Fill rows of cards; `rows` per section. */
function buildPage(graph: SceneGraph, sections: number, rows: number): void {
  const frame = (id: string, parentId: string | null, flex: boolean) =>
    graph.addNode(
      {
        ...createTestNode('frame', {
          transform: { width: 400, height: 40 },
          children: {
            clipContent: false,
            ...(flex
              ? {
                  flexLayout: column(
                    id.startsWith('row') ? 'horizontal' : 'vertical',
                  ),
                }
              : {}),
          },
          ...(parentId === null ? {} : { layoutChild: fill }),
        }),
        id,
      },
      parentId,
    );
  graph.batchUpdate(() => {
    frame('page', null, true);
    for (let s = 0; s < sections; s++) {
      frame(`section-${s}`, 'page', true);
      for (let r = 0; r < rows; r++) {
        frame(`row-${s}-${r}`, `section-${s}`, true);
        for (let c = 0; c < 3; c++)
          graph.addNode(
            {
              ...createTestNode('rect', {
                transform: { width: 30, height: 30 },
                layoutChild: DEFAULT_FLEX_ITEM_LAYOUT,
              }),
              id: `card-${s}-${r}-${c}`,
            },
            `row-${s}-${r}`,
          );
      }
    }
  });
  materializeSceneGeometry(graph, [...graph.getAllNodes().keys()]);
}

function recordCount(buffer: ArrayBuffer): number {
  return buffer.byteLength < HEADER_SIZE
    ? 0
    : new DataView(buffer).getUint32(HEADER_OFFSETS.count, true);
}

function setup(rows: number) {
  const graph = createStandaloneSceneGraph();
  buildPage(graph, 3, rows);
  const harness = createStagingHarness(graph, { threshold: 100_000 });
  const counts: number[] = [];
  const serialize = harness.serializer.serializeIncremental.bind(
    harness.serializer,
  );
  harness.serializer.serializeIncremental = (...args) => {
    const buffer = serialize(...args);
    counts.push(recordCount(buffer));
    return buffer;
  };
  return { graph, harness, counts };
}

function boxes(
  graph: SceneGraph,
  serializer: DeltaSerializerV2,
  pool: DecodedPoolV2,
) {
  return [...graph.getAllNodes().keys()].sort().map((id) => {
    const shape = pool.get(serializer.internedId(id)!);
    return `${id} ${shape?.x} ${shape?.y} ${shape?.w} ${shape?.h} ${shape?.visible}`;
  });
}

function expectBulkEquivalent(
  graph: SceneGraph,
  serializer: DeltaSerializerV2,
  pool: DecodedPoolV2,
): void {
  const fresh = new DeltaSerializerV2(graph, new LocalScene(graph));
  const expected = new DecodedPoolV2();
  try {
    applyDeltaV2ToPool(expected, fresh.serializeBulk());
    expect(boxes(graph, serializer, pool)).toEqual(
      boxes(graph, fresh, expected),
    );
  } finally {
    fresh.dispose();
  }
}

/** Remove section 1 row by row (cards, then the row) inside a departure. */
function departRows(
  graph: SceneGraph,
  harness: ReturnType<typeof createStagingHarness>,
  rows: number,
  counts: number[],
): number[] {
  const perPart: number[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < 3; c++) graph.removeNode(`card-1-${r}-${c}`);
    graph.removeNode(`row-1-${r}`);
    harness.frame();
    perPart.push(counts.at(-1)!);
  }
  return perPart;
}

describe('a departure removed child by child', () => {
  it('sends each part only its own removals, whatever the page around it holds', () => {
    const perPartAt = (rows: number) => {
      const { graph, harness, counts } = setup(rows);
      try {
        const departure = harness.staging.port.beginDeparture({
          pageId: 'page',
          rootIds: ['section-1'],
        });
        harness.frame();
        const perPart = departRows(graph, harness, rows, counts);
        departure.end();
        return perPart;
      } finally {
        harness.dispose();
        graph.destroy();
      }
    };
    // Four removals (three cards and their row) per part, at every page size.
    expect(new Set(perPartAt(4))).toEqual(new Set([4]));
    expect(new Set(perPartAt(16))).toEqual(new Set([4]));
  });

  it('places the survivors exactly as a fresh bulk once it ends', () => {
    const rows = 4;
    const { graph, harness, counts } = setup(rows);
    try {
      const departure = harness.staging.port.beginDeparture({
        pageId: 'page',
        rootIds: ['section-1'],
      });
      harness.frame();
      // Half of it goes; the writer stops there and the rest comes back.
      departRows(graph, harness, rows / 2, counts);
      departure.end();
      harness.frame();
      expectBulkEquivalent(graph, harness.serializer, harness.pool);
    } finally {
      harness.dispose();
      graph.destroy();
    }
  });

  it('reflows the page around the departed root once it is removed', () => {
    const rows = 4;
    const { graph, harness, counts } = setup(rows);
    try {
      const departure = harness.staging.port.beginDeparture({
        pageId: 'page',
        rootIds: ['section-1'],
      });
      harness.frame();
      departRows(graph, harness, rows, counts);
      graph.removeNode('section-1');
      harness.frame();
      departure.end();
      harness.frame();
      expectBulkEquivalent(graph, harness.serializer, harness.pool);
    } finally {
      harness.dispose();
      graph.destroy();
    }
  });

  it('reflows the siblings of a node removed outside any departure', () => {
    const { graph, harness } = setup(4);
    try {
      graph.removeNode('card-1-0-0');
      harness.frame();
      expectBulkEquivalent(graph, harness.serializer, harness.pool);
    } finally {
      harness.dispose();
      graph.destroy();
    }
  });
});
