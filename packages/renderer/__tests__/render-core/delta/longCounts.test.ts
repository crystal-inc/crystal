import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createNode,
  type PathComponent,
  type PathVertex,
} from '@repo/engine/nodes';
import type { Fill } from '@repo/paint';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import { DeltaWireRegistry } from '../../../src/render-core/delta/deltaWireRegistry';
import {
  encodeBaseSections,
  measureBaseSections,
} from '../../../src/render-core/delta/encodeBaseSections';
import {
  encodePath,
  encodePoints,
  encodeText,
  measurePath,
  measurePoints,
  measureText,
  type FlatTextDoc,
  type FlatTextSpan,
} from '../../../src/render-core/delta/encodeSections';
import {
  LONG_COUNT,
  TEXT_CONTAINER_HEADER_SIZE,
  TEXT_CONTAINER_OFFSETS,
  TEXT_PARAGRAPH_HEADER_SIZE,
  TEXT_PARAGRAPH_OFFSETS,
} from '../../../src/render-core/generated/deltaLayoutV2';
import { DecodedPoolV2, applyDeltaV2ToPool } from './_deltaDecodeV2';

// Lists that outgrow a u16. The reader's side pins the same bytes in
// `apply_delta_v2/tests/long_counts.rs`.

const corner = (x: number): PathVertex => ({
  x,
  y: 1,
  handleIn: null,
  handleOut: null,
  vertexType: 'straight',
});
const path = (subPaths: PathComponent['subPaths']): PathComponent => ({
  fillRule: 'nonzero',
  subPaths,
});
const list = <T>(count: number, item: (i: number) => T) =>
  Array.from({ length: count }, (_, i) => item(i));

const span: FlatTextSpan = {
  fontId: 1,
  pmStart: 0,
  text: 'a',
  fontSize: 16,
  fontWeight: 400,
  fills: [],
  letterSpacing: 0,
  letterSpacingUnit: 'px',
  lineHeight: 0,
  lineHeightUnit: 'auto',
  fontStyle: 'normal',
  textCase: 'none',
  textDecoration: 'none',
  decorationStyle: null,
  decorationColor: null,
  decorationThickness: null,
  decorationOffset: null,
};
const text = (paragraphs: number, spans: number): FlatTextDoc => ({
  autoResize: 'auto-height',
  verticalAlign: 'top',
  textTruncation: 'none',
  maxLines: null,
  paragraphs: list(paragraphs, () => ({
    textAlign: 'left' as const,
    listStyle: 'none' as const,
    paragraphSpacing: 0,
    paragraphIndent: 0,
    listLevel: 0,
    spans: list(spans, () => span),
  })),
});

/** The bytes a writer leaves, checked against what it measured. */
function written(
  size: number,
  write: (view: DataView) => number,
): DataView<ArrayBuffer> {
  const view = new DataView(new ArrayBuffer(size));
  expect(write(view)).toBe(size);
  return view;
}

