/**
 * Property-based coverage of the delta WRITER: a bulk buffer faithfully encodes
 * an arbitrary rect/frame graph.
 *
 * Invariant — for any forest of rect/frame nodes (random transforms, fills,
 * parents): `serializeBulk()` → decode the bytes (the TS mirror of the Rust
 * reader) yields a pool that equals a direct dump of the graph's rect/frame
 * nodes (interned ids, packed fills, f32 bits, parent links). This is the
 * property-level companion to the committed cross-language fixtures: the
 * fixtures pin specific scenes, the property covers the space.
 *
 * We use vanilla `fc.assert(fc.property(...))` (not `@fast-check/vitest`
 * `it.prop`) deliberately — that package pins `vitest ^4` while this workspace
 * runs vitest 3.x, so importing it throws at module-eval time. This matches the
 * existing `node-sync.invariants.test.ts` in this package.
 */

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';

import type { BaseNode } from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';

import { DeltaSerializer } from '../../../src/render-core/DeltaSerializer';
import {
  DecodedPool,
  applyDeltaToPool,
  dumpPoolJson,
  f32Bits,
  type DecodedShape,
} from '../_deltaDecode';
import { nodeForestArb, buildGraphFromForest } from './_arbitraries';

/**
 * Pack a node's first visible solid fill into the writer's 0xRRGGBBAA u32 —
 * the SAME math as `DeltaSerializer.packFillRgba`. Re-stated here so the
 * "direct dump" is an INDEPENDENT computation of the expected bytes (otherwise
 * the test would just be `decode(encode(x)) === decode(encode(x))`).
 */
function packFill(node: BaseNode): number {
  const fills = node.components.fills?.fills ?? [];
  const fill = fills.find((f) => f.visible && f.paint.type === 'solid');
  if (fill === undefined || fill.paint.type !== 'solid') return 0;
  const { color } = fill.paint;
  const clampByte = (n: number): number => Math.max(0, Math.min(255, Math.round(n * 255)));
  const r = clampByte(color.r);
  const g = clampByte(color.g);
  const b = clampByte(color.b);
  const a = clampByte(color.a * fill.opacity);
  return ((r << 24) | (g << 16) | (b << 8) | a) >>> 0;
}

function normalizeCorner(node: BaseNode): [number, number, number, number] {
  const corner = node.components.cornerRadius;
  if (corner === undefined) return [0, 0, 0, 0];
  const cr = corner.cornerRadius;
  if (typeof cr === 'number') return [cr, cr, cr, cr];
  return [cr[0], cr[1], cr[2], cr[3]];
}

/**
 * Build the expected pool directly from the graph, using the serializer's
 * intern mapping for ids. Independent of the decoder path.
 */
function directDump(graph: SceneGraph, serializer: DeltaSerializer): string {
  const pool = new DecodedPool();
  const visit = (id: string): void => {
    const node = graph.getNode(id);
    if (node === undefined) return;
    const internId = serializer.internedId(node.id);
    // Every rect/frame node MUST have been interned by the bulk pass.
    if (internId === undefined) throw new Error(`node ${node.id} not interned`);
    const parentIntern =
      node.parentId !== null ? serializer.internedId(node.parentId) : 0;
    const t = node.components.transform;
    const a = node.components.appearance;
    const shape: DecodedShape = {
      id: internId,
      parent: parentIntern ?? 0,
      kind: node.type,
      x: t.x,
      y: t.y,
      w: t.width,
      h: t.height,
      rotation: t.rotation,
      opacity: a.opacity,
      visible: a.visible,
      clipContent: node.components.children?.clipContent ?? false,
      fillRgba: packFill(node),
      cornerRadius: normalizeCorner(node),
    };
    pool.upsert(shape);
    for (const childId of graph.getChildIds(id)) visit(childId);
  };
  for (const rootId of graph.getRootIds()) visit(rootId);
  return dumpPoolJson(pool);
}

describe('delta invariants (cross-language)', () => {
  it('bulk faithfully encodes an arbitrary rect/frame graph', () => {
    fc.assert(
      fc.property(nodeForestArb, (forest) => {
        const graph = buildGraphFromForest(forest);

        const serializer = new DeltaSerializer(graph);
        const buf = serializer.serializeBulk();

        // Decode the bytes (mirror of the Rust reader).
        const decoded = new DecodedPool();
        applyDeltaToPool(decoded, buf);
        const decodedJson = dumpPoolJson(decoded);

        // Direct dump of the graph (independent expected value).
        const expectedJson = directDump(graph, serializer);

        expect(decodedJson).toBe(expectedJson);
      }),
      { numRuns: 200 },
    );
  });

  it('every f32 field round-trips bit-exact through the buffer', () => {
    fc.assert(
      fc.property(nodeForestArb, (forest) => {
        const graph = buildGraphFromForest(forest);
        const serializer = new DeltaSerializer(graph);
        const buf = serializer.serializeBulk();
        const decoded = new DecodedPool();
        applyDeltaToPool(decoded, buf);

        for (const id of decoded.sortedIds()) {
          const shape = decoded.get(id) as DecodedShape;
          // Re-encoding each decoded float to bits must be stable (idempotent),
          // i.e. the value already lives on the f32 lattice.
          for (const v of [
            shape.x,
            shape.y,
            shape.w,
            shape.h,
            shape.rotation,
            shape.opacity,
            ...shape.cornerRadius,
          ]) {
            expect(f32Bits(v)).toBe(f32Bits(Math.fround(v)));
          }
        }
      }),
      { numRuns: 100 },
    );
  });
});
