/**
 * Property-based coverage of the delta WRITER: a bulk buffer faithfully encodes
 * an arbitrary all-kinds graph.
 *
 * Invariant, for any forest of nodes (random kinds, transforms, paint
 * sections, parents): `serializeBulk()` → decode the bytes (the TS mirror of
 * the Rust reader) yields a pool that equals a direct dump of the graph's
 * serializable nodes (interned ids, packed paints, f32 bits, parent links).
 * This is the property-level companion to the committed cross-language
 * fixtures: the fixtures pin specific scenes, the property covers the space.
 *
 * We use vanilla `fc.assert(fc.property(...))` here rather than
 * `@fast-check/vitest`'s `it.prop`, for the shrink and seed control the
 * cross-language corpus needs.
 *
 * The reason once given for that choice (that `@fast-check/vitest` pins
 * `vitest ^4` and throws at import here) is NOT true and never was: 0.3.x
 * declares its peer as `^1 || ^2 || ^3 || ^4`, and several suites in this same
 * package import `it.prop` and run. Corrected rather than deleted because a
 * plausible-sounding reason left lying around is how a whole package ends up
 * avoiding a tool that works.
 */

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';

import { LocalScene, type SceneGraph } from '@repo/engine/scene';
import { cornersToTuple, expandCornerValue } from '@repo/shared';
import { cropTransformIsIdentity } from '@repo/engine/nodes';
import {
  IMAGE_ADJUSTMENT_ORDER,
  imageAdjustmentsAreNeutral,
  strokeScalarWidth,
} from '@repo/paint';
import type { BuiltinEffect, Fill, Paint, RGBA, Stroke } from '@repo/paint';

import { DeltaSerializerV2 } from '../../../../src/render-core/delta/DeltaSerializerV2';
import {
  ENDPOINTS,
  AUTO_RESIZE_MODES,
  BLEND_MODES,
  EFFECT_TYPES,
  FILL_RULES,
  IMAGE_FITS,
  KINDS_V2,
  LETTER_SPACING_UNITS,
  LINE_HEIGHT_UNITS,
  LIST_STYLES,
  PAINT_TYPES,
  STROKE_POSITIONS,
  STROKE_CAPS,
  TEXT_ALIGNS,
  TEXT_CASES,
  TEXT_DECORATIONS,
  TEXT_TRUNCATIONS,
  VERTEX_TYPES,
  VERTICAL_ALIGNS,
} from '../../../../src/render-core/generated/deltaLayoutV2';
import type { FlatTextDoc } from '../../../../src/render-core/delta/encodeSections';
import { flattenTextDoc } from '../../../../src/render-core/readback/flattenTextDoc';
import {
  DecodedPoolV2,
  applyDeltaV2ToPool,
  dumpPoolJsonV2,
  f32Bits,
  type DecodedFillV2,
  type DecodedPaintV2,
  type DecodedShapeV2,
  type DecodedTextV2,
} from '../_deltaDecodeV2';
import { nodeForestV2Arb, buildGraphFromForestV2 } from './_arbitraries';

// ---------------------------------------------------------------------------
// v2 direct dump: an INDEPENDENT graph → canonical-dump computation
// ---------------------------------------------------------------------------

/** Independent restatement of the writer's straight-alpha 0xRRGGBBAA packer. */
function packRgba(color: RGBA): number {
  const clampByte = (n: number): number =>
    Math.max(0, Math.min(255, Math.round(n * 255)));
  return (
    ((clampByte(color.r) << 24) |
      (clampByte(color.g) << 16) |
      (clampByte(color.b) << 8) |
      clampByte(color.a)) >>>
    0
  );
}