describe('a list that outgrows a u16', () => {
  // Where each count is, where its header ends, and the bytes one item takes.
  const kinds = {
    'points of a line': {
      field: 0,
      headerEnd: 4,
      bytes: (count: number) => {
        const points = {
          points: list(count, (i): [number, number] => [i, 2]),
        };
        return written(measurePoints(points), (view) =>
          encodePoints(view, 0, points, undefined),
        );
      },
    },
    'outlines of a path': {
      field: 2,
      headerEnd: 4,
      bytes: (count: number) => {
        const outlines = path(
          list(count, (i) => ({ closed: true, vertices: [corner(i)] })),
        );
        return written(measurePath(outlines), (view) =>
          encodePath(view, 0, outlines),
        );
      },
    },
    'vertices of an outline': {
      field: 6,
      headerEnd: 8,
      bytes: (count: number) => {
        const outline = path([{ closed: true, vertices: list(count, corner) }]);
        return written(measurePath(outline), (view) =>
          encodePath(view, 0, outline),
        );
      },
    },
    'paragraphs of a text': {
      field: TEXT_CONTAINER_OFFSETS.paragraphCount,
      headerEnd: TEXT_CONTAINER_HEADER_SIZE,
      bytes: (count: number) => {
        const doc = text(count, 1);
        return written(measureText(doc), (view) => encodeText(view, 0, doc));
      },
    },
    'spans of a paragraph': {
      field: TEXT_CONTAINER_HEADER_SIZE + TEXT_PARAGRAPH_OFFSETS.spanCount,
      headerEnd: TEXT_CONTAINER_HEADER_SIZE + TEXT_PARAGRAPH_HEADER_SIZE,
      bytes: (count: number) => {
        const doc = text(1, count);
        return written(measureText(doc), (view) => encodeText(view, 0, doc));
      },
    },
  };

  it.each(Object.entries(kinds))(
    'puts its count after the header, and only then: %s',
    (_, { field, headerEnd, bytes }) => {
      const sizeOfOne = bytes(2).byteLength - bytes(1).byteLength;
      const headers = bytes(1).byteLength - sizeOfOne;

      const most = bytes(LONG_COUNT - 1);
      expect(most.getUint16(field, true)).toBe(LONG_COUNT - 1);
      expect(most.byteLength).toBe(headers + (LONG_COUNT - 1) * sizeOfOne);

      for (const count of [LONG_COUNT, 70_000]) {
        const long = bytes(count);
        expect(long.getUint16(field, true)).toBe(LONG_COUNT);
        expect(long.getUint32(headerEnd, true)).toBe(count);
        expect(long.byteLength).toBe(headers + 4 + count * sizeOfOne);
      }
    },
  );
});

describe('a page with a layer that outgrows a u16', () => {
  it.each([
    [
      'one outline of 70,000 points',
      createNode('path', {
        path: path([{ closed: true, vertices: list(70_000, corner) }]),
      }),
    ],
    [
      'one path of 70,000 outlines',
      createNode('path', {
        path: path(
          list(70_000, (i) => ({
            closed: true,
            vertices: [corner(i), corner(i + 1)],
          })),
        ),
      }),
    ],
    [
      'one line of 70,000 points',
      createNode('line', {
        points: { points: list(70_000, (i): [number, number] => [i, 0]) },
      }),
    ],
  ])('is written whole, with the layer after it: %s', (_, layer) => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(layer);
    graph.addNode(createNode('rect', { transform: { x: 7 } }));
    const serializer = new DeltaSerializerV2(graph, new LocalScene(graph));
    const pool = new DecodedPoolV2();
    applyDeltaV2ToPool(pool, serializer.serializeBulk());
    const [long, neighbour] = pool.childrenOf(0).map((id) => pool.get(id));
    const counts = [
      long!.points?.points.length,
      long!.path?.subPaths.length,
      long!.path?.subPaths[0]!.vertices.length,
    ];
    expect(counts).toContain(70_000);
    expect(neighbour!.x).toBe(7);
    serializer.dispose();
  });
});

describe('a list of a layer past its u16 count', () => {
  afterEach(() => vi.restoreAllMocks());

  it('loses what is past it, says so once, and leaves the rest of the layer', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const registry = new DeltaWireRegistry();
    const fill: Fill = {
      visible: true,
      opacity: 1,
      blendMode: 'normal',
      paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
    };
    const bytes = (count: number) => {
      const sections = {
        mask: 0,
        fills: list(count, () => fill),
        points: { points: [[1, 2] as [number, number]] },
      };
      return written(measureBaseSections(sections, registry), (view) =>
        encodeBaseSections(view, 0, sections, registry),
      );
    };
    const most = Buffer.from(bytes(0xffff).buffer);
    expect(warn).not.toHaveBeenCalled();
    expect(Buffer.from(bytes(0xffff + 3).buffer).equals(most)).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
