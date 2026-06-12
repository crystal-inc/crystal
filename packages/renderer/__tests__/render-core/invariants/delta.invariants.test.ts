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
import type { Effect, Fill, Paint, RGBA, Stroke } from '@repo/paint';

import { DeltaSerializer } from '../../../src/render-core/DeltaSerializer';
import { DeltaSerializerV2 } from '../../../src/render-core/DeltaSerializerV2';
import {
  BLEND_MODES,
  EFFECT_TYPES,
  KINDS_V2,
  PAINT_TYPES,
} from '../../../src/render-core/generated/deltaLayoutV2';
import {
  STROKE_POSITIONS,
  ARROWHEADS,
  VERTEX_TYPES,
  FILL_RULES,
  IMAGE_FITS,
} from '../../../src/render-core/encodeSections';
import {
  DecodedPool,
  applyDeltaToPool,
  dumpPoolJson,
  f32Bits,
  type DecodedShape,
} from '../_deltaDecode';
import {
  DecodedPoolV2,
  applyDeltaV2ToPool,
  dumpPoolJsonV2,
  type DecodedFillV2,
  type DecodedPaintV2,
  type DecodedShapeV2,
} from '../_deltaDecodeV2';
import {
  nodeForestArb,
  buildGraphFromForest,
  nodeForestV2Arb,
  buildGraphFromForestV2,
} from './_arbitraries';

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

// ---------------------------------------------------------------------------
// v2 direct dump — an INDEPENDENT graph → canonical-dump computation
// ---------------------------------------------------------------------------

/** Independent restatement of the writer's straight-alpha 0xRRGGBBAA packer. */
function packRgba(color: RGBA): number {
  const clampByte = (n: number): number => Math.max(0, Math.min(255, Math.round(n * 255)));
  return (
    ((clampByte(color.r) << 24) |
      (clampByte(color.g) << 16) |
      (clampByte(color.b) << 8) |
      clampByte(color.a)) >>>
    0
  );
}

function paintToDecoded(paint: Paint): DecodedPaintV2 {
  switch (paint.type) {
    case 'solid':
      return { type: PAINT_TYPES.solid, rgba: packRgba(paint.color) };
    case 'linear-gradient':
      return {
        type: PAINT_TYPES.linear,
        stops: paint.stops.map((s) => ({ position: s.position, rgba: packRgba(s.color) })),
        angle: paint.angle,
      };
    case 'angular-gradient':
      return {
        type: PAINT_TYPES.angular,
        stops: paint.stops.map((s) => ({ position: s.position, rgba: packRgba(s.color) })),
        center: [paint.center.x, paint.center.y],
        angle: paint.angle,
      };
    case 'radial-gradient':
    case 'diamond-gradient':
      return {
        type: paint.type === 'radial-gradient' ? PAINT_TYPES.radial : PAINT_TYPES.diamond,
        stops: paint.stops.map((s) => ({ position: s.position, rgba: packRgba(s.color) })),
        center: [paint.center.x, paint.center.y],
        radius: [paint.radius.x, paint.radius.y],
      };
  }
}

function fillToDecoded(fill: Fill): DecodedFillV2 {
  return {
    visible: fill.visible,
    blendMode: BLEND_MODES[fill.blendMode ?? 'normal'],
    opacity: fill.opacity,
    paint: paintToDecoded(fill.paint),
  };
}

function strokeToDecoded(stroke: Stroke) {
  return {
    visible: stroke.visible,
    blendMode: BLEND_MODES[stroke.blendMode ?? 'normal'],
    position: STROKE_POSITIONS[stroke.position],
    opacity: stroke.opacity,
    width: stroke.width,
    paint: paintToDecoded(stroke.paint),
  };
}

function effectToDecoded(effect: Effect) {
  return {
    type: EFFECT_TYPES[effect.type],
    visible: effect.visible,
    rgba: effect.color !== undefined ? packRgba(effect.color) : 0,
    offset: [effect.offset?.x ?? 0, effect.offset?.y ?? 0] as [number, number],
    radius: effect.radius,
    spread: effect.spread ?? 0,
  };
}

/**
 * Independent restatement of the reader's LEGACY fill_rgba bridge: first
 * visible SOLID fill, alpha byte premultiplied by the fill's opacity.
 * `Math.fround` models the wire's f32 quantization of opacity AND the Rust
 * f32 multiply, so the rounding boundary matches the decode path exactly.
 */
function bridgeFillRgba(fills: readonly DecodedFillV2[]): number {
  for (const fill of fills) {
    if (!fill.visible) continue;
    if (fill.paint.type === PAINT_TYPES.solid) {
      const alpha = Math.min(
        255,
        Math.max(
          0,
          Math.round(Math.fround((fill.paint.rgba & 0xff) * Math.fround(fill.opacity))),
        ),
      );
      return ((fill.paint.rgba & 0xffffff00) | alpha) >>> 0;
    }
  }
  return 0;
}

/**
 * Build the expected v2 pool directly from the graph, using the serializer's
 * intern mapping for ids — independent of the decoder path. Text subtrees are
 * skipped WHOLESALE (the wire contract), so the equality with the decoded pool
 * also asserts the skipped subtrees are ABSENT from the bytes.
 */