function paintToDecoded(
  paint: Paint,
  assetIdFor: (src: string) => number,
): DecodedPaintV2 {
  switch (paint.type) {
    case 'solid':
      return { type: PAINT_TYPES.solid, rgba: packRgba(paint.color) };
    case 'program':
      // Program usages are pinned by programWire.test.ts, not generated here.
      throw new Error('the arbitraries generate no program paints');
    case 'image':
      return {
        type: PAINT_TYPES.image,
        assetId: assetIdFor(paint.imageHash),
        fit:
          paint.scaleMode === 'fit'
            ? IMAGE_FITS.contain
            : paint.scaleMode === 'crop'
              ? IMAGE_FITS.crop
              : paint.scaleMode === 'tile'
                ? IMAGE_FITS.tile
                : IMAGE_FITS.fill,
        adjust:
          paint.adjustments !== undefined &&
          !imageAdjustmentsAreNeutral(paint.adjustments)
            ? IMAGE_ADJUSTMENT_ORDER.map((key) => paint.adjustments![key])
            : null,
        crop:
          paint.scaleMode === 'crop' &&
          paint.cropTransform !== undefined &&
          !cropTransformIsIdentity(paint.cropTransform)
            ? [...paint.cropTransform]
            : null,
        tileScale:
          paint.scaleMode === 'tile' &&
          paint.tileScale !== undefined &&
          paint.tileScale !== 1
            ? paint.tileScale
            : null,
        pixelated: paint.scaling === 'pixelated',
      };
    case 'linear-gradient':
      return {
        type: PAINT_TYPES.linear,
        stops: paint.stops.map((s) => ({
          position: s.position,
          rgba: packRgba(s.color),
        })),
        angle: paint.angle,
        transform: paint.transform ? [...paint.transform] : null,
      };
    case 'angular-gradient':
      return {
        type: PAINT_TYPES.angular,
        stops: paint.stops.map((s) => ({
          position: s.position,
          rgba: packRgba(s.color),
        })),
        center: [paint.center.x, paint.center.y],
        angle: paint.angle,
        transform: paint.transform ? [...paint.transform] : null,
      };
    case 'radial-gradient':
    case 'diamond-gradient':
      return {
        type:
          paint.type === 'radial-gradient'
            ? PAINT_TYPES.radial
            : PAINT_TYPES.diamond,
        stops: paint.stops.map((s) => ({
          position: s.position,
          rgba: packRgba(s.color),
        })),
        center: [paint.center.x, paint.center.y],
        radius: [paint.radius.x, paint.radius.y],
        transform: paint.transform ? [...paint.transform] : null,
      };
  }
}

function fillToDecoded(
  fill: Fill,
  assetIdFor: (src: string) => number,
): DecodedFillV2 {
  return {
    visible: fill.visible,
    blendMode: BLEND_MODES[fill.blendMode ?? 'normal'],
    opacity: fill.opacity,
    paint: paintToDecoded(fill.paint, assetIdFor),
  };
}

function strokeToDecoded(stroke: Stroke, assetIdFor: (src: string) => number) {
  return {
    visible: stroke.visible,
    blendMode: BLEND_MODES[stroke.blendMode ?? 'normal'],
    position: STROKE_POSITIONS[stroke.position],
    cap: STROKE_CAPS[stroke.dashCap ?? 'butt'],
    opacity: stroke.opacity,
    width: strokeScalarWidth(stroke.weight),
    dash: stroke.dashPattern ?? [],
    dashPhase: stroke.dashOffset ?? 0,
    paint: paintToDecoded(stroke.paint, assetIdFor),
    // The forest arbitrary only generates UNIFORM stroke weights, so no per-side
    // border contour ever rides the wire here (the dump omits it either way).
    border: null,
  };
}

function effectToDecoded(effect: BuiltinEffect) {
  return {
    type: EFFECT_TYPES[effect.type],
    visible: effect.visible,
    // Absent → normal (1), mirroring the encoder's `paintBlendByte`.
    blendMode: BLEND_MODES[effect.blendMode ?? 'normal'],
    rgba: effect.color !== undefined ? packRgba(effect.color) : 0,
    offset: [effect.offset?.x ?? 0, effect.offset?.y ?? 0] as [number, number],
    radius: effect.radius,
    spread: effect.spread ?? 0,
    program: null,
  };
}

/** Map a flattened text doc to the decoder's `DecodedTextV2` (wire-byte enums,
 *  raw numbers: the dump applies f32Bits). Mirror of the wire encode/decode so
 *  the expected dump matches the decoded bytes. */
function flatToDecodedText(doc: FlatTextDoc): DecodedTextV2 {
  return {
    autoResize: AUTO_RESIZE_MODES[doc.autoResize],
    verticalAlign: VERTICAL_ALIGNS[doc.verticalAlign],
    textTruncation: TEXT_TRUNCATIONS[doc.textTruncation],
    maxLines: doc.maxLines ?? -1,
    paragraphs: doc.paragraphs.map((p) => ({
      textAlign: TEXT_ALIGNS[p.textAlign],
      listStyle: LIST_STYLES[p.listStyle],
      paragraphSpacing: p.paragraphSpacing,
      paragraphIndent: p.paragraphIndent,
      listLevel: p.listLevel,
      spans: p.spans.map((s) => ({
        fontId: s.fontId,
        pmStart: s.pmStart,
        fontSize: s.fontSize,
        fontWeight: s.fontWeight,
        fills: s.fills.map((fill) =>
          fillToDecoded(fill, () => {
            throw new Error('unexpected image text fixture');
          }),
        ),
        letterSpacing: s.letterSpacing,
        lineHeight: s.lineHeight,
        lineHeightUnit: LINE_HEIGHT_UNITS[s.lineHeightUnit],
        letterSpacingUnit: LETTER_SPACING_UNITS[s.letterSpacingUnit],
        fontStyle: s.fontStyle === 'italic' ? 1 : 0,
        textCase: TEXT_CASES[s.textCase],
        textDecoration: TEXT_DECORATIONS[s.textDecoration],
        decorationStyle:
          s.decorationStyle !== null
            ? { solid: 0, wavy: 1, dotted: 2, dashed: 3 }[s.decorationStyle]
            : 0,
        decorationColor:
          s.decorationColor !== null ? s.decorationColor >>> 0 : 0,
        decorationThickness: s.decorationThickness ?? 0,
        decorationOffset: s.decorationOffset ?? 0,
        text: s.text,
      })),
    })),
  };
}

