/**
 * Cross-language fixture GENERATOR + drift guard for the v2 delta boundary.
 *
 * Builds scenes on a standalone SceneGraph, serializes them with the TS
 * `DeltaSerializerV2`, and emits committed fixture pairs under the render-core
 * crate:
 *
 *   tests/fixtures/v2-<name>[.<step>].bin, the delta bytes TS produced
 *   tests/fixtures/v2-<name>.expected.json, canonical pool dump (post-apply)
 *
 * The `.expected.json` is computed by DECODING the very bytes TS just wrote
 * (the `_deltaDecodeV2` mirror of the Rust v2 reader), so it is a genuine
 * post-apply pool dump in the canonical v2 schema. The Rust
 * `fixtures_roundtrip` integration test applies the `.bin`(s) with the REAL
 * `apply_delta_v2`, dumps with `dump_json_v2`, and asserts equality. That is
 * the hard cross-language proof for v2.
 *
 * Mode:
 *   UPDATE_FIXTURES=1  → (re)write every fixture file, then pass.
 *   (default)          → committed files must EQUAL freshly generated content
 *                        (drift detection); a MISSING committed file FAILS.
 */

import { perSideValue, uniformValue, perCornerValue } from '@repo/shared';
import { describe, it, expect } from 'vitest';
import { drainNodeChanges } from '../../_nodeChanges';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { LocalScene } from '@repo/engine/scene';
import { buildTextDocFragment, createInstanceNode } from '@repo/engine/nodes';
import { createTestNode as createNode } from '@repo/engine/testing';
import { solidFill, type ProgramDefinition } from '@repo/paint';

import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import {
  serializeChrome,
  type FlatChromeState,
} from '../../../src/render-core/chrome/encodeChrome';
import { SceneGeometryProjection } from '../../../src/systems/SceneGeometryProjection';
import {
  graphGeometryRead,
  writeGeometryPlan,
} from '../../../src/systems/sceneGeometry/readPlan';
import {
  HEADER_SIZE,
  OPS,
} from '../../../src/render-core/generated/deltaLayoutV2';
import { dumpBuffersJsonV2 } from './_deltaDecodeV2';
import {
  field,
  fill,
  instanceOverride,
  nestedInstanceScene,
  shownRects,
} from './_nestedInstanceScene';

const FIXTURES_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../render-core/tests/fixtures',
);

const UPDATE = process.env.UPDATE_FIXTURES === '1';

/** One generated fixture: an ordered list of `.bin` files + the expected dump. */
interface Fixture {
  /** Ordered (filename, bytes) pairs: applied left-to-right by the Rust test. */
  bins: { file: string; buf: ArrayBuffer }[];
  /** Canonical pool dump after applying every bin in order. */
  expectedJson: string;
}

/** Fail loudly on a missing committed fixture (outside UPDATE_FIXTURES=1): a
 * deleted file must not silently regenerate-and-pass. */
function assertCommitted(path: string, file: string): void {
  expect(
    existsSync(path),
    `missing committed fixture ${file}: run with UPDATE_FIXTURES=1 to (re)generate`,
  ).toBe(true);
}

/** Write (UPDATE) or drift-check a single fixture file's bytes. */
function reconcileBinary(file: string, bytes: Uint8Array): void {
  const path = resolve(FIXTURES_DIR, file);
  if (UPDATE) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
    return;
  }
  assertCommitted(path, file);
  const committed = new Uint8Array(readFileSync(path));
  expect(
    Buffer.from(committed).equals(Buffer.from(bytes)),
    `drift in ${file}`,
  ).toBe(true);
}