function directDumpV2(graph: SceneGraph, serializer: DeltaSerializerV2): string {
  const pool = new DecodedPoolV2();
  // Asset ids intern in DFS encounter order, monotonic from 1 — the same
  // order the serializer writes UPSERT records.
  const assetIds = new Map<string, number>();
  const assetIdFor = (src: string): number => {
    const existing = assetIds.get(src);
    if (existing !== undefined) return existing;
    const id = assetIds.size + 1;
    assetIds.set(src, id);
    return id;
  };

  const visit = (id: string): void => {
    const node = graph.getNode(id);
    if (node === undefined) return;
    if (node.type === 'text') return; // subtree skipped wholesale — no recursion
    const internId = serializer.internedId(node.id);
    if (internId === undefined) throw new Error(`node ${node.id} not interned`);
    const t = node.components.transform;
    const a = node.components.appearance;

    const fills = (node.components.fills?.fills ?? []).map(fillToDecoded);
    const strokes = (node.components.strokes?.strokes ?? []).map(strokeToDecoded);
    const effects = (node.components.effects?.effects ?? []).map(effectToDecoded);
    const pointsComp = node.components.points;
    const points =
      pointsComp !== undefined && pointsComp.points.length > 0
        ? {
            startArrowhead: ARROWHEADS[node.components.arrowheads?.startArrowhead ?? 'none'],
            endArrowhead: ARROWHEADS[node.components.arrowheads?.endArrowhead ?? 'none'],
            points: pointsComp.points.map(([x, y]) => [x, y] as [number, number]),
          }
        : null;
    const pathComp = node.components.path;
    const path =
      pathComp !== undefined && pathComp.subPaths.length > 0
        ? {
            fillRule: FILL_RULES[pathComp.fillRule],
            subPaths: pathComp.subPaths.map((sub) => ({
              closed: sub.closed,
              vertices: sub.vertices.map((v) => ({
                x: v.x,
                y: v.y,
                handleIn: v.handleIn !== null ? ([v.handleIn.x, v.handleIn.y] as [number, number]) : null,
                handleOut:
                  v.handleOut !== null ? ([v.handleOut.x, v.handleOut.y] as [number, number]) : null,
                vertexType: VERTEX_TYPES[v.vertexType],
              })),
            })),
          }
        : null;
    const imageComp = node.components.image;
    const image =
      imageComp !== undefined
        ? { assetId: assetIdFor(imageComp.src), fit: IMAGE_FITS[imageComp.fit] }
        : null;

    const kindByte = KINDS_V2[node.type];
    const isContainerKind = kindByte === KINDS_V2.frame || kindByte === KINDS_V2.section;
    const blendMode =
      isContainerKind && a.blendMode === 'normal'
        ? BLEND_MODES['pass-through']
        : BLEND_MODES[a.blendMode];

    const corner = node.components.cornerRadius?.cornerRadius;
    const cornerRadius: [number, number, number, number] =
      corner === undefined
        ? [0, 0, 0, 0]
        : typeof corner === 'number'
          ? [corner, corner, corner, corner]
          : [corner[0], corner[1], corner[2], corner[3]];

    const shape: DecodedShapeV2 = {
      id: internId,
      parent: (node.parentId !== null ? serializer.internedId(node.parentId) : 0) ?? 0,
      kind: node.type,
      x: t.x,
      y: t.y,
      w: t.width,
      h: t.height,
      rotation: t.rotation,
      opacity: a.opacity,
      visible: a.visible,
      clipContent: node.components.children?.clipContent ?? false,
      flipHorizontal: t.flipHorizontal ?? false,
      blendMode,
      cornerRadius,
      cornerSmoothing: node.components.cornerSmoothing?.cornerSmoothing ?? 0,
      fills,
      strokes,
      effects,
      points,
      path,
      image,
      fillRgba: bridgeFillRgba(fills),
    };
    pool.upsert(shape);
    for (const childId of graph.getChildIds(id)) visit(childId);
  };
  for (const rootId of graph.getRootIds()) visit(rootId);
  return dumpPoolJsonV2(pool);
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

  it('bulk v2 faithfully encodes an arbitrary all-kinds graph with sections', () => {
    fc.assert(
      fc.property(nodeForestV2Arb, (forest) => {
        const graph = buildGraphFromForestV2(forest);

        const serializer = new DeltaSerializerV2(graph);
        const buf = serializer.serializeBulk();

        // Decode the bytes (mirror of the Rust v2 reader, incl. the legacy
        // fill_rgba bridge derivation).
        const decoded = new DecodedPoolV2();
        applyDeltaV2ToPool(decoded, buf);
        const decodedJson = dumpPoolJsonV2(decoded);

        // Direct dump of the graph (independent expected value). Text
        // subtrees are skipped wholesale on BOTH sides — equality also
        // asserts their absence from the wire.
        const expectedJson = directDumpV2(graph, serializer);

        expect(decodedJson).toBe(expectedJson);
      }),
      { numRuns: 100 },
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