/**
 * The wire has one zero: every f32 is written with `-0` as `+0`, so a field
 * that changes between the two never leaves the mirror disagreeing with a bulk
 * (the reader compares with IEEE equality). The expected pool states that rule.
 */
function withWireZero<T>(value: T): T {
  if (typeof value === 'number') return (Object.is(value, -0) ? 0 : value) as T;
  if (Array.isArray(value)) return value.map(withWireZero) as T;
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, inner]) => [key, withWireZero(inner)]),
  ) as T;
}

/**
 * Build the expected v2 pool directly from the graph, using the serializer's
 * intern mapping for ids: independent of the decoder path. Every node type is
 * serialized (text included since phase 5), so the equality with the decoded
 * pool covers text docs too.
 */
function directDumpV2(
  graph: SceneGraph,
  serializer: DeltaSerializerV2,
): string {
  const pool = new DecodedPoolV2();
  // Asset ids intern in DFS encounter order, monotonic from 1: the same
  // order the serializer writes UPSERT records.
  const assetIds = new Map<string, number>();
  const assetIdFor = (src: string): number => {
    const existing = assetIds.get(src);
    if (existing !== undefined) return existing;
    const id = assetIds.size + 1;
    assetIds.set(src, id);
    return id;
  };

  // Font ids intern in DFS encounter order (matching the serializer's
  // `fontIdFor`), monotonic from 1: the order text spans are first seen.
  const fontIds = new Map<string, number>();
  const fontIdFor = (
    family: string,
    weight: number,
    italic: boolean,
  ): number => {
    const key = `${family}|${weight}|${italic ? 1 : 0}`;
    const existing = fontIds.get(key);
    if (existing !== undefined) return existing;
    const next = fontIds.size + 1;
    fontIds.set(key, next);
    return next;
  };

  const visit = (id: string): void => {
    const node = graph.getNode(id);
    if (node === undefined) return;
    const internId = serializer.internedId(node.id);
    if (internId === undefined) throw new Error(`node ${node.id} not interned`);
    const t = node.components.transform;
    const a = node.components.appearance;

    const fills = (node.components.fills?.fills ?? []).map((fill) =>
      fillToDecoded(fill, assetIdFor),
    );
    const strokes = (node.components.strokes?.strokes ?? []).map((stroke) =>
      strokeToDecoded(stroke, assetIdFor),
    );
    const effects = (node.components.effects?.effects ?? []).map((e) => {
      if (e.type === 'program')
        throw new Error('the arbitraries generate no program effects');
      return effectToDecoded(e);
    });
    const pointsComp = node.components.points;
    const points =
      pointsComp !== undefined && pointsComp.points.length > 0
        ? {
            start: ENDPOINTS[node.components.endpoints?.start ?? 'none'],
            end: ENDPOINTS[node.components.endpoints?.end ?? 'none'],
            points: pointsComp.points.map(
              ([x, y]) => [x, y] as [number, number],
            ),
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
                handleIn:
                  v.handleIn !== null
                    ? ([v.handleIn.x, v.handleIn.y] as [number, number])
                    : null,
                handleOut:
                  v.handleOut !== null
                    ? ([v.handleOut.x, v.handleOut.y] as [number, number])
                    : null,
                vertexType: VERTEX_TYPES[v.vertexType],
              })),
            })),
          }
        : null;
    const imageComp = node.components.image;
    // Replicate `encodeImageRef`'s fit byte (crop=3/tile=4 extend the enum) and
    // its flags-gating (which optional blocks ride the wire) as the INDEPENDENT
    // expected value the decoder must reproduce.
    const imageFitByte =
      imageComp === undefined
        ? 0
        : imageComp.fit === 'crop'
          ? 3
          : imageComp.fit === 'tile'
            ? 4
            : IMAGE_FITS[imageComp.fit];
    const image =
      imageComp !== undefined
        ? {
            assetId: assetIdFor(imageComp.src),
            fit: imageFitByte,
            adjust:
              imageComp.adjustments !== undefined &&
              !imageAdjustmentsAreNeutral(imageComp.adjustments)
                ? IMAGE_ADJUSTMENT_ORDER.map((k) => imageComp.adjustments![k])
                : null,
            crop:
              imageComp.fit === 'crop' &&
              imageComp.cropTransform !== undefined &&
              !cropTransformIsIdentity(imageComp.cropTransform)
                ? [...imageComp.cropTransform]
                : null,
            tileScale:
              imageComp.fit === 'tile' &&
              imageComp.tileScale !== undefined &&
              imageComp.tileScale !== 1
                ? imageComp.tileScale
                : null,
            pixelated: imageComp.scaling === 'pixelated',
          }
        : null;

    const textComp = node.components.text;
    const text =
      textComp !== undefined
        ? flatToDecodedText(
            flattenTextDoc(
              textComp,
              fontIdFor,
              undefined,
              undefined,
              node.components.fills?.fills ?? [],
            ),
          )
        : null;

    // C.7: an instance node serializes as kind=instance with its interned
    // variant id in `_reserved` (null when the variant isn't a live serialized
    // node). Mirrors `DeltaSerializerV2.writeCore` so the expected dump matches.
    const instanceComp = node.components.instance;
    const instanceVariant =
      instanceComp !== undefined
        ? (serializer.internedId(instanceComp.variantId) ?? null)
        : null;
    const kindName = instanceComp !== undefined ? 'instance' : node.type;

    const kindByte = KINDS_V2[node.type];
    const isContainerKind =
      kindByte === KINDS_V2.frame || kindByte === KINDS_V2.section;
    const blendMode =
      isContainerKind && a.blendMode === 'normal'
        ? BLEND_MODES['pass-through']
        : BLEND_MODES[a.blendMode];

    const corner = node.components.cornerRadius?.cornerRadius;
    const cornerRadius: [number, number, number, number] =
      corner === undefined
        ? [0, 0, 0, 0]
        : cornersToTuple(expandCornerValue(corner));

    const shape: DecodedShapeV2 = {
      id: internId,
      parent:
        (node.parentId !== null ? serializer.internedId(node.parentId) : 0) ??
        0,
      kind: kindName,
      x: t.x,
      y: t.y,
      w: t.width,
      h: t.height,
      rotation: t.rotation,
      // Optional on the component; the wire always carries a number, so the
      // independent expected value must apply the same absent-means-zero rule.
      skew: t.skew ?? 0,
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
      text,
      instanceVariant,
      // The forest arbitrary generates no component-property bindings, so these
      // are always null here (the decode path returns null for a node without
      // the componentProps section).
      componentPropRefs: null,
      componentProps: null,
    };
    pool.upsert(withWireZero(shape));
    for (const childId of graph.getChildIds(id)) visit(childId);
  };
  for (const rootId of graph.getRootIds()) visit(rootId);
  return dumpPoolJsonV2(pool);
}