/** Write (UPDATE) or drift-check a single fixture's expected JSON. */
function reconcileJson(file: string, json: string): void {
  const path = resolve(FIXTURES_DIR, file);
  if (UPDATE) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${json}\n`);
    return;
  }
  assertCommitted(path, file);
  const committed = readFileSync(path, 'utf8').trim();
  expect(committed, `drift in ${file}`).toBe(json);
}

function reconcileFixture(name: string, fixture: Fixture): void {
  for (const { file, buf } of fixture.bins) {
    reconcileBinary(file, new Uint8Array(buf));
  }
  reconcileJson(`${name}.expected.json`, fixture.expectedJson);
}

// ---------------------------------------------------------------------------
// Scene builders → fixtures
// ---------------------------------------------------------------------------

/**
 * `v2-mixed-kinds`, one node of EVERY serializable kind, each carrying
 * representative sections:
 *
 *   frame (clipContent, blend 'normal' → pass-through 0) ─ child rect with an
 *     ANGULAR gradient fill;
 *   rect: three fills (INVISIBLE solid, linear gradient with a TRANSPARENT
 *     stop, half-opacity solid), inside stroke, dropShadow, corner-radius
 *     TUPLE + smoothing, blend 'multiply', non-zero rotation AND skew;
 *   ellipse: RADIAL gradient fill, flipHorizontal, OUTSIDE stroke, blur
 *     effect;
 *   line: explicit 3-point polyline + circle/arrow endpoints;
 *   arrow: factory defaults (points + none/arrow endpoints + center stroke);
 *   path: 2 sub-paths (closed + open), a null handle mid-path, evenodd,
 *     DIAMOND gradient fill;
 *   slice: bare marker;
 *   section (factory default fill + inside stroke, backgroundBlur effect) ─
 *     child image with fit 'cover', scalar corner radius, innerShadow.
 *
 * All five paint types, all four effect types and all three stroke positions
 * cross the wire in one buffer.
 */
function buildMixedKinds(): Fixture {
  const g = createStandaloneSceneGraph();

  const frame = createNode('frame', {
    transform: { x: 0, y: 0, width: 400, height: 300, rotation: 0 },
    children: { clipContent: true },
  });
  g.addNode(frame, null);
  const frameChild = createNode('rect', {
    transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 },
    fills: {
      fills: [
        {
          paint: {
            type: 'angular-gradient',
            center: { x: 0.5, y: 0.5 },
            angle: 90,
            stops: [
              { id: 'stop-0', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
              { id: 'stop-1', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
            ],
          },
          opacity: 1,
          visible: true,
        },
      ],
    },
  });
  g.addNode(frameChild, frame.id);

  const rect = createNode('rect', {
    // Rotation AND skew both non-zero, with opposite signs: the CORE block's
    // only cross-language proof that the two are independent fields at
    // independent offsets (a swapped/aliased pair would still round-trip if
    // they matched).
    transform: {
      x: 100,
      y: 50,
      width: 80,
      height: 60,
      rotation: 30.5,
      skew: -22.25,
    },
    appearance: { opacity: 0.9, blendMode: 'multiply' },
    fills: {
      fills: [
        {
          ...solidFill({ r: 1, g: 0, b: 0, a: 1 }, { opacity: 1 }),
          visible: false,
        },
        {
          paint: {
            type: 'linear-gradient',
            angle: 45,
            stops: [
              { id: 'stop-0', position: 0, color: { r: 0, g: 0, b: 1, a: 1 } },
              { id: 'stop-1', position: 1, color: { r: 0, g: 0, b: 1, a: 0 } }, // transparent stop
            ],
          },
          opacity: 0.75,
          visible: true,
        },
        solidFill({ r: 0, g: 1, b: 0, a: 1 }, { opacity: 0.5 }), // ← topmost (fallback-fill pick)
      ],
    },
    strokes: {
      strokes: [
        {
          paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
          weight: uniformValue(2.5),
          opacity: 0.8,
          position: 'inside',
          visible: true,
        },
      ],
    },
    effects: {
      effects: [
        {
          type: 'dropShadow',
          visible: true,
          color: { r: 0, g: 0, b: 0, a: 0.25 },
          offset: { x: 0, y: 4 },
          radius: 8,
          spread: 1.5,
        },
      ],
    },
    cornerRadius: {
      cornerRadius: perCornerValue({
        topLeft: 1,
        topRight: 2,
        bottomRight: 3,
        bottomLeft: 4,
      }),
    },
    cornerSmoothing: { cornerSmoothing: 0.6 },
  });
  g.addNode(rect, null);

  const ellipse = createNode('ellipse', {
    transform: {
      x: 200,
      y: 120,
      width: 90,
      height: 70,
      flipHorizontal: true,
      rotation: 0,
    },
    fills: {
      fills: [
        {
          paint: {
            type: 'radial-gradient',
            center: { x: 0.5, y: 0.5 },
            radius: { x: 0.5, y: 0.6 },
            stops: [
              { id: 'stop-0', position: 0, color: { r: 1, g: 1, b: 1, a: 1 } },
              {
                id: 'stop-0.5',
                position: 0.5,
                color: { r: 1, g: 0, b: 1, a: 0.5 },
              },
              { id: 'stop-1', position: 1, color: { r: 0, g: 0, b: 0, a: 1 } },
            ],
            // A non-identity 2×3 transform (rotation + shear): exercises the
            // present-transform wire path cross-language (TS write → Rust read).
            transform: [0.8, 0.2, 0.05, -0.15, 0.9, 0.1],
          },
          opacity: 1,
          visible: true,
        },
      ],
    },
    strokes: {
      strokes: [
        {
          paint: { type: 'solid', color: { r: 1, g: 0.5, b: 0, a: 1 } },
          weight: uniformValue(3),
          opacity: 1,
          position: 'outside',
          visible: true,
        },
      ],
    },
    effects: { effects: [{ type: 'blur', visible: true, radius: 6 }] },
  });
  g.addNode(ellipse, null);

  const line = createNode('line', {
    transform: { x: 300, y: 10, width: 120, height: 20, rotation: 0 },
    points: {
      points: [
        [0, 0],
        [60.5, 20.25],
        [120, 0],
      ],
    },
    endpoints: { start: 'circle', end: 'arrow' },
  });
  g.addNode(line, null);

  const arrow = createNode('arrow', {
    transform: { x: 300, y: 60, width: 100, height: 1, rotation: 0 },
  });
  g.addNode(arrow, null);

  const path = createNode('path', {
    transform: { x: 10, y: 400, width: 100, height: 100, rotation: 0 },
    path: {
      fillRule: 'evenodd',
      subPaths: [
        {
          closed: true,
          vertices: [
            {
              x: 0,
              y: 0,
              handleIn: null,
              handleOut: { x: 10.5, y: 0 },
              vertexType: 'mirrored',
            },
            {
              x: 50,
              y: 0,
              handleIn: { x: 40, y: -5.25 },
              handleOut: null,
              vertexType: 'asymmetric',
            },
            {
              x: 25,
              y: 40,
              handleIn: null,
              handleOut: null,
              vertexType: 'straight',
            },
          ],
        },
        {
          closed: false,
          vertices: [
            {
              x: 60,
              y: 60,
              handleIn: null,
              handleOut: null,
              vertexType: 'disconnected',
            },
            {
              x: 80,
              y: 90,
              handleIn: { x: 70, y: 80 },
              handleOut: { x: 90, y: 100 },
              vertexType: 'mirrored',
            },
          ],
        },
      ],
    },
    fills: {
      fills: [
        {
          paint: {
            type: 'diamond-gradient',
            center: { x: 0.5, y: 0.5 },
            radius: { x: 0.5, y: 0.5 },
            stops: [
              { id: 'stop-0', position: 0, color: { r: 1, g: 1, b: 0, a: 1 } },
              { id: 'stop-1', position: 1, color: { r: 0, g: 1, b: 1, a: 1 } },
            ],
          },
          opacity: 1,
          visible: true,
        },
      ],
    },
  });
  g.addNode(path, null);

  const slice = createNode('slice', {
    transform: { x: 0, y: 600, width: 200, height: 100, rotation: 0 },
  });
  g.addNode(slice, null);

  const section = createNode('section', {
    transform: { x: 500, y: 0, width: 300, height: 200, rotation: 0 },
    effects: {
      effects: [{ type: 'backgroundBlur', visible: true, radius: 12 }],
    },
  });
  g.addNode(section, null);
  const image = createNode('image', {
    transform: { x: 20, y: 20, width: 64, height: 48, rotation: 0 },
    // fit 'crop' with a non-identity cropTransform AND non-neutral tone
    // adjustments: exercises the P2/P3 variable-length ImageRef (ADJUST|CROP
    // flags → a 60-byte record) through the REAL Rust reader in
    // fixtures_roundtrip, not just the TS round-trip.
    image: {
      src: 'https://example.com/cat.png',
      fit: 'crop',
      adjustments: {
        exposure: 0.25,
        contrast: -0.1,
        saturation: 0.5,
        temperature: 0.2,
        tint: -0.3,
        highlights: 0.4,
        shadows: -0.15,
      },
      cropTransform: [0.5, 0, 0.25, 0, 0.5, 0.1],
    },
    cornerRadius: { cornerRadius: uniformValue(7) },
    effects: {
      effects: [
        {
          type: 'innerShadow',
          visible: true,
          color: { r: 0.2, g: 0.2, b: 0.2, a: 0.5 },
          offset: { x: 1, y: 1 },
          radius: 3,
        },
      ],
    },
  });
  g.addNode(image, section.id);

  const buf = new DeltaSerializerV2(g, new LocalScene(g)).serializeBulk();
  return {
    bins: [{ file: 'v2-mixed-kinds.bin', buf }],
    expectedJson: dumpBuffersJsonV2([buf]),
  };
}

/**
 * `v2-reorder-after-bulk`: bulk a frame with three sectioned children plus a
 * root sibling, then `reorderChildren` on the frame AND a root-level move →
 * one incremental buffer with TWO REORDER records (frame parent + parent 0).
 * The expected dump is the pool state after BOTH buffers; the dump's `roots` +
 * per-shape `children` lists carry the reordered orders, so the REORDER
 * semantics (incl. the root) are pinned cross-language (not just "applies
 * without error").
 */
function buildReorderAfterBulk(): Fixture {
  const g = createStandaloneSceneGraph();
  const frame = createNode('frame', {
    transform: { x: 0, y: 0, width: 300, height: 300, rotation: 0 },
    children: { clipContent: true },
  });
  g.addNode(frame, null);
  const rootSibling = createNode('rect', {
    transform: { x: 400, y: 0, width: 30, height: 30, rotation: 0 },
    fills: { fills: [solidFill({ r: 1, g: 1, b: 0, a: 1 }, { opacity: 1 })] },
  });
  g.addNode(rootSibling, null);
  const a = createNode('rect', {
    transform: { x: 10, y: 10, width: 40, height: 40, rotation: 0 },
    fills: { fills: [solidFill({ r: 1, g: 0, b: 0, a: 1 }, { opacity: 1 })] },
  });
  const b = createNode('rect', {
    transform: { x: 60, y: 10, width: 40, height: 40, rotation: 0 },
    fills: { fills: [solidFill({ r: 0, g: 1, b: 0, a: 1 }, { opacity: 1 })] },
  });
  const c = createNode('ellipse', {
    transform: { x: 110, y: 10, width: 40, height: 40, rotation: 0 },
    fills: { fills: [solidFill({ r: 0, g: 0, b: 1, a: 1 }, { opacity: 1 })] },
  });
  g.addNode(a, frame.id);
  g.addNode(b, frame.id);
  g.addNode(c, frame.id);

  const serializer = new DeltaSerializerV2(g, new LocalScene(g));
  const bulk = serializer.serializeBulk();

  g.reorderChildren(frame.id, [c.id, a.id, b.id]);
  // Root-level reorder: move the sibling BEFORE the frame so the same delta
  // also carries a REORDER with parent 0.
  g.moveNode(rootSibling.id, null, 0);
  const delta = serializer.serializeIncremental();

  return {
    bins: [
      { file: 'v2-reorder-after-bulk.bulk.bin', buf: bulk },
      { file: 'v2-reorder-after-bulk.delta.bin', buf: delta },
    ],
    expectedJson: dumpBuffersJsonV2([bulk, delta]),
  };
}

/**
 * `v2-remove-cascade-with-sections`: bulk a frame whose children carry
 * token sections (multi-fill rect, polyline line), plus a surviving root
 * sibling; then `removeNode(frame)` → incremental buffer whose REMOVE must
 * cascade the sectioned children on the reader side. Expected dump = only the
 * sibling remains.
 */
function buildRemoveCascadeWithSections(): Fixture {
  const g = createStandaloneSceneGraph();
  const frame = createNode('frame', {
    transform: { x: 0, y: 0, width: 300, height: 300, rotation: 0 },
    children: { clipContent: true },
  });
  g.addNode(frame, null);
  const filled = createNode('rect', {
    transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 },
    fills: {
      fills: [
        solidFill({ r: 0, g: 1, b: 0, a: 1 }, { opacity: 1 }),
        {
          paint: {
            type: 'linear-gradient',
            angle: 90,
            stops: [
              { id: 'stop-0', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
              { id: 'stop-1', position: 1, color: { r: 1, g: 1, b: 0, a: 0 } },
            ],
          },
          opacity: 1,
          visible: true,
        },
      ],
    },
    effects: {
      effects: [
        {
          type: 'dropShadow',
          visible: true,
          color: { r: 0, g: 0, b: 0, a: 0.5 },
          offset: { x: 2, y: 2 },
          radius: 4,
          spread: 0,
        },
      ],
    },
  });
  g.addNode(filled, frame.id);
  const polyline = createNode('line', {
    transform: { x: 80, y: 80, width: 100, height: 30, rotation: 0 },
    points: {
      points: [
        [0, 0],
        [50, 30],
        [100, 0],
      ],
    },
    endpoints: { start: 'none', end: 'circle' },
  });
  g.addNode(polyline, frame.id);

  const survivor = createNode('rect', {
    transform: { x: 400, y: 0, width: 60, height: 60, rotation: 0 },
    fills: {
      fills: [solidFill({ r: 0.5, g: 0.5, b: 0.5, a: 1 }, { opacity: 1 })],
    },
    cornerRadius: { cornerRadius: uniformValue(5) },
  });
  g.addNode(survivor, null);

  const serializer = new DeltaSerializerV2(g, new LocalScene(g));
  const bulk = serializer.serializeBulk();

  g.removeNode(frame.id);
  const delta = serializer.serializeIncremental();

  return {
    bins: [
      { file: 'v2-remove-cascade-with-sections.bulk.bin', buf: bulk },
      { file: 'v2-remove-cascade-with-sections.delta.bin', buf: delta },
    ],
    expectedJson: dumpBuffersJsonV2([bulk, delta]),
  };
}

/**
 * `v2-instance-snapshot` (C.7): a componentSet with one variant (a green
 * rect child), plus an instance pointing at that variant. The bulk serializes
 * set → variant → variant-child as frame/frame/rect, then the instance as
 * kind=instance with `_reserved` = the interned variant id. The cross-language
 * dump pins: the instance's `kind` is `instance` (not frame), its
 * `instance_variant` carries the variant's id, and every other node's
 * `instance_variant` is null, proving the Rust reader decodes `_reserved` for
 * the instance kind only.
 */
function buildInstanceSnapshot(): Fixture {
  const g = createStandaloneSceneGraph();

  const set = createNode('frame', {
    transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    children: {},
  });
  g.addNode(set, null);
  g.updateComponent(set.id, 'componentSet', { defaultVariantId: '' });

  const variant = createNode('frame', {
    transform: { x: 0, y: 0, width: 80, height: 60, rotation: 0 },
    children: {},
  });
  g.addNode(variant, set.id);
  g.updateComponent(variant.id, 'componentVariant', { coordinates: {} });
  g.updateComponent(set.id, 'componentSet', { defaultVariantId: variant.id });

  const variantChild = createNode('rect', {
    transform: { x: 10, y: 10, width: 40, height: 30, rotation: 0 },
    fills: {
      fills: [solidFill({ r: 0, g: 0.8, b: 0.4, a: 1 }, { opacity: 1 })],
    },
  });
  g.addNode(variantChild, variant.id);

  const instance = createInstanceNode({
    transform: { x: 300, y: 200, width: 80, height: 60, rotation: 0 },
    componentSetId: set.id,
    variantId: variant.id,
  });
  g.addNode(instance, null);

  const buf = new DeltaSerializerV2(g, new LocalScene(g)).serializeBulk();
  return {
    bins: [{ file: 'v2-instance-snapshot.bin', buf }],
    expectedJson: dumpBuffersJsonV2([buf]),
  };
}

/**
 * `v2-text` (A.7), a single text node with TWO paragraphs of mixed marks:
 *   P1: a bold red run + an italic run (differing font tuples → distinct
 *       fontIds; the italic run also carries a percent line-height + wavy
 *       underline);
 *   P2 (center-aligned, with paragraph spacing): a colored run.
 *
 * The cross-language dump pins the whole text wire: container header
 * (autoResize/verticalAlign/truncation/maxLines), per-paragraph header
 * (align/listStyle/spacing/indent/level), every span field (fontId, pmStart,
 * color, the tagged-unit line-height/letter-spacing, decoration), and the
 * trailing UTF-8 blob decoded back to each span's text, proving TS's encoder
 * and the Rust reader (A.8) agree byte-for-byte.
 */
function buildText(): Fixture {
  const g = createStandaloneSceneGraph();

  const doc = buildTextDocFragment([
    {
      runs: [
        {
          text: 'Bold ',
          marks: [
            { type: 'fontWeight', attrs: { value: 700 } },
            {
              type: 'fills',
              attrs: { value: [solidFill({ r: 1, g: 0, b: 0, a: 1 })] },
            },
          ],
        },
        {
          text: 'italic',
          marks: [
            { type: 'fontStyle', attrs: { value: 'italic' } },
            {
              type: 'lineHeight',
              attrs: { value: { unit: 'percent', value: 120 } },
            },
            { type: 'textDecoration', attrs: { value: 'underline' } },
            { type: 'textDecorationStyle', attrs: { value: 'wavy' } },
          ],
        },
      ],
    },
    {
      attrs: { textAlign: 'center', paragraphSpacing: 8 },
      runs: [
        {
          text: 'green',
          marks: [
            {
              type: 'fills',
              attrs: { value: [solidFill({ r: 0, g: 1, b: 0, a: 1 })] },
            },
          ],
        },
      ],
    },
  ]);

  const text = createNode('text', {
    transform: { x: 40, y: 40, width: 200, height: 80, rotation: 0 },
    text: {
      autoResize: 'auto-height',
      verticalAlign: 'top',
      textTruncation: 'none',
      maxLines: null,
      leadingTrim: 'none',
      hangingPunctuation: false,
      hangingList: false,
      doc,
    },
  });
  g.addNode(text, null);

  const buf = new DeltaSerializerV2(g, new LocalScene(g)).serializeBulk();
  return {
    bins: [{ file: 'v2-text.bin', buf }],
    expectedJson: dumpBuffersJsonV2([buf]),
  };
}

/**
 * `v2-advanced-sections`, exercises the four wire fields whose cross-language
 * round-trip was previously untested (verified only on ONE side each):
 *
 *   * a DASHED stroke (`dashCap: 'round'` + a `[6, 3]` dash pattern +
 *     `dashOffset` (phase) 2) pins stroke `cap` / `dash` intervals / `dash_phase`;
 *   * a `linear-dodge` blend dropShadow: pins the per-effect `blend_mode` byte;
 *   * an image with `fit: 'tile'` + `tileScale` 2.5: pins the IMAGE `TILE` flag
 *     block (previously only `crop` fixtures existed) and, with
 *     `scaling: 'pixelated'`, the block-less `PIXELATED` flag;
 *   * a componentSet (boolean + text + instanceSwap defs) → a variant → a
 *     variant-CHILD binding `visible` (componentProps REFS role) + an INSTANCE
 *     carrying `componentProperties` values (bool + text + swap-ref → all three
 *     PropValue kinds): pins the componentProps section (bit 128), both roles.
 *
 * Each field now appears in the canonical dump BOTH sides must agree on, so a
 * wrong reader offset diverges the dump instead of passing by mutual omission.
 */
function buildAdvancedSections(): Fixture {
  const g = createStandaloneSceneGraph();

  // 1. Dashed stroke (round cap, [6,3] pattern, phase 2) + a linear-dodge shadow.
  const dashed = createNode('rect', {
    transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
    strokes: {
      strokes: [
        {
          paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
          weight: uniformValue(2),
          opacity: 1,
          position: 'center',
          visible: true,
          dashCap: 'round',
          dashPattern: [6, 3],
          dashOffset: 2,
        },
      ],
    },
    effects: {
      effects: [
        {
          type: 'dropShadow',
          visible: true,
          blendMode: 'linear-dodge',
          color: { r: 1, g: 1, b: 1, a: 0.8 },
          offset: { x: 2, y: 2 },
          radius: 5,
          spread: 0,
        },
      ],
    },
  });
  g.addNode(dashed, null);

  // 2. Image with fit 'tile' + a non-default tileScale (→ the TILE flag block).
  const tiled = createNode('image', {
    transform: { x: 0, y: 60, width: 120, height: 90, rotation: 0 },
    image: {
      src: 'https://example.com/pattern.png',
      fit: 'tile',
      tileScale: 2.5,
      scaling: 'pixelated',
    },
  });
  g.addNode(tiled, null);

  // 3. Swap target: a componentSet with a default variant (the instanceSwap points here).
  const swapVariant = createNode('frame', {
    transform: { x: 500, y: 0, width: 20, height: 20, rotation: 0 },
  });
  g.addNode(swapVariant, null);
  const swapTarget = createNode('frame', {
    transform: { x: 500, y: 0, width: 20, height: 20, rotation: 0 },
    componentSet: { defaultVariantId: swapVariant.id, variantAxes: [] },
  });
  g.addNode(swapTarget, null);

  // 4. Source componentSet with three property defs (boolean, text, instanceSwap).
  const set = createNode('frame', {
    transform: { x: 200, y: 0, width: 80, height: 60, rotation: 0 },
    componentSet: { defaultVariantId: '', variantAxes: [] },
    componentPropertyDefs: {
      definitions: [
        { id: 'showLabel', name: 'Show', type: 'boolean', defaultValue: true },
        { id: 'label', name: 'Label', type: 'text', defaultValue: 'A' },
        {
          id: 'icon',
          name: 'Icon',
          type: 'instanceSwap',
          defaultValue: swapTarget.id,
        },
      ],
    },
  });
  g.addNode(set, null);

  const variant = createNode('frame', {
    transform: { x: 200, y: 0, width: 80, height: 60, rotation: 0 },
  });
  g.addNode(variant, set.id);
  g.updateComponent(variant.id, 'componentVariant', { coordinates: {} });
  g.updateComponent(set.id, 'componentSet', { defaultVariantId: variant.id });

  // Variant-CHILD binding its visibility to `showLabel` → the componentProps REFS role.
  const variantChild = createNode('rect', {
    transform: { x: 10, y: 10, width: 30, height: 20, rotation: 0 },
    fills: { fills: [solidFill({ r: 0, g: 0.6, b: 1, a: 1 }, { opacity: 1 })] },
    componentPropertyRefs: { visible: 'showLabel' },
  });
  g.addNode(variantChild, variant.id);

  // INSTANCE carrying values for all three defs: bool + text + swap (→ ref).
  const instance = createInstanceNode({
    transform: { x: 300, y: 200, width: 80, height: 60, rotation: 0 },
    componentSetId: set.id,
    variantId: variant.id,
  });
  g.addNode(instance, null);
  g.updateComponent(instance.id, 'componentProperties', {
    values: { showLabel: false, label: 'Hi', icon: swapTarget.id },
  });

  const buf = new DeltaSerializerV2(g, new LocalScene(g)).serializeBulk();
  return {
    bins: [{ file: 'v2-advanced-sections.bin', buf }],
    expectedJson: dumpBuffersJsonV2([buf]),
  };
}

/**
 * `v2-radial-shapes`, a parametric polygon + star whose compact parameters are
 * transported through RADIAL, tagged with their own wire kinds:
 *
 *   polygon: a sharp 5-gon with a solid red fill (`pointCount=5`, no ratio);
 *   star: a 6-point star (innerRatio 0.45) with a ROUNDED corner radius +
 *     smoothing (`pointCount=6`, `innerRatio=0.45`) + a solid blue fill + an
 *     inside stroke.
 *
 * The cross-language dump pins that the Rust reader decodes kind=polygon/star
 * (not "path"), decodes the exact parameters, and receives no PATH fallback.
 * Render-core derives the contour from that validated model and the live box.
 */
function buildRadialShapes(): Fixture {
  const g = createStandaloneSceneGraph();

  const polygon = createNode('polygon', {
    transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    radialShape: { pointCount: 5 },
    fills: { fills: [solidFill({ r: 1, g: 0, b: 0, a: 1 }, { opacity: 1 })] },
  });
  g.addNode(polygon, null);

  const star = createNode('star', {
    transform: { x: 160, y: 0, width: 120, height: 120, rotation: 0 },
    radialShape: { pointCount: 6, innerRatio: 0.45 },
    cornerRadius: { cornerRadius: uniformValue(8) },
    cornerSmoothing: { cornerSmoothing: 0.5 },
    fills: { fills: [solidFill({ r: 0, g: 0.4, b: 1, a: 1 }, { opacity: 1 })] },
    strokes: {
      strokes: [
        {
          paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
          weight: uniformValue(2),
          opacity: 1,
          position: 'inside',
          visible: true,
        },
      ],
    },
  });
  g.addNode(star, null);

  const buf = new DeltaSerializerV2(g, new LocalScene(g)).serializeBulk();
  return {
    bins: [{ file: 'v2-radial-shapes.bin', buf }],
    expectedJson: dumpBuffersJsonV2([buf]),
  };
}

/**
 * `v2-perside-stroke` (task 4.7): a rounded rect with a PER-SIDE stroke
 * (top 12 / right 4 / bottom 8 / left 6, inside-aligned, corner radius 16). The
 * serializer derives the stroke's `[outer, inner]` even-odd border contour via
 * the engine `borderRegion` and transports it through the PATH section AFTER the
 * paint (per-side flag @18 = 1). render-core decodes it into
 * `Stroke::border_contour` and FILLS it. The cross-language dump pins that the
 * TS writer and the Rust reader agree on the per-side wire (flag + trailing
 * contour block): the `fixtures_roundtrip` test additionally asserts the
 * decoded contour is two closed sub-paths.
 */
function buildPerSideStroke(): Fixture {
  const g = createStandaloneSceneGraph();

  const rect = createNode('rect', {
    transform: { x: 0, y: 0, width: 120, height: 80, rotation: 0 },
    cornerRadius: { cornerRadius: uniformValue(16) },
    strokes: {
      strokes: [
        {
          paint: { type: 'solid', color: { r: 0.1, g: 0.4, b: 0.9, a: 1 } },
          weight: perSideValue({ top: 12, right: 4, bottom: 8, left: 6 }),
          opacity: 1,
          position: 'inside',
          visible: true,
        },
      ],
    },
  });
  g.addNode(rect, null);

  const buf = new DeltaSerializerV2(g, new LocalScene(g)).serializeBulk();
  return {
    bins: [{ file: 'v2-perside-stroke.bin', buf }],
    expectedJson: dumpBuffersJsonV2([buf]),
  };
}

/**
 * `v2-programs`: program paints and effects (schema v16). A rect carries a
 * program fill whose four kinds of knob (number clamped to its max, colour,
 * point, toggle) flatten in spec order, a program stroke at its defaults and a
 * program effect between two built-in ones; a second rect names a program the
 * document does not define, in a fill and an effect, which go out as invisible
 * stand-ins holding their slots. The dump pins the paint type 7 payload, the
 * effect type 5 trailing payload and the interned program wire ids (`wave` 1,
 * `glow` 2) on both sides of the boundary.
 */
function buildPrograms(): Fixture {
  const g = createStandaloneSceneGraph();
  const wave: ProgramDefinition = {
    id: 'wave',
    name: 'Wave',
    role: 'fill',
    source: 'half4 main(float2 p) { return half4(1); }',
    inputs: [
      {
        name: 'speed',
        label: 'Speed',
        type: 'number',
        min: 0,
        max: 10,
        default: 1,
      },
      { name: 'tint', label: 'Tint', type: 'color', default: [1, 0, 0, 1] },
      { name: 'origin', label: 'Origin', type: 'point', default: [0.5, 0.25] },
      { name: 'on', label: 'On', type: 'toggle', default: true },
    ],
  };
  const glow: ProgramDefinition = {
    id: 'glow',
    name: 'Glow',
    role: 'effect',
    source:
      'uniform shader content; half4 main(float2 p) { return content.eval(p); }',
    inputs: [
      {
        name: 'amount',
        label: 'Amount',
        type: 'number',
        min: 0,
        max: 1,
        default: 0.5,
      },
    ],
    bleed: 8,
  };
  const definitions = new Map([wave, glow].map((def) => [def.id, def]));

  const rect = createNode('rect', {
    transform: { x: 0, y: 0, width: 120, height: 80, rotation: 0 },
    fills: {
      fills: [
        {
          paint: {
            type: 'program',
            programId: 'wave',
            inputs: { speed: 20, tint: [0, 0.5, 1, 1], on: false },
          },
          opacity: 0.75,
          visible: true,
        },
      ],
    },
    strokes: {
      strokes: [
        {
          paint: { type: 'program', programId: 'wave', inputs: {} },
          weight: uniformValue(3),
          opacity: 1,
          position: 'inside',
          visible: true,
        },
      ],
    },
    effects: {
      effects: [
        { type: 'blur', visible: true, radius: 2 },
        {
          type: 'program',
          programId: 'glow',
          inputs: { amount: 0.25 },
          visible: true,
        },
        {
          type: 'dropShadow',
          visible: true,
          color: { r: 0, g: 0, b: 0, a: 0.5 },
          offset: { x: 0, y: 4 },
          radius: 6,
        },
      ],
    },
  });
  g.addNode(rect, null);
  const undefinedUser = createNode('rect', {
    transform: { x: 160, y: 0, width: 60, height: 60, rotation: 0 },
    fills: {
      fills: [
        {
          paint: { type: 'program', programId: 'missing', inputs: {} },
          opacity: 1,
          visible: true,
        },
        solidFill({ r: 0, g: 0.5, b: 1, a: 1 }, { opacity: 1 }),
      ],
    },
    effects: {
      effects: [
        { type: 'program', programId: 'missing', inputs: {}, visible: true },
      ],
    },
  });
  g.addNode(undefinedUser, null);

  const buf = new DeltaSerializerV2(
    g,
    new LocalScene(g),
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    {
      definitions: {
        get: (id) => definitions.get(id),
        subscribe: () => () => {},
      },
    },
  ).serializeBulk();
  return {
    bins: [{ file: 'v2-programs.bin', buf }],
    expectedJson: dumpBuffersJsonV2([buf]),
  };
}

/**
 * `v2-autolayout-resolved` (EXT-2): layout policy remains TypeScript-only.
 * The real geometry projection resolves a constrained wrapping row, including
 * wrapped lines, and ONLY those resulting
 * transforms and the established child order cross the existing v2 wire.
 */
function buildAutolayoutResolved(): Fixture {
  const graph = createStandaloneSceneGraph();
  const frame = createNode('frame', {
    transform: { x: 0, y: 0, width: 140, height: 1 },
    children: {
      flexLayout: {
        ...DEFAULT_FLEX_LAYOUT,
        direction: 'horizontal',
        alignment: { horizontal: 'start', vertical: 'start' },
        padding: { top: 10, right: 10, bottom: 10, left: 10 },
        distribution: { mode: 'packed', gap: 10 },
        sizing: { horizontal: 'fixed', vertical: 'hug' },
        wrap: true,
      },
    },
  });
  graph.addNode(frame);
  const firstTall = createNode('rect', {
    transform: { x: 500, y: 500, width: 60, height: 40 },
  });
  const firstShort = createNode('rect', {
    transform: { x: 500, y: 500, width: 50, height: 20 },
  });
  const secondTall = createNode('rect', {
    transform: { x: 500, y: 500, width: 70, height: 30 },
  });
  const secondPinned = createNode('rect', {
    transform: { x: 500, y: 500, width: 40, height: 10 },
    layoutChild: {
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
      participation: 'flow',
      bounds: { horizontal: {}, vertical: {} },
    },
  });
  for (const child of [firstTall, firstShort, secondTall, secondPinned]) {
    graph.addNode(child, frame.id);
  }

  const projection = new SceneGeometryProjection();
  const first = projection.project(graphGeometryRead(graph));
  expect(first.diagnostics).toEqual([]);
  writeGeometryPlan(graph, first.patches);
  expect(graph.getNode(frame.id)?.components.transform).toMatchObject({
    width: 140,
    height: 100,
  });
  expect(graph.getNode(firstTall.id)?.components.transform).toMatchObject({
    x: 10,
    y: 10,
  });
  expect(graph.getNode(firstShort.id)?.components.transform).toMatchObject({
    x: 80,
    y: 10,
  });
  expect(graph.getNode(secondTall.id)?.components.transform).toMatchObject({
    x: 10,
    y: 60,
  });
  expect(graph.getNode(secondPinned.id)?.components.transform).toMatchObject({
    x: 90,
    y: 60,
  });

  const second = projection.project(graphGeometryRead(graph));
  expect(second.diagnostics).toEqual([]);
  expect(second.patches.size).toBe(0);

  const buf = new DeltaSerializerV2(
    graph,
    new LocalScene(graph),
  ).serializeBulk();
  const expectedJson = dumpBuffersJsonV2([buf]);
  expect(expectedJson).not.toMatch(/wrap|alignSelf|autoLayout|layoutChild/);
  return {
    bins: [{ file: 'v2-autolayout-resolved.bin', buf }],
    expectedJson,
  };
}

/**
 * `v2-autolayout-transformed`: a current-Flex hug container whose single
 * 100×80 child is rotated 45°. The parent-axis reservation is 90√2 square;
 * the corrected child origin makes the painted diamond touch all four sides.
 * Rust consumes this exact TS-resolved bulk buffer in a CPU raster test.
 */
function buildAutolayoutTransformed(): Fixture {
  const graph = createStandaloneSceneGraph();
  const frame = createNode('frame', {
    transform: { x: 10, y: 10, width: 1, height: 1, rotation: 0 },
    fills: { fills: [] },
    children: {
      clipContent: false,
      flexLayout: {
        mode: 'flex',
        direction: 'horizontal',
        sizing: { horizontal: 'hug', vertical: 'hug' },
        alignment: { horizontal: 'start', vertical: 'start' },
        distribution: { mode: 'packed', gap: 0 },
        wrap: false,
        counterAxis: { mode: 'auto' },
        stacking: 'last-on-top',
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        strokesIncludedInLayout: true,
      },
    },
  });
  graph.addNode(frame);
  const child = createNode('rect', {
    transform: { x: 0, y: 0, width: 100, height: 80, rotation: 45 },
    fills: {
      fills: [solidFill({ r: 1, g: 0, b: 0, a: 1 }, { opacity: 1 })],
    },
  });
  graph.addNode(child, frame.id);

  const projection = new SceneGeometryProjection();
  const first = projection.project(graphGeometryRead(graph));
  expect(first.diagnostics).toEqual([]);
  writeGeometryPlan(graph, first.patches);
  expect(graph.getNode(frame.id)?.components.transform).toMatchObject({
    x: 10,
    y: 10,
    width: 127.27922061357856,
    height: 127.27922061357856,
  });
  expect(graph.getNode(child.id)?.components.transform).toMatchObject({
    x: 13.639610306789272,
    y: 23.639610306789272,
    width: 100,
    height: 80,
    rotation: 45,
  });
  expect(projection.project(graphGeometryRead(graph)).patches.size).toBe(0);

  const buf = new DeltaSerializerV2(
    graph,
    new LocalScene(graph),
  ).serializeBulk();
  return {
    bins: [{ file: 'v2-autolayout-transformed.bin', buf }],
    expectedJson: dumpBuffersJsonV2([buf]),
  };
}

/**
 * `chrome`: the chrome CHANNEL fixture (a SEPARATE wire from the scene delta).
 * Encodes a known `FlatChromeState` (a marquee + a two-ring hover contour +
 * 2 snap lines + a label "Frame 1"
 * + a cursor "Ann" + a corner-handle record + a path-vertex record + two measure
 * lines, the second carrying the 7c.3 equalMark flag, + a 7f.3 remote-selection
 * box in a peer color + two 9b.12 pen-guide records (a rubber band + a hint+connect
 * affordance) + two L2b layout-grid bands (a 2-column grid's vertical world bands))
 * via the TS `serializeChrome` encoder. The Rust `chrome_roundtrip` integration test reads
 * these bytes,
 * `decode_chrome`s them,
 * and asserts the decoded content: the TS-encode ↔ Rust-decode proof for the
 * chrome boundary.
 */
function buildChromeState(): FlatChromeState {
  return {
    animations: [
      {
        id: 'fixture',
        instanceId: 7,
        generation: 3,
        clipId: 2,
        elapsedMs: 25.5,
        placement: {
          kind: 'screen',
          worldAnchor: [3, 4],
          offsetCssPx: [5, 6],
          sizeCssPx: [8, 8],
          rotation: 0.25,
        },
        tints: [0x2563ebff, 0xffffff80],
        reducedMotion: false,
        visibility: 'labels',
      },
    ],
    selection: [
      {
        // A SHEARED selection box (rotation AND skew, both in radians): a
        // multi-selection resize turns a member sitting at an angle into a
        // parallelogram, and the outline has to follow it. Distinct from
        // `rotation` so a swapped pair of offsets cannot pass.
        bbox: { x: 10, y: 20, w: 100, h: 50, rotation: 0.5, skew: -0.25 },
        usesComponentAccent: true,
        isPrimary: true,
        showHandles: true,
        isDropTarget: false,
        handleMask: 0xff,
      },
    ],
    snapLines: [
      {
        axis: 0,
        value: 12.5,
        from: 20,
        to: 80,
        contacts: [
          { x: 12.5, y: 20 },
          { x: 12.5, y: 80 },
        ],
      },
      { axis: 1, value: 42, from: 0, to: 500, contacts: [] },
    ],
    marquee: { x: 5, y: 6, w: 7, h: 8 },
    // A populated hover CONTOUR: exercises the variable-length hover group
    // POPULATED across the wire. Two rings, so the ring boundary rides the wire
    // too: a curved outer one whose first vertex carries both handles, and a
    // straight inner one (the hole) whose vertices carry none. Handle endpoints
    // are ABSOLUTE world points, distinct from their anchors, so a reader that
    // treated them as offsets could not pass.
    hover: {
      contour: [
        {
          ax: 11,
          ay: 22,
          inX: 5,
          inY: 20,
          outX: 17,
          outY: 24,
          hasIn: true,
          hasOut: true,
          startsSubPath: true,
        },
        {
          ax: 44,
          ay: 66,
          inX: 38,
          inY: 64,
          outX: 0,
          outY: 0,
          hasIn: true,
          hasOut: false,
          startsSubPath: false,
        },
        {
          ax: 20,
          ay: 30,
          inX: 0,
          inY: 0,
          outX: 0,
          outY: 0,
          hasIn: false,
          hasOut: false,
          startsSubPath: true,
        },
        {
          ax: 30,
          ay: 40,
          inX: 0,
          inY: 0,
          outX: 0,
          outY: 0,
          hasIn: false,
          hasOut: false,
          startsSubPath: false,
        },
      ],
      usesComponentAccent: false,
    },
    labels: [
      // A plain container name on a SLANTED edge, so the cross-language fixture
      // pins a placement no axis-aligned box could have produced.
      {
        anchorX: 1,
        anchorY: 2,
        tangentX: 0.6,
        tangentY: 0.8,
        normalX: 0.8,
        normalY: -0.6,
        gapPx: 6,
        fontSize: 11,
        color: 0xffffffff,
        align: 'start',
        text: 'Frame 1',
      },
      // The selection size badge: the other presentation kind, centred, with its
      // own gap.
      {
        anchorX: -3.5,
        anchorY: 7.25,
        tangentX: 1,
        tangentY: 0,
        normalX: 0,
        normalY: 1,
        gapPx: 8,
        fontSize: 10,
        color: 0x0d99ffff,
        align: 'center',
        text: '120 × 64',
      },
    ],
    cursors: [{ x: 30, y: 40, color: 0xff00ffff, name: 'Ann' }],
    cornerHandles: [
      {
        x: 10,
        y: 20,
        w: 100,
        h: 50,
        rotation: 0.5,
        skew: -0.25,
        radii: [4, 8, 12, 16],
      },
    ],
    pathVertices: [
      {
        ax: 200,
        ay: 210,
        inX: 190,
        inY: 205,
        outX: 215,
        outY: 218,
        hasIn: true,
        hasOut: true,
      },
    ],
    measureLines: [
      { x1: 50, y1: 60, x2: 150, y2: 60, startTick: true, endTick: true },
      // An equal-spacing segment (7c.3): the equalMark flag bit set; pins the
      // TS-write ↔ Rust-decode of the new bit cross-language.
      {
        x1: 50,
        y1: 80,
        x2: 150,
        y2: 80,
        startTick: true,
        endTick: false,
        equalMark: true,
      },
    ],
    // Remote collaborators' selection boxes (7f.3), each in their own color: pins
    // the TS-write ↔ Rust-decode of the new remoteSelectionRecord cross-language.
    remoteSelections: [
      { x: 70, y: 80, w: 60, h: 40, rotation: 0.3, color: 0x33cc88ff },
    ],
    // Pen-creation affordances (9b.12): a rubber-band segment + a hint+connect
    // affordance; pins the TS-write ↔ Rust-decode of the new penGuideRecord
    // cross-language.
    penGuides: [
      {
        x1: 300,
        y1: 310,
        x2: 330,
        y2: 340,
        isRubberBand: true,
        isHint: false,
        isConnect: false,
      },
      {
        x1: 300,
        y1: 310,
        x2: 0,
        y2: 0,
        isRubberBand: false,
        isHint: true,
        isConnect: true,
      },
    ],
    // Layout-grid overlay bands (L2b): a 2-column grid's two vertical world bands;
    // pins the TS-write ↔ Rust-decode of the new APPENDED layoutGridRecord group
    // cross-language (proving the append sits at the position the Rust reader walks).
    layoutGrids: [
      { x: 400, y: 410, w: 20, h: 200, color: 0xff000033 },
      { x: 440, y: 410, w: 20, h: 200, color: 0xff000033 },
    ],
    autoLayoutMarks: (
      [
        'content-dash',
        'gap-band',
        'gap-handle',
        'padding-handle',
        'insertion-slot',
      ] as const
    ).map((kind, index) => ({
      kind,
      points: [
        { x: -10.5, y: 20 },
        { x: 5, y: -7.25 },
        { x: 9, y: 11 },
        { x: -3, y: 8 },
      ],
      color: index % 2 ? 0xff55aa88 : 0x0d99ffff,
      state: index % 2 ? 'quiet' : 'emphasized',
    })),
    componentSetOutlines: [{ x: 11, y: 12, w: 130, h: 90 }],
    selectionColor: 0x0d99ffff,
    componentSelectionColor: 0x7b61ffff,
    theme: 'dark',
  };
}

describe('cross-language chrome fixture (generator + drift guard)', () => {
  it(`chrome: ${UPDATE ? 'writes' : 'matches committed'} fixture`, () => {
    // The chrome channel is not a scene-delta pool dump: emit only the .bin.
    reconcileBinary('chrome.bin', serializeChrome(buildChromeState()));
  });
});

describe('cross-language v2 delta fixtures (generator + drift guard)', () => {
  const fixtures: Record<string, () => Fixture> = {
    'v2-mixed-kinds': buildMixedKinds,
    'v2-reorder-after-bulk': buildReorderAfterBulk,
    'v2-remove-cascade-with-sections': buildRemoveCascadeWithSections,
    'v2-instance-snapshot': buildInstanceSnapshot,
    'v2-text': buildText,
    'v2-advanced-sections': buildAdvancedSections,
    'v2-radial-shapes': buildRadialShapes,
    'v2-perside-stroke': buildPerSideStroke,
    'v2-programs': buildPrograms,
    'v2-autolayout-resolved': buildAutolayoutResolved,
    'v2-autolayout-transformed': buildAutolayoutTransformed,
  };

  for (const [name, build] of Object.entries(fixtures)) {
    it(`${name}: ${UPDATE ? 'writes' : 'matches committed'} fixture`, () => {
      reconcileFixture(name, build());
    });
  }
});

/**
 * `v2-nested-instances`, a leaf three instances deep that each instance around
 * it changes: the layers it keeps, a size, a place and the variant it shows.
 * `shown.json` holds where the instance tree puts every rectangle; render-core's
 * `nested_instances_paint_where_the_instance_tree_shows_them` paints the delta
 * and looks for them there.
 */
it('v2-nested-instances: fixture with the boxes the instance tree shows', () => {
  const scene = nestedInstanceScene({ leaf: 'leaves' });
  const fills = field('fills', 'fills');
  const width = field('transform', 'width');
  scene.keep('leaf', [
    instanceOverride('dot', fills, [fill(0.2)]),
    instanceOverride('bar', fills, [fill(0.9)]),
    instanceOverride('dot', field('transform', 'height'), 14),
  ]);
  scene.keep('card', [
    instanceOverride('leaf', field('instance', 'variantId'), 'leafWide'),
    instanceOverride('leaf/bar', fills, [fill(0.4)]),
    instanceOverride('leaf/dot', width, 30),
  ]);
  scene.keep('root', [
    instanceOverride('', width, 220),
    instanceOverride('card', width, 200),
    instanceOverride('card/leaf/dot', width, 20),
    instanceOverride('card/leaf/badge', field('transform', 'x'), 140),
    instanceOverride('card/leaf/badge', width, 24),
    instanceOverride('card/leaf/badge', fills, [fill(0.6)]),
  ]);
  const bulk = scene.serializer.serializeBulk();
  reconcileFixture('v2-nested-instances', {
    bins: [{ file: 'v2-nested-instances.bin', buf: bulk }],
    expectedJson: dumpBuffersJsonV2([bulk]),
  });
  reconcileJson(
    'v2-nested-instances.shown.json',
    JSON.stringify({
      root: scene.serializer.internedId('root'),
      rects: shownRects(scene),
    }),
  );
  scene.serializer.dispose();
});

// Explicit precise changes here attest a baseline in this standalone wire fixture.
// Product admission is exercised independently through actual binding receipts.
it('v2-position-retained: actual serializer fixture retains untouched sections', () => {
  const graph = createStandaloneSceneGraph();
  for (const type of ['text', 'image', 'path', 'frame', 'rect'] as const)
    graph.addNode(createNode(type));
  const local = new LocalScene(graph),
    serializer = new DeltaSerializerV2(graph, local);
  const bulk = serializer.serializeBulk();
  graph.getRecentNodeChanges();
  for (const id of graph.getRootIds())
    graph.updateComponent(id, 'transform', { x: 0.173, y: -0.211 });
  const changes = drainNodeChanges(graph);
  const position = serializer.serializeIncremental(changes.nodes, changes);
  reconcileFixture('v2-position-retained', {
    bins: [
      { file: 'v2-position-retained.bulk.bin', buf: bulk },
      { file: 'v2-position-retained.delta.bin', buf: position },
    ],
    expectedJson: dumpBuffersJsonV2([bulk, position]),
  });
  serializer.dispose();
});

it('v2-fills-retained: a previewed repaint retains everything but the fills', () => {
  const graph = createStandaloneSceneGraph();
  graph.addNode(
    createNode('text', {
      text: {
        ...createNode('text').components.text!,
        doc: buildTextDocFragment(
          ['Two', 'lines'].map((text) => ({ runs: [{ text, marks: [] }] })),
        ),
      },
    }),
  );
  for (const type of ['path', 'frame', 'rect'] as const)
    graph.addNode(createNode(type));
  const local = new LocalScene(graph),
    serializer = new DeltaSerializerV2(graph, local);
  const bulk = serializer.serializeBulk();
  const owner = local.forOwner(Symbol('preview'));
  for (const id of graph.getRootIds())
    owner.overrideNode(id, {
      fills: { fills: [solidFill({ r: 0.2, g: 0.4, b: 0.6, a: 1 })] },
    });
  const fills = serializer.serializeIncremental();
  expect(new DataView(fills).getUint8(HEADER_SIZE)).toBe(OPS.FILLS);
  reconcileFixture('v2-fills-retained', {
    bins: [
      { file: 'v2-fills-retained.bulk.bin', buf: bulk },
      { file: 'v2-fills-retained.delta.bin', buf: fills },
    ],
    expectedJson: dumpBuffersJsonV2([bulk, fills]),
  });
  serializer.dispose();
});