describe('delta invariants (cross-language)', () => {
  it('bulk v2 faithfully encodes an arbitrary all-kinds graph with sections', () => {
    fc.assert(
      fc.property(nodeForestV2Arb, (forest) => {
        const graph = buildGraphFromForestV2(forest);

        const serializer = new DeltaSerializerV2(graph, new LocalScene(graph));
        const buf = serializer.serializeBulk();

        // Decode the bytes (mirror of the Rust v2 reader).
        const decoded = new DecodedPoolV2();
        applyDeltaV2ToPool(decoded, buf);
        const decodedJson = dumpPoolJsonV2(decoded);

        // Direct dump of the graph (independent expected value): every node
        // type, text docs included.
        const expectedJson = directDumpV2(graph, serializer);

        expect(decodedJson).toBe(expectedJson);
      }),
      { numRuns: 100 },
    );
  });

  it('every CORE f32 field round-trips bit-exact through the buffer', () => {
    fc.assert(
      fc.property(nodeForestV2Arb, (forest) => {
        const graph = buildGraphFromForestV2(forest);
        const serializer = new DeltaSerializerV2(graph, new LocalScene(graph));
        const buf = serializer.serializeBulk();
        const decoded = new DecodedPoolV2();
        applyDeltaV2ToPool(decoded, buf);

        for (const id of decoded.sortedIds()) {
          const shape = decoded.get(id) as DecodedShapeV2;
          // Re-encoding each decoded float to bits must be stable (idempotent),
          // i.e. the value already lives on the f32 lattice.
          for (const v of [
            shape.x,
            shape.y,
            shape.w,
            shape.h,
            shape.rotation,
            shape.skew,
            shape.opacity,
            shape.cornerSmoothing,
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
