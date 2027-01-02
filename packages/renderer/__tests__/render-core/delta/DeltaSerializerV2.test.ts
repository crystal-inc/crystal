import { uniformValue, perCornerValue } from '@repo/shared';
import { afterEach, describe, it, expect, vi } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
  createTestNode,
} from '@repo/engine/testing';
import {
  componentLayerId,
  LocalScene,
  type ComponentIndexReader,
  type ComponentIndexChange,
  type ComponentIndexChangeSource,
} from '@repo/engine/scene';
import {
  buildTextDocFragment,
  DEFAULT_TEXT_CREATION_PROPERTIES,
  createInstanceNode,
  createNode,
  setPlainTextOnYFragment,
} from '@repo/engine/nodes';
import {
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
} from '@repo/engine/serialization';
import { solidFill } from '@repo/paint';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import { DeltaWireRegistry } from '../../../src/render-core/delta/deltaWireRegistry';
import { collectInstanceOverrideWire } from '../../../src/render-core/delta/instanceOverrideWire';
import { flattenInstanceComponentProps } from '../../../src/render-core/delta/componentPropsWire';
import { fontAlias } from '../../../src/render-core/channels/registerFont';
import {
  DecodedPoolV2,
  applyDeltaV2ToPool,
  dumpPoolJsonV2,
} from './_deltaDecodeV2';
import {
  DELTA_V2_VERSION,
  HEADER_SIZE,
  RECORD_TAG_V2_SIZE,
  UPSERT_CORE_SIZE,
  CORE_OFFSETS,
  KINDS_V2,
  PAINT_TYPES,
  IMAGE_FITS,
  EFFECT_TYPES,
  BLEND_MODES,
  SECTION_BITS,
  STROKE_CAPS,
  CORE_FLAGS,
  OPS,
  HEADER_FLAGS,
  INSTANCE_OVERRIDE_HEADER_SIZE,
  INSTANCE_OVERRIDE_CORE_FLAGS,
  INSTANCE_OVERRIDE_RECORD_OFFSETS,
  INSTANCE_OVERRIDE_RECORD_SIZE,
} from '../../../src/render-core/generated/deltaLayoutV2';
import { setActiveTextLayoutMetricsProvider } from '../../../src/text-metrics';

afterEach(() => setActiveTextLayoutMetricsProvider(null));

/** Byte offset of the first record's body inside a buffer. */
const FIRST_BODY_OFF = HEADER_SIZE + RECORD_TAG_V2_SIZE;

interface DecodedRecord {
  op: number;
  bodyOff: number;
  bodyLen: number;
}

/**
 * Walk the record stream via each tag's bodyLen. Implicitly validates the
 * bodyLen chaining: a wrong length would desync every subsequent record.
 */
function readRecords(view: DataView): DecodedRecord[] {
  const count = view.getUint32(6, true);
  const records: DecodedRecord[] = [];
  let off = HEADER_SIZE;
  for (let i = 0; i < count; i++) {
    const op = view.getUint8(off);
    const bodyLen = view.getUint32(off + 4, true);
    records.push({ op, bodyOff: off + RECORD_TAG_V2_SIZE, bodyLen });
    off += RECORD_TAG_V2_SIZE + bodyLen;
  }
  expect(off).toBe(view.byteLength); // records exactly fill the buffer
  return records;
}

/** Index into a decoded record list with a hard guard (noUncheckedIndexedAccess). */
function recordAt(
  records: readonly DecodedRecord[],
  index: number,
): DecodedRecord {
  const record = records[index];
  if (record === undefined) throw new Error(`no record at index ${index}`);
  return record;
}

describe('DeltaSerializerV2', () => {
  it('exposes only the revision of the exact effective text payload last emitted', () => {
    const g = createStandaloneSceneGraph();
    const text = createNode('text', {
      transform: { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
      text: {
        autoResize: 'fixed',
        verticalAlign: 'top',
        textTruncation: 'none',
        maxLines: null,
        leadingTrim: 'none',
        hangingPunctuation: false,
        hangingList: false,
        doc: buildTextDocFragment([
          { runs: [{ text: 'AV fi To', marks: [] }] },
        ]),
      },
    });
    g.addNode(text);
    const serializer = new DeltaSerializerV2(g, new LocalScene(g));

    expect(serializer.expectedTextLayoutRevision(text.id)).toBeNull();
    serializer.serializeBulk();
    expect(serializer.expectedTextLayoutRevision(text.id)).toBe(1);

    const liveText = g.getNode(text.id)?.components.text;
    expect(liveText).toBeDefined();
    setPlainTextOnYFragment(liveText!.doc, 'Привет AV To fi');
    expect(serializer.expectedTextLayoutRevision(text.id)).toBeNull();

    serializer.serializeIncremental();
    expect(serializer.expectedTextLayoutRevision(text.id)).toBe(2);

    g.updateComponent(text.id, 'transform', { width: 120 });
    expect(serializer.expectedTextLayoutRevision(text.id)).toBeNull();

    serializer.serializeIncremental();
    expect(serializer.expectedTextLayoutRevision(text.id)).toBe(3);

    serializer.serializeBulk();
    expect(serializer.expectedTextLayoutRevision(text.id)).toBe(1);
  });

  it('restarts a descendant text revision after its retired subtree returns', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame');
    frame.id = 'revision-frame';
    const text = createNode('text', {
      text: {
        autoResize: 'fixed',
        verticalAlign: 'top',
        textTruncation: 'none',
        maxLines: null,
        leadingTrim: 'none',
        hangingPunctuation: false,
        hangingList: false,
        doc: buildTextDocFragment([
          { runs: [{ text: 'restored child', marks: [] }] },
        ]),
      },
    });
    text.id = 'revision-text';
    g.addNode(frame);
    g.addNode(text, frame.id);
    const localScene = new LocalScene(g);
    const overlay = localScene.forOwner('revision-test');
    const serializer = new DeltaSerializerV2(g, localScene);

    serializer.serializeBulk();
    expect(serializer.expectedTextLayoutRevision(text.id)).toBe(1);

    overlay.setHidden(frame.id, true);
    serializer.serializeIncremental();
    overlay.setHidden(frame.id, false);
    serializer.serializeIncremental();

    expect(serializer.expectedTextLayoutRevision(text.id)).toBe(1);
  });

  it('serializes an image fill through the existing image-reference payload', () => {
    const g = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 80, rotation: 0 },
      fills: {
        fills: [
          {
            paint: {
              type: 'image',
              imageHash: 'stored-image',
              scaleMode: 'crop',
              adjustments: {
                exposure: 0.25,
                contrast: -0.5,
                saturation: 0.5,
                temperature: 0,
                tint: -0.25,
                highlights: 0.25,
                shadows: -0.5,
              },
              cropTransform: [0.5, 0, 0.25, 0, 0.5, 0.125],
            },
            opacity: 1,
            visible: true,
          },
        ],
      },
    });
    g.addNode(rect);
    const serializer = new DeltaSerializerV2(g, new LocalScene(g));
    const pool = new DecodedPoolV2();

    applyDeltaV2ToPool(pool, serializer.serializeBulk());

    const decoded = pool.get(serializer.internedId(rect.id)!);
    expect(decoded?.fills[0]?.paint).toEqual({
      type: PAINT_TYPES.image,
      assetId: 1,
      fit: IMAGE_FITS.crop,
      adjust: [0.25, -0.5, 0.5, 0, -0.25, 0.25, -0.5],
      crop: [0.5, 0, 0.25, 0, 0.5, 0.125],
      tileScale: null,
      pixelated: false,
    });
  });

  it.each([
    ['rotation', 41, { rotation: 41, skew: -13 }],
    ['skew', 22, { rotation: 17, skew: 22 }],
  ] as const)(
    'serializes both flat transform basis fields after a partial %s update',
    (field, value, expected) => {
      const g = createStandaloneSceneGraph();
      const node = createNode('rect', {
        transform: {
          x: 1,
          y: 2,
          width: 30,
          height: 40,
          rotation: 17,
          skew: -13,
        },
      });
      g.addNode(node);
      g.updateComponent(node.id, 'transform', { [field]: value });

      const view = new DataView(
        new DeltaSerializerV2(g, new LocalScene(g)).serializeBulk(),
      );

      expect(
        view.getFloat32(FIRST_BODY_OFF + CORE_OFFSETS.rotation, true),
      ).toBe(expected.rotation);
      expect(view.getFloat32(FIRST_BODY_OFF + CORE_OFFSETS.skew, true)).toBe(
        expected.skew,
      );
    },
  );

  it('serializes an ellipse with two fills (solid under linear gradient)', () => {
    const g = createStandaloneSceneGraph();
    g.addNode(
      createTestNode('ellipse', {
        fills: {
          fills: [
            solidFill({ r: 1, g: 0, b: 0, a: 1 }, { opacity: 0.5 }),
            {
              paint: {
                type: 'linear-gradient',
                angle: 45,
                stops: [
                  {
                    id: 'stop-0',
                    position: 0,
                    color: { r: 0, g: 0, b: 1, a: 1 },
                  },
                  {
                    id: 'stop-1',
                    position: 1,
                    color: { r: 0, g: 0, b: 1, a: 0 },
                  },
                ],
              },
              opacity: 1,
              visible: true,
            },
          ],
        },
      }),
      null,
    );
    const buf = new DeltaSerializerV2(g, new LocalScene(g)).serializeBulk();
    const view = new DataView(buf);
    // Header sanity: magic + version 2 + BULK flag.
    expect(
      String.fromCharCode(
        view.getUint8(0),
        view.getUint8(1),
        view.getUint8(2),
        view.getUint8(3),
      ),
    ).toBe('GLZD');
    expect(view.getUint16(4, true)).toBe(DELTA_V2_VERSION);
    expect(view.getUint16(10, true) & HEADER_FLAGS.BULK).toBe(
      HEADER_FLAGS.BULK,
    );

    const body = HEADER_SIZE + RECORD_TAG_V2_SIZE;
    expect(view.getUint8(body + CORE_OFFSETS.kind)).toBe(KINDS_V2.ellipse);
    expect(
      view.getUint16(body + CORE_OFFSETS.sectionMask, true) &
        SECTION_BITS.fills,
    ).toBeTruthy();
    const fills = body + UPSERT_CORE_SIZE; // first section starts right after CORE
    expect(view.getUint16(fills, true)).toBe(2); // fill count
    // fill[0]: solid, STRAIGHT alpha; opacity NOT premultiplied into rgba:
    const f0 = fills + 2;
    expect(
      view.getUint8(f0 + 8 /* paintType after visible,blend,pad2,opacity */),
    ).toBe(PAINT_TYPES.solid);
    expect(view.getFloat32(f0 + 4, true)).toBeCloseTo(0.5); // fill.opacity as its own field
    expect(view.getUint32(f0 + 9, true)).toBe(0xff0000ff); // alpha byte = color.a only
    // fill[1]: linear gradient, stopCount + straight-alpha stops + angle param.
    const f1 = f0 + 8 + 5; // fill header (8) + solid paint (1 + 4)
    expect(view.getUint8(f1 + 8)).toBe(PAINT_TYPES.linear);
    expect(view.getUint16(f1 + 9, true)).toBe(2); // stop count
    expect(view.getFloat32(f1 + 11, true)).toBe(0); // stop[0].position
    expect(view.getUint32(f1 + 15, true)).toBe(0x0000ffff); // stop[0] opaque blue
    expect(view.getFloat32(f1 + 19, true)).toBe(1); // stop[1].position
    expect(view.getUint32(f1 + 23, true)).toBe(0x0000ff00); // stop[1] alpha 0 (straight)
    expect(view.getFloat32(f1 + 27, true)).toBe(45); // linear angle param
  });

  it("fill blend 'linear-burn' encodes to wire byte 18 (mirrors linear-dodge → 17)", () => {
    const g = createStandaloneSceneGraph();
    g.addNode(
      createTestNode('rect', {
        fills: {
          fills: [
            {
              ...solidFill({ r: 0, g: 0, b: 0, a: 1 }),
              blendMode: 'linear-dodge',
            },
            {
              ...solidFill({ r: 1, g: 1, b: 1, a: 1 }),
              blendMode: 'linear-burn',
            },
          ],
        },
      }),
      null,
    );
    const view = new DataView(
      new DeltaSerializerV2(g, new LocalScene(g)).serializeBulk(),
    );
    const fills = FIRST_BODY_OFF + UPSERT_CORE_SIZE; // first section right after CORE
    expect(view.getUint16(fills, true)).toBe(2); // fill count
    // fill[0] header: visible u8 + blendMode u8 → the additive twin is 17.
    const f0 = fills + 2;
    expect(view.getUint8(f0 + 1)).toBe(BLEND_MODES['linear-dodge']);
    expect(view.getUint8(f0 + 1)).toBe(17);
    // fill[1] follows: header(8) + solid paint(type u8 + rgba u32 = 5) = 13.
    const f1 = f0 + 8 + 5;
    expect(view.getUint8(f1 + 1)).toBe(BLEND_MODES['linear-burn']);
    expect(view.getUint8(f1 + 1)).toBe(18);
  });

  it('keeps structural child order independent from auto-layout paint order', () => {
    const g = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      children: {
        clipContent: false,
        flexLayout: {
          mode: 'flex',
          direction: 'horizontal',
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
          alignment: { horizontal: 'start', vertical: 'start' },
          distribution: { mode: 'packed', gap: 0 },
          wrap: false,
          counterAxis: { mode: 'auto' },
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
          stacking: 'first-on-top',
          strokesIncludedInLayout: true,
        },
      },
    });
    const first = createTestNode('rect');
    const last = createTestNode('rect');
    g.addNode(frame);
    g.addNode(first, frame.id);
    g.addNode(last, frame.id);
    const serializer = new DeltaSerializerV2(g, new LocalScene(g));
    const pool = new DecodedPoolV2();

    applyDeltaV2ToPool(pool, serializer.serializeBulk());

    expect(g.getChildIds(frame.id)).toEqual([first.id, last.id]);
    expect(pool.childrenOf(serializer.internedId(frame.id)!)).toEqual([
      serializer.internedId(last.id),
      serializer.internedId(first.id),
    ]);

    g.updateComponent(frame.id, 'children', {
      flexLayout: {
        ...g.getNode(frame.id)!.components.children!.flexLayout!,
        stacking: 'last-on-top',
      },
    });
    applyDeltaV2ToPool(pool, serializer.serializeIncremental());
    expect(pool.childrenOf(serializer.internedId(frame.id)!)).toEqual([
      serializer.internedId(first.id),
      serializer.internedId(last.id),
    ]);
  });

  it('expands one dirty auto-layout island once for a batch of sibling changes', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      children: {
        clipContent: false,
        flexLayout: {
          mode: 'flex',
          direction: 'horizontal',
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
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
    const children = Array.from({ length: 24 }, () => createTestNode('rect'));
    for (const child of children) graph.addNode(child, frame.id);
    const serializer = new DeltaSerializerV2(graph, new LocalScene(graph));
    serializer.serializeBulk();
    const childReads = vi.spyOn(graph, 'getChildIds');

    serializer.serializeIncremental(new Set(children.map((child) => child.id)));

    const frameReads = childReads.mock.calls.filter(
      ([nodeId]) => nodeId === frame.id,
    );
    expect(frameReads).toHaveLength(2);
  });

  it('emits exact child order for middle insertion and reorder, but no redundant append record', () => {
    const g = createStandaloneSceneGraph();
    const frame = createTestNode('frame');
    g.addNode(frame, null);
    const a = createTestNode('rect');
    const b = createTestNode('rect');
    g.addNode(a, frame.id);

    const s = new DeltaSerializerV2(g, new LocalScene(g));
    s.serializeBulk();

    g.addNode(b, frame.id);
    const appended = readRecords(new DataView(s.serializeIncremental()));
    expect(appended.filter((record) => record.op === OPS.REORDER)).toHaveLength(
      0,
    );

    // Insert mid-list: the mirror's upsert APPENDS, so [a, b, c] is what it
    // would predictably hold; the true order [a, c, b] needs a REORDER.
    const c = createTestNode('rect');
    g.addNode(c, frame.id, 1);

    const view = new DataView(s.serializeIncremental());
    const records = readRecords(view);
    const upserts = records.filter((r) => r.op === OPS.UPSERT);
    expect(upserts).toHaveLength(1); // the new node
    expect(
      view.getUint32(recordAt(upserts, 0).bodyOff + CORE_OFFSETS.id, true),
    ).toBe(s.internedId(c.id));

    const reorders = records.filter((r) => r.op === OPS.REORDER);
    expect(reorders).toHaveLength(1);
    const { bodyOff } = recordAt(reorders, 0);
    expect(view.getUint32(bodyOff, true)).toBe(s.internedId(frame.id));
    expect(view.getUint32(bodyOff + 4, true)).toBe(3);
    const ids = [
      view.getUint32(bodyOff + 8, true),
      view.getUint32(bodyOff + 12, true),
      view.getUint32(bodyOff + 16, true),
    ];
    expect(ids).toEqual([
      s.internedId(a.id),
      s.internedId(c.id),
      s.internedId(b.id),
    ]);

    g.reorderChildren(frame.id, [c.id, a.id, b.id]);
    const reorderedView = new DataView(s.serializeIncremental());
    const explicit = readRecords(reorderedView).filter(
      (record) => record.op === OPS.REORDER,
    );
    expect(explicit).toHaveLength(1);
    const reorder = recordAt(explicit, 0);
    expect(reorderedView.getUint32(reorder.bodyOff, true)).toBe(
      s.internedId(frame.id),
    );
    expect(reorderedView.getUint32(reorder.bodyOff + 4, true)).toBe(3);
    expect(reorder.bodyLen).toBe(8 + 4 * 3);
    expect([
      reorderedView.getUint32(reorder.bodyOff + 8, true),
      reorderedView.getUint32(reorder.bodyOff + 12, true),
      reorderedView.getUint32(reorder.bodyOff + 16, true),
    ]).toEqual([s.internedId(c.id), s.internedId(a.id), s.internedId(b.id)]);
  });

  it('flipHorizontal sets CORE flag bit', () => {
    const g = createStandaloneSceneGraph();
    g.addNode(
      createTestNode('rect', { transform: { flipHorizontal: true } }),
      null,
    );
    const view = new DataView(
      new DeltaSerializerV2(g, new LocalScene(g)).serializeBulk(),
    );
    const flags = view.getUint8(FIRST_BODY_OFF + CORE_OFFSETS.flags);
    expect(flags & CORE_FLAGS.FLIP_HORIZONTAL).toBe(CORE_FLAGS.FLIP_HORIZONTAL);
    expect(flags & CORE_FLAGS.VISIBLE).toBe(CORE_FLAGS.VISIBLE);
  });

  it('marks only a Component Set with the componentSet CORE flag', () => {
    const flagsOf = (init: Parameters<typeof createTestNode>[1]) => {
      const g = createStandaloneSceneGraph();
      g.addNode(createTestNode('frame', init), null);
      const view = new DataView(
        new DeltaSerializerV2(g, new LocalScene(g)).serializeBulk(),
      );
      return view.getUint8(FIRST_BODY_OFF + CORE_OFFSETS.flags);
    };
    const set = flagsOf({
      componentSet: { defaultVariantId: 'v', variantAxes: [] },
    });
    expect(set & CORE_FLAGS.COMPONENT_SET).toBe(CORE_FLAGS.COMPONENT_SET);
    expect(flagsOf({}) & CORE_FLAGS.COMPONENT_SET).toBe(0);
  });

  it('text node serializes as kind=text with a text section (phase 5)', () => {
    const g = createStandaloneSceneGraph();
    g.addNode(createTestNode('rect'), null);
    const text = createTestNode('text');
    g.addNode(text, null);

    const s = new DeltaSerializerV2(g, new LocalScene(g));
    const view = new DataView(s.serializeBulk());
    expect(view.getUint32(6, true)).toBe(2); // rect + text
    expect(s.internedId(text.id)).toBeDefined();

    // Find the text node's UPSERT record and assert kind + text section bit.
    const records = readRecords(view);
    const textInterned = s.internedId(text.id);
    const textRecord = records.find(
      (r) =>
        r.op === OPS.UPSERT &&
        view.getUint32(r.bodyOff + CORE_OFFSETS.id, true) === textInterned,
    );
    expect(textRecord).toBeDefined();
    const rec = textRecord as DecodedRecord;
    expect(view.getUint8(rec.bodyOff + CORE_OFFSETS.kind)).toBe(KINDS_V2.text);
    expect(
      view.getUint16(rec.bodyOff + CORE_OFFSETS.sectionMask, true) &
        SECTION_BITS.text,
    ).toBe(SECTION_BITS.text);

    // A touched text node re-serializes on the incremental path.
    g.updateComponent(text.id, 'transform', { x: 9 });
    expect(new DataView(s.serializeIncremental()).getUint32(6, true)).toBe(1);
  });

  it('inherits node Fill for unmarked text', () => {
    const g = createStandaloneSceneGraph();
    const text = createNode('text', {
      fills: {
        fills: [solidFill({ r: 1, g: 0, b: 0, a: 1 })],
      },
      text: {
        autoResize: 'auto-both',
        verticalAlign: 'top',
        textTruncation: 'none',
        maxLines: null,
        leadingTrim: 'none',
        hangingPunctuation: false,
        hangingList: false,
        doc: buildTextDocFragment([
          {
            runs: [
              {
                text: 'Text',
                marks: [],
              },
            ],
          },
        ]),
      },
    });
    g.addNode(text);
    const serializer = new DeltaSerializerV2(g, new LocalScene(g));
    const pool = new DecodedPoolV2();

    applyDeltaV2ToPool(pool, serializer.serializeBulk());

    const decoded = pool.get(serializer.internedId(text.id)!);
    expect(decoded?.text?.paragraphs[0]?.spans[0]?.fills).toMatchObject([
      { paint: { rgba: 0xff0000ff }, visible: true, opacity: 1 },
    ]);
  });

  it('keeps range Fill overrides', () => {
    const g = createStandaloneSceneGraph();
    const text = createNode('text', {
      text: {
        autoResize: 'auto-both',
        verticalAlign: 'top',
        textTruncation: 'none',
        maxLines: null,
        leadingTrim: 'none',
        hangingPunctuation: false,
        hangingList: false,
        doc: buildTextDocFragment([
          {
            runs: [
              {
                text: 'Text',
                marks: [
                  {
                    type: 'fills',
                    attrs: { value: [solidFill({ r: 0, g: 0, b: 1, a: 1 })] },
                  },
                ],
              },
            ],
          },
        ]),
      },
    });
    g.addNode(text);
    const serializer = new DeltaSerializerV2(g, new LocalScene(g));
    const pool = new DecodedPoolV2();

    applyDeltaV2ToPool(pool, serializer.serializeBulk());

    const decoded = pool.get(serializer.internedId(text.id)!);
    expect(decoded?.text?.paragraphs[0]?.spans[0]?.fills).toMatchObject([
      { paint: { rgba: 0x0000ffff } },
    ]);
  });

  it('preserves every Fill layer with independent visibility and opacity', () => {
    const g = createStandaloneSceneGraph();
    const text = createNode('text', {
      fills: {
        fills: [
          solidFill({ r: 1, g: 0, b: 0, a: 1 }, { visible: false }),
          solidFill({ r: 0, g: 1, b: 0, a: 0.5 }, { opacity: 0.5 }),
        ],
      },
      text: {
        autoResize: 'auto-both',
        verticalAlign: 'top',
        textTruncation: 'none',
        maxLines: null,
        leadingTrim: 'none',
        hangingPunctuation: false,
        hangingList: false,
        doc: buildTextDocFragment([{ runs: [{ text: 'Text', marks: [] }] }]),
      },
    });
    g.addNode(text);
    const serializer = new DeltaSerializerV2(g, new LocalScene(g));
    const pool = new DecodedPoolV2();

    applyDeltaV2ToPool(pool, serializer.serializeBulk());

    const decoded = pool.get(serializer.internedId(text.id)!);
    expect(decoded?.text?.paragraphs[0]?.spans[0]?.fills).toMatchObject([
      { visible: false, paint: { rgba: 0xff0000ff } },
      { visible: true, opacity: 0.5, paint: { rgba: 0x00ff0080 } },
    ]);
  });

  it.each(['preview', 'committed'] as const)(
    'sends each new %s descendant to the renderer once',
    (mode) => {
      const graph = createStandaloneSceneGraph();
      const local = new LocalScene(graph);
      const serializer = new DeltaSerializerV2(graph, local);
      const pool = new DecodedPoolV2();
      applyDeltaV2ToPool(pool, serializer.serializeBulk());
      const folder = createTestNode('frame');
      const child = createTestNode('frame');
      const leaf = createTestNode('rect');
      const nodes = [folder, child, leaf];
      const overlay = local.forOwner('duplicate-preview');
      for (const [index, node] of nodes.entries()) {
        const parent = nodes[index - 1]?.id ?? null;
        if (mode === 'preview') overlay.addGhost(node, parent);
        else graph.addNode(node, parent);
      }
      const delta = serializer.serializeIncremental();
      applyDeltaV2ToPool(pool, delta);
      const ids = nodes.map((node) => serializer.internedId(node.id)!);
      expect(pool.childrenOf(ids[0]!)).toEqual([ids[1]]);
      expect(pool.childrenOf(ids[1]!)).toEqual([ids[2]]);
      const view = new DataView(delta);
      const emitted = readRecords(view)
        .filter((record) => record.op === OPS.UPSERT)
        .map((record) =>
          view.getUint32(record.bodyOff + CORE_OFFSETS.id, true),
        );
      expect(emitted).toEqual(ids);
    },
  );

  it('remove of a container retires interned ids of its emitted descendants (no leak)', () => {
    const g = createStandaloneSceneGraph();
    const frame = createTestNode('frame');
    g.addNode(frame, null);
    const child = createTestNode('rect');
    g.addNode(child, frame.id);
    const grandchild = createTestNode('frame');
    g.addNode(grandchild, frame.id);
    const great = createTestNode('rect');
    g.addNode(great, grandchild.id);

    const s = new DeltaSerializerV2(g, new LocalScene(g));
    s.serializeBulk();
    const frameInterned = s.internedId(frame.id);
    expect(s.internedId(great.id)).toBeDefined();

    g.removeNode(frame.id); // recursive
    const view = new DataView(s.serializeIncremental());
    const records = readRecords(view);
    // Only REMOVE records; one of them is the frame's. (The engine surfaces
    // descendants of a direct removeNode too: already-retired ids are skipped,
    // so the cascade never emits a REMOVE for an id the mirror doesn't hold.)
    expect(records.every((r) => r.op === OPS.REMOVE)).toBe(true);
    const removedIds = records.map((r) => view.getUint32(r.bodyOff, true));
    expect(removedIds).toContain(frameInterned);
    expect(new Set(removedIds).size).toBe(removedIds.length); // no duplicates
    // Cascade via the serializer's own parent→children map: no interned leak.
    expect(s.internedId(frame.id)).toBeUndefined();
    expect(s.internedId(child.id)).toBeUndefined();
    expect(s.internedId(grandchild.id)).toBeUndefined();
    expect(s.internedId(great.id)).toBeUndefined();
  });

  it('root-level reorder emits a REORDER with parent encoded as 0', () => {
    const g = createStandaloneSceneGraph();
    const a = createTestNode('rect');
    const b = createTestNode('rect');
    g.addNode(a, null);
    g.addNode(b, null);

    const s = new DeltaSerializerV2(g, new LocalScene(g));
    s.serializeBulk();
    g.moveNode(a.id, null, 2); // move `a` after `b` within the root

    const view = new DataView(s.serializeIncremental());
    const reorders = readRecords(view).filter((r) => r.op === OPS.REORDER);
    expect(reorders).toHaveLength(1);
    const { bodyOff } = recordAt(reorders, 0);
    expect(view.getUint32(bodyOff, true)).toBe(0); // root parent → reserved 0
    expect(view.getUint32(bodyOff + 4, true)).toBe(2);
    expect([
      view.getUint32(bodyOff + 8, true),
      view.getUint32(bodyOff + 12, true),
    ]).toEqual([s.internedId(b.id), s.internedId(a.id)]);
  });

  it('double serializeBulk resets the intern space: counter restarts at 1, byte-identical output', () => {
    const g = createStandaloneSceneGraph();
    const frame = createTestNode('frame');
    g.addNode(frame, null);
    const child = createTestNode('rect');
    g.addNode(child, frame.id);

    const s = new DeltaSerializerV2(g, new LocalScene(g));
    const first = s.serializeBulk();
    expect(s.internedId(frame.id)).toBe(1);
    expect(s.internedId(child.id)).toBe(2);

    const second = s.serializeBulk();
    // Mirror cleared + counter restarted: same graph re-interns to the same ids.
    expect(s.internedId(frame.id)).toBe(1);
    expect(s.internedId(child.id)).toBe(2);
    expect(new Uint8Array(second)).toEqual(new Uint8Array(first)); // byte-identical
  });

  it('encodes coordinates, explicit endpoint styles and absent endpoints in POINTS', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      createTestNode('arrow', {
        strokes: { strokes: [] },
        points: {
          points: [
            [0, 0],
            [100, 50],
          ],
        },
        endpoints: { start: 'circle', end: 'arrow' },
      }),
    );
    graph.addNode(
      createTestNode('line', {
        strokes: { strokes: [] },
        endpoints: { start: 'round', end: 'none' },
      }),
    );
    graph.addNode(
      createTestNode('line', {
        strokes: { strokes: [] },
        points: {
          points: [
            [0, 0],
            [10, 10],
          ],
        },
      }),
    );
    const view = new DataView(
      new DeltaSerializerV2(graph, new LocalScene(graph)).serializeBulk(),
    );
    const records = readRecords(view);
    expect(records).toHaveLength(3);
    const arrowBody = recordAt(records, 0).bodyOff;
    expect(view.getUint8(arrowBody + CORE_OFFSETS.kind)).toBe(KINDS_V2.arrow);
    const mask = view.getUint16(arrowBody + CORE_OFFSETS.sectionMask, true);
    expect(mask & SECTION_BITS.points).toBeTruthy();
    expect(mask & SECTION_BITS.strokes).toBe(0);

    const arrowPoints = arrowBody + UPSERT_CORE_SIZE;
    expect(view.getUint16(arrowPoints, true)).toBe(2);
    expect(view.getUint8(arrowPoints + 2)).toBe(2); // circle
    expect(view.getUint8(arrowPoints + 3)).toBe(1); // arrow
    expect(view.getFloat32(arrowPoints + 4, true)).toBe(0);
    expect(view.getFloat32(arrowPoints + 8, true)).toBe(0);
    expect(view.getFloat32(arrowPoints + 12, true)).toBe(100);
    expect(view.getFloat32(arrowPoints + 16, true)).toBe(50);

    const roundPoints = recordAt(records, 1).bodyOff + UPSERT_CORE_SIZE;
    expect(view.getUint8(roundPoints + 2)).toBe(3); // round
    expect(view.getUint8(roundPoints + 3)).toBe(0);
    const defaultPoints = recordAt(records, 2).bodyOff + UPSERT_CORE_SIZE;
    expect(view.getUint8(defaultPoints + 2)).toBe(0);
    expect(view.getUint8(defaultPoints + 3)).toBe(0);
  });

  it('path section: vertices, vertex types and a null handle clearing its flag bit', () => {
    const g = createStandaloneSceneGraph();
    g.addNode(
      createTestNode('path', {
        strokes: { strokes: [] }, // empty → path section starts right after CORE
        path: {
          fillRule: 'evenodd',
          subPaths: [
            {
              closed: true,
              vertices: [
                {
                  x: 1,
                  y: 2,
                  handleIn: null, // handleFlags bit0 cleared, coords 0,0
                  handleOut: { x: 3, y: 4 },
                  vertexType: 'disconnected',
                },
                {
                  x: 5,
                  y: 6,
                  handleIn: { x: 7, y: 8 },
                  handleOut: { x: 9, y: 10 },
                  vertexType: 'mirrored',
                },
              ],
            },
          ],
        },
      }),
      null,
    );
    const view = new DataView(
      new DeltaSerializerV2(g, new LocalScene(g)).serializeBulk(),
    );
    const mask = view.getUint16(
      FIRST_BODY_OFF + CORE_OFFSETS.sectionMask,
      true,
    );
    expect(mask & SECTION_BITS.path).toBeTruthy();

    const sec = FIRST_BODY_OFF + UPSERT_CORE_SIZE;
    expect(view.getUint8(sec)).toBe(1); // fillRule: evenodd
    expect(view.getUint16(sec + 2, true)).toBe(1); // subPath count
    const sub = sec + 4;
    expect(view.getUint8(sub)).toBe(1); // closed
    expect(view.getUint16(sub + 2, true)).toBe(2); // vertex count

    const v0 = sub + 4;
    expect(view.getFloat32(v0, true)).toBe(1); // x
    expect(view.getFloat32(v0 + 4, true)).toBe(2); // y
    expect(view.getFloat32(v0 + 8, true)).toBe(0); // null handleIn → 0,0
    expect(view.getFloat32(v0 + 12, true)).toBe(0);
    expect(view.getFloat32(v0 + 16, true)).toBe(3); // handleOut
    expect(view.getFloat32(v0 + 20, true)).toBe(4);
    expect(view.getUint8(v0 + 24)).toBe(3); // vertexType: disconnected
    expect(view.getUint8(v0 + 25)).toBe(0b10); // hasHandleOut only: bit0 cleared

    const v1 = v0 + 28;
    expect(view.getFloat32(v1, true)).toBe(5);
    expect(view.getFloat32(v1 + 8, true)).toBe(7); // handleIn present
    expect(view.getUint8(v1 + 24)).toBe(1); // vertexType: mirrored
    expect(view.getUint8(v1 + 25)).toBe(0b11); // both handles
  });

  it('image: same src interns to the same assetId, distinct src gets a fresh one', () => {
    const g = createStandaloneSceneGraph();
    const mk = (src: string) =>
      createTestNode('image', {
        strokes: { strokes: [] },
        image: { src, fit: 'cover' },
      });
    g.addNode(mk('https://x/a.png'), null);
    g.addNode(mk('https://x/a.png'), null);
    g.addNode(mk('https://x/b.png'), null);

    const view = new DataView(
      new DeltaSerializerV2(g, new LocalScene(g)).serializeBulk(),
    );
    const records = readRecords(view);
    expect(records).toHaveLength(3);
    const assetIdOf = (r: DecodedRecord) =>
      view.getUint32(r.bodyOff + UPSERT_CORE_SIZE, true);
    const fitOf = (r: DecodedRecord) =>
      view.getUint8(r.bodyOff + UPSERT_CORE_SIZE + 4);
    expect(
      view.getUint16(
        recordAt(records, 0).bodyOff + CORE_OFFSETS.sectionMask,
        true,
      ) & SECTION_BITS.image,
    ).toBeTruthy();
    expect(assetIdOf(recordAt(records, 0))).toBe(1); // monotonic from 1
    expect(assetIdOf(recordAt(records, 1))).toBe(1); // same src → same id
    expect(assetIdOf(recordAt(records, 2))).toBe(2); // new src → fresh id
    expect(fitOf(recordAt(records, 0))).toBe(2); // fit: cover
  });

  it('stroke section: visible, blendMode default, position, opacity, width, paint', () => {
    const g = createStandaloneSceneGraph();
    g.addNode(
      createTestNode('rect', {
        fills: { fills: [] }, // empty → strokes section starts right after CORE
        strokes: {
          strokes: [
            {
              paint: { type: 'solid', color: { r: 0, g: 1, b: 0, a: 1 } },
              weight: uniformValue(2.5),
              opacity: 0.75,
              position: 'outside',
              visible: true,
              // blendMode absent → encodes 1 (normal), NEVER 0
            },
          ],
        },
      }),
      null,
    );
    const view = new DataView(
      new DeltaSerializerV2(g, new LocalScene(g)).serializeBulk(),
    );
    const mask = view.getUint16(
      FIRST_BODY_OFF + CORE_OFFSETS.sectionMask,
      true,
    );
    expect(mask & SECTION_BITS.strokes).toBeTruthy();
    expect(mask & SECTION_BITS.fills).toBe(0);

    const sec = FIRST_BODY_OFF + UPSERT_CORE_SIZE;
    expect(view.getUint16(sec, true)).toBe(1); // stroke count
    const s0 = sec + 2;
    expect(view.getUint8(s0)).toBe(1); // visible
    expect(view.getUint8(s0 + 1)).toBe(BLEND_MODES.normal); // absent blendMode → 1
    expect(view.getUint8(s0 + 2)).toBe(2); // position: outside
    expect(view.getUint8(s0 + 3)).toBe(STROKE_CAPS.butt); // absent dashCap → butt
    expect(view.getFloat32(s0 + 4, true)).toBeCloseTo(0.75); // opacity
    expect(view.getFloat32(s0 + 8, true)).toBeCloseTo(2.5); // width
    expect(view.getFloat32(s0 + 12, true)).toBe(0); // phase absent → 0
    expect(view.getUint16(s0 + 16, true)).toBe(0); // dashCount 0 → solid
    // No intervals → PAINT starts at the 20-byte header boundary.
    expect(view.getUint8(s0 + 20)).toBe(PAINT_TYPES.solid);
    expect(view.getUint32(s0 + 21, true)).toBe(0x00ff00ff);
  });

  it('stroke section: dash pattern + cap + phase, then PAINT after the intervals', () => {
    const g = createStandaloneSceneGraph();
    g.addNode(
      createTestNode('rect', {
        fills: { fills: [] },
        strokes: {
          strokes: [
            {
              paint: { type: 'solid', color: { r: 0, g: 0, b: 1, a: 1 } },
              weight: uniformValue(3),
              opacity: 1,
              position: 'center',
              visible: true,
              dashPattern: [8, 4],
              dashCap: 'round',
              dashOffset: 2,
            },
          ],
        },
      }),
      null,
    );
    const view = new DataView(
      new DeltaSerializerV2(g, new LocalScene(g)).serializeBulk(),
    );
    const s0 = FIRST_BODY_OFF + UPSERT_CORE_SIZE + 2;
    expect(view.getUint8(s0 + 2)).toBe(0); // position: center
    expect(view.getUint8(s0 + 3)).toBe(STROKE_CAPS.round); // cap
    expect(view.getFloat32(s0 + 8, true)).toBe(3); // width
    expect(view.getFloat32(s0 + 12, true)).toBe(2); // phase
    expect(view.getUint16(s0 + 16, true)).toBe(2); // dashCount
    // Intervals directly after the 20-byte header.
    expect(view.getFloat32(s0 + 20, true)).toBe(8);
    expect(view.getFloat32(s0 + 24, true)).toBe(4);
    // PAINT after the 2×f32 intervals → s0 + 20 + 8 = s0 + 28.
    expect(view.getUint8(s0 + 28)).toBe(PAINT_TYPES.solid);
    expect(view.getUint32(s0 + 29, true)).toBe(0x0000ffff);
  });

  it('encodes each effect’s defaults, straight alpha, signed offsets and spread', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      createTestNode('rect', {
        fills: { fills: [] },
        effects: {
          effects: [
            { type: 'blur', visible: true, radius: 6 },
            {
              type: 'dropShadow',
              visible: true,
              color: { r: 0, g: 0, b: 0, a: 0.25 },
              offset: { x: 3, y: -4 },
              radius: 10,
              spread: 2,
            },
          ],
        },
      }),
    );
    const view = new DataView(
      new DeltaSerializerV2(graph, new LocalScene(graph)).serializeBulk(),
    );
    const mask = view.getUint16(
      FIRST_BODY_OFF + CORE_OFFSETS.sectionMask,
      true,
    );
    expect(mask & SECTION_BITS.effects).toBeTruthy();
    const section = FIRST_BODY_OFF + UPSERT_CORE_SIZE;
    expect(view.getUint16(section, true)).toBe(2);

    const blur = section + 2;
    expect(view.getUint8(blur)).toBe(EFFECT_TYPES.blur);
    expect(view.getUint8(blur + 1)).toBe(1);
    expect(view.getUint32(blur + 4, true)).toBe(0);
    expect(view.getFloat32(blur + 8, true)).toBe(0);
    expect(view.getFloat32(blur + 12, true)).toBe(0);
    expect(view.getFloat32(blur + 16, true)).toBe(6);
    expect(view.getFloat32(blur + 20, true)).toBe(0);

    const shadow = blur + 24; // the fixed size of a plain effect wire entry
    expect(view.getUint8(shadow)).toBe(EFFECT_TYPES.dropShadow);
    expect(view.getUint32(shadow + 4, true)).toBe(0x00000040); // round(0.25 × 255)
    expect(view.getFloat32(shadow + 8, true)).toBe(3);
    expect(view.getFloat32(shadow + 12, true)).toBe(-4);
    expect(view.getFloat32(shadow + 16, true)).toBe(10);
    expect(view.getFloat32(shadow + 20, true)).toBe(2);
  });

  it("bodyLen on each tag matches the record's measured body", () => {
    const g = createStandaloneSceneGraph();
    // A node with multiple sections so the token sizing is exercised.
    g.addNode(
      createTestNode('rect', {
        fills: {
          fills: [
            solidFill({ r: 1, g: 1, b: 1, a: 1 }),
            {
              paint: {
                type: 'radial-gradient',
                center: { x: 0.5, y: 0.5 },
                radius: { x: 0.5, y: 0.5 },
                stops: [
                  {
                    id: 'stop-0',
                    position: 0,
                    color: { r: 1, g: 0, b: 0, a: 1 },
                  },
                  {
                    id: 'stop-0.5',
                    position: 0.5,
                    color: { r: 0, g: 1, b: 0, a: 1 },
                  },
                  {
                    id: 'stop-1',
                    position: 1,
                    color: { r: 0, g: 0, b: 1, a: 1 },
                  },
                ],
              },
              opacity: 1,
              visible: true,
            },
          ],
        },
        strokes: {
          strokes: [
            {
              paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
              weight: uniformValue(1),
              opacity: 1,
              position: 'inside',
              visible: true,
            },
          ],
        },
        effects: {
          effects: [{ type: 'innerShadow', visible: true, radius: 1 }],
        },
      }),
      null,
    );
    const view = new DataView(
      new DeltaSerializerV2(g, new LocalScene(g)).serializeBulk(),
    );
    const records = readRecords(view); // walker asserts the chain fills the buffer
    expect(records).toHaveLength(1);
    // Single record: bodyLen is exactly everything after the header + tag.
    expect(recordAt(records, 0).bodyLen).toBe(
      view.byteLength - HEADER_SIZE - RECORD_TAG_V2_SIZE,
    );
    // Independent size math: CORE + fills(2 + (8+5) + (8+1+2+3×8+16+1)) + strokes(2 + (20+5)) + effects(2 + 24).
    // The radial gradient body's trailing `+1` is the `hasTransform` gate byte (0 = axis-aligned);
    // the solid stroke has no dash → the 20-byte header + a 5-byte solid PAINT.
    expect(recordAt(records, 0).bodyLen).toBe(
      UPSERT_CORE_SIZE + (2 + 13 + 52) + (2 + 25) + (2 + 24),
    );
  });

  it('invisible fill and stroke are still emitted with visible byte 0 (bodyLen covers both)', () => {
    const g = createStandaloneSceneGraph();
    g.addNode(
      createTestNode('rect', {
        fills: {
          fills: [
            solidFill({ r: 1, g: 0, b: 0, a: 1 }),
            {
              paint: { type: 'solid', color: { r: 0, g: 1, b: 0, a: 1 } },
              opacity: 1,
              visible: false,
            },
          ],
        },
        strokes: {
          strokes: [
            {
              paint: { type: 'solid', color: { r: 0, g: 0, b: 1, a: 1 } },
              weight: uniformValue(1),
              opacity: 1,
              position: 'inside',
              visible: false,
            },
          ],
        },
      }),
      null,
    );
    const view = new DataView(
      new DeltaSerializerV2(g, new LocalScene(g)).serializeBulk(),
    );
    const records = readRecords(view); // walker asserts the bodyLen chaining fills the buffer
    expect(records).toHaveLength(1);

    const fills = recordAt(records, 0).bodyOff + UPSERT_CORE_SIZE;
    expect(view.getUint16(fills, true)).toBe(2); // BOTH fills on the wire
    const f0 = fills + 2;
    expect(view.getUint8(f0)).toBe(1); // fill[0] visible
    const f1 = f0 + 13; // fill header (8) + solid paint (1 + 4)
    expect(view.getUint8(f1)).toBe(0); // fill[1] invisible: emitted, not dropped

    const strokes = f1 + 13; // strokes section follows the fills section
    expect(view.getUint16(strokes, true)).toBe(1); // stroke count
    expect(view.getUint8(strokes + 2)).toBe(0); // invisible stroke byte

    // bodyLen accounts for both fills AND the stroke:
    // CORE + fills(2 + 13 + 13) + strokes(2 + 20 + 5); 20-byte solid-stroke header.
    expect(recordAt(records, 0).bodyLen).toBe(
      UPSERT_CORE_SIZE + (2 + 13 + 13) + (2 + 25),
    );
  });

  it('componentSet subtree is emitted in full: set/variant/rect as frame/frame/rect', () => {
    const g = createStandaloneSceneGraph();
    const set = createTestNode('frame');
    g.addNode(set, null);
    g.updateComponent(set.id, 'componentSet', { defaultVariantId: '' });
    g.updateComponent(set.id, 'children', {});

    const variant = createTestNode('frame');
    g.addNode(variant, set.id);
    g.updateComponent(variant.id, 'componentVariant', { coordinates: {} });
    g.updateComponent(set.id, 'componentSet', { defaultVariantId: variant.id });

    const rect = createTestNode('rect');
    g.addNode(rect, variant.id);

    const s = new DeltaSerializerV2(g, new LocalScene(g));
    const view = new DataView(s.serializeBulk());
    const records = readRecords(view);
    // The componentSet is NOT skipped: variants are visible content. DFS:
    // parents before children, so the order is set → variant → rect.
    expect(records).toHaveLength(3);
    const kinds = records.map((r) =>
      view.getUint8(r.bodyOff + CORE_OFFSETS.kind),
    );
    expect(kinds).toEqual([KINDS_V2.frame, KINDS_V2.frame, KINDS_V2.rect]);
    const componentRoles = records.map(
      (r) =>
        view.getUint8(r.bodyOff + CORE_OFFSETS.flags) &
        (CORE_FLAGS.COMPONENT_SET | CORE_FLAGS.COMPONENT_VARIANT),
    );
    expect(componentRoles).toEqual([
      CORE_FLAGS.COMPONENT_SET,
      CORE_FLAGS.COMPONENT_VARIANT,
      0,
    ]);
    const ids = records.map((r) =>
      view.getUint32(r.bodyOff + CORE_OFFSETS.id, true),
    );
    expect(ids).toEqual([
      s.internedId(set.id),
      s.internedId(variant.id),
      s.internedId(rect.id),
    ]);
  });

  it("container blendMode 'normal' → 0 (pass-through) on a frame but → 1 on a rect", () => {
    const g = createStandaloneSceneGraph();
    g.addNode(
      createTestNode('frame', { appearance: { blendMode: 'normal' } }),
      null,
    );
    g.addNode(
      createTestNode('rect', { appearance: { blendMode: 'normal' } }),
      null,
    );
    g.addNode(
      createTestNode('frame', { appearance: { blendMode: 'multiply' } }),
      null,
    );
    g.addNode(
      createTestNode('section', { appearance: { blendMode: 'normal' } }),
      null,
    );

    const view = new DataView(
      new DeltaSerializerV2(g, new LocalScene(g)).serializeBulk(),
    );
    const records = readRecords(view);
    const blendOf = (r: DecodedRecord) =>
      view.getUint8(r.bodyOff + CORE_OFFSETS.blendMode);
    expect(blendOf(recordAt(records, 0))).toBe(BLEND_MODES['pass-through']); // frame, normal → 0
    expect(blendOf(recordAt(records, 1))).toBe(BLEND_MODES.normal); // rect, normal → 1
    expect(blendOf(recordAt(records, 2))).toBe(BLEND_MODES.multiply); // frame, explicit → mapped
    expect(blendOf(recordAt(records, 3))).toBe(BLEND_MODES['pass-through']); // section, normal → 0
  });

  it('instance node serializes as kind=instance with bare CORE + variant ref in _reserved (C.7)', () => {
    // A componentSet with one variant, plus an instance pointing at that
    // variant. The instance is kind=instance (not frame), sectionMask=0 (it
    // snapshots the variant: no own body), and its CORE _reserved carries the
    // interned variant id so the Rust mirror finds the subtree to snapshot.
    const g = createStandaloneSceneGraph();
    const set = createTestNode('frame');
    g.addNode(set, null);
    g.updateComponent(set.id, 'componentSet', { defaultVariantId: '' });
    g.updateComponent(set.id, 'children', {});

    const variant = createTestNode('frame');
    g.addNode(variant, set.id);
    g.updateComponent(variant.id, 'componentVariant', { coordinates: {} });
    g.updateComponent(set.id, 'componentSet', { defaultVariantId: variant.id });

    const instance = createInstanceNode({
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      componentSetId: set.id,
      variantId: variant.id,
    });
    g.addNode(instance, null);

    const s = new DeltaSerializerV2(g, new LocalScene(g));
    const view = new DataView(s.serializeBulk());
    const records = readRecords(view);
    // set, variant, instance: DFS parents-first, instance is a root sibling.
    const instanceRecord = records.find(
      (r) =>
        view.getUint32(r.bodyOff + CORE_OFFSETS.id, true) ===
        s.internedId(instance.id),
    );
    expect(instanceRecord).toBeDefined();
    const { bodyOff, bodyLen } = instanceRecord as DecodedRecord;
    expect(view.getUint8(bodyOff + CORE_OFFSETS.kind)).toBe(KINDS_V2.instance);
    expect(view.getUint16(bodyOff + CORE_OFFSETS.sectionMask, true)).toBe(0);
    expect(bodyLen).toBe(UPSERT_CORE_SIZE);
    expect(view.getUint32(bodyOff + CORE_OFFSETS._reserved, true)).toBe(
      s.internedId(variant.id),
    );
  });

  it('serializes a cross-page instance with its resolved foreign variant dependency', () => {
    const consumer = createStandaloneSceneGraph();
    const source = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'foreign-variant', variantAxes: [] },
      componentPropertyDefs: {
        definitions: [
          {
            id: 'label',
            name: 'Label',
            type: 'text',
            defaultValue: 'Foreign default',
          },
        ],
      },
    });
    set.id = 'foreign-set';
    source.addNode(set);
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    variant.id = 'foreign-variant';
    source.addNode(variant, set.id);
    const child = createTestNode('rect');
    child.id = 'foreign-child';
    source.addNode(child, variant.id);
    const instance = createInstanceNode({
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      componentSetId: set.id,
      variantId: variant.id,
    });
    instance.id = 'consumer-instance';
    instance.components.instanceOverrides = {
      properties: [
        {
          layerPath: [],
          property: {
            kind: 'component-field',
            component: 'appearance',
            path: ['opacity'],
          },
          value: { kind: 'value', value: 0.5 },
        },
      ],
    };
    consumer.addNode(instance);
    const components: ComponentIndexReader = {
      resolveComponentSet: ({ pageId, nodeId }) =>
        pageId === 'consumer' && nodeId === set.id
          ? {
              address: { pageId: 'source', nodeId: set.id },
              node: set,
              scene: source,
            }
          : undefined,
      getComponentSet: ({ pageId, nodeId }) =>
        pageId === 'source' && nodeId === set.id ? set : undefined,
      getVariant: ({ pageId, componentSetId, variantId }) =>
        pageId === 'source' &&
        componentSetId === set.id &&
        variantId === variant.id
          ? variant
          : undefined,
      getVariantLayer: () => undefined,
      getInstances: () => [{ pageId: 'consumer', nodeId: instance.id }],
    };

    const serializer = new DeltaSerializerV2(
      consumer,
      new LocalScene(consumer),
      { pageId: 'consumer', components },
    );
    expect(
      collectInstanceOverrideWire(instance, consumer, new DeltaWireRegistry(), {
        pageId: 'consumer',
        components,
      }),
    ).toMatchObject({ rootAppearance: { opacity: 0.5 }, records: [] });
    expect(
      flattenInstanceComponentProps(
        instance,
        {},
        consumer,
        new DeltaWireRegistry(),
        { pageId: 'consumer', components },
      ),
    ).toHaveLength(1);
    const view = new DataView(serializer.serializeBulk());
    const records = readRecords(view);
    const instanceRecord = records.find(
      (record) =>
        view.getUint32(record.bodyOff + CORE_OFFSETS.id, true) ===
        serializer.internedId(instance.id),
    )!;

    expect(records).toHaveLength(4);
    expect(
      view.getFloat32(instanceRecord.bodyOff + CORE_OFFSETS.opacity, true),
    ).toBe(0.5);
    expect(serializer.internedId(set.id)).toBeDefined();
    expect(serializer.internedId(variant.id)).toBeDefined();
    expect(serializer.internedId(child.id)).toBeDefined();
    const setRecord = records.find(
      (record) =>
        view.getUint32(record.bodyOff + CORE_OFFSETS.id, true) ===
        serializer.internedId(set.id),
    )!;
    expect(
      view.getUint8(setRecord.bodyOff + CORE_OFFSETS.flags) &
        CORE_FLAGS.VISIBLE,
    ).toBe(0);
    expect(
      view.getUint32(instanceRecord.bodyOff + CORE_OFFSETS._reserved, true),
    ).toBe(serializer.internedId(variant.id));
    expect(
      view.getUint16(instanceRecord.bodyOff + CORE_OFFSETS.sectionMask, true) &
        SECTION_BITS.instanceOverrides,
    ).toBe(SECTION_BITS.instanceOverrides);
  });

  it('emits a foreign dependency when a cross-page instance arrives incrementally', () => {
    const consumer = createStandaloneSceneGraph();
    const source = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'foreign-variant', variantAxes: [] },
    });
    set.id = 'foreign-set';
    source.addNode(set);
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    variant.id = 'foreign-variant';
    source.addNode(variant, set.id);
    const components: ComponentIndexReader = {
      resolveComponentSet: ({ pageId, nodeId }) =>
        pageId === 'consumer' && nodeId === set.id
          ? {
              address: { pageId: 'source', nodeId: set.id },
              node: set,
              scene: source,
            }
          : undefined,
      getComponentSet: ({ pageId, nodeId }) =>
        pageId === 'source' && nodeId === set.id ? set : undefined,
      getVariant: ({ pageId, componentSetId, variantId }) =>
        pageId === 'source' &&
        componentSetId === set.id &&
        variantId === variant.id
          ? variant
          : undefined,
      getVariantLayer: () => undefined,
      getInstances: () => [],
    };
    const overlay = new LocalScene(consumer);
    const serializer = new DeltaSerializerV2(consumer, overlay, {
      pageId: 'consumer',
      components,
    });
    const mirror = new DecodedPoolV2();
    applyDeltaV2ToPool(mirror, serializer.serializeBulk());

    const instance = createInstanceNode({
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      componentSetId: set.id,
      variantId: variant.id,
    });
    consumer.addNode(instance);
    const incremental = serializer.serializeIncremental();
    const view = new DataView(incremental);
    const records = readRecords(view);

    expect(records.filter(({ op }) => op === OPS.UPSERT)).toHaveLength(3);
    expect(serializer.internedId(set.id)).toBeDefined();
    expect(serializer.internedId(variant.id)).toBeDefined();
    applyDeltaV2ToPool(mirror, incremental);
    expect(mirror.childrenOf(0)).toEqual([
      serializer.internedId(set.id),
      serializer.internedId(instance.id),
    ]);
    const sibling = createTestNode('rect');
    consumer.addNode(sibling);
    applyDeltaV2ToPool(mirror, serializer.serializeIncremental());
    expect(mirror.childrenOf(0)).toEqual([
      serializer.internedId(set.id),
      serializer.internedId(instance.id),
      serializer.internedId(sibling.id),
    ]);
    consumer.removeNode(sibling.id);
    applyDeltaV2ToPool(mirror, serializer.serializeIncremental());
    expect(mirror.childrenOf(0)).toEqual([
      serializer.internedId(set.id),
      serializer.internedId(instance.id),
    ]);

    const ghost = createTestNode('rect');
    overlay.forOwner('test').addGhost(ghost, null, 'a');
    applyDeltaV2ToPool(mirror, serializer.serializeIncremental());
    expect(mirror.childrenOf(0)).toContain(serializer.internedId(set.id));
    expect(mirror.childrenOf(0)).toContain(serializer.internedId(ghost.id));
    overlay.forOwner('test').clear();
    applyDeltaV2ToPool(mirror, serializer.serializeIncremental());
    expect(mirror.childrenOf(0)).toEqual([
      serializer.internedId(set.id),
      serializer.internedId(instance.id),
    ]);
    applyDeltaV2ToPool(mirror, serializer.serializeBulk());
    expect(mirror.childrenOf(0)).toEqual([
      serializer.internedId(set.id),
      serializer.internedId(instance.id),
    ]);
    serializer.dispose();
  });

  it('refreshes a foreign source and its consumer instance after a post-bulk edit', () => {
    const consumer = createStandaloneSceneGraph();
    const source = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'foreign-variant', variantAxes: [] },
    });
    set.id = 'foreign-set';
    source.addNode(set);
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    variant.id = 'foreign-variant';
    source.addNode(variant, set.id);
    const child = createTestNode('rect');
    child.id = 'foreign-child';
    source.addNode(child, variant.id);
    const instance = createInstanceNode({
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      componentSetId: set.id,
      variantId: variant.id,
    });
    instance.id = 'consumer-instance';
    consumer.addNode(instance);

    let publish: ((change: ComponentIndexChange) => void) | undefined;
    const components: ComponentIndexReader & ComponentIndexChangeSource = {
      resolveComponentSet: ({ nodeId }) =>
        nodeId === set.id
          ? {
              address: { pageId: 'source', nodeId: set.id },
              node: set,
              scene: source,
            }
          : undefined,
      getComponentSet: ({ pageId, nodeId }) =>
        pageId === 'source' && nodeId === set.id ? set : undefined,
      getVariant: ({ pageId, componentSetId, variantId }) =>
        pageId === 'source' &&
        componentSetId === set.id &&
        variantId === variant.id
          ? source.getNode(variant.id)
          : undefined,
      getVariantLayer: () => undefined,
      getInstances: () => [{ pageId: 'consumer', nodeId: instance.id }],
      subscribeComponentIndex: (listener) => {
        publish = listener;
        return () => {
          publish = undefined;
        };
      },
    };
    const wake = vi.fn();
    const serializer = new DeltaSerializerV2(
      consumer,
      new LocalScene(consumer),
      { pageId: 'consumer', components },
      wake,
    );
    serializer.serializeBulk();

    source.updateComponent(child.id, 'transform', { width: 240 });
    publish?.({
      pageId: 'source',
      nodeIds: new Set([child.id]),
      componentSetIds: new Set([set.id]),
    });
    expect(wake).toHaveBeenCalledOnce();

    const view = new DataView(serializer.serializeIncremental(new Set()));
    const upsertedIds = readRecords(view)
      .filter(({ op }) => op === OPS.UPSERT)
      .map(({ bodyOff }) => view.getUint32(bodyOff + CORE_OFFSETS.id, true));
    expect(upsertedIds).toContain(serializer.internedId(child.id));
    expect(upsertedIds).toContain(serializer.internedId(instance.id));

    serializer.dispose();
    publish?.({
      pageId: 'source',
      nodeIds: new Set([child.id]),
      componentSetIds: new Set([set.id]),
    });
    expect(wake).toHaveBeenCalledOnce();
  });

  it('retires a removed foreign dependency without rebinding its consumer to a colliding page', () => {
    const consumer = createStandaloneSceneGraph();
    const source = createStandaloneSceneGraph();
    const collision = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    set.id = 'set';
    source.addNode(set);
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    variant.id = 'variant';
    source.addNode(variant, set.id);
    const collisionSet = createTestNode('frame', {
      componentSet: {
        defaultVariantId: 'collision-variant',
        variantAxes: [],
      },
    });
    collisionSet.id = set.id;
    collision.addNode(collisionSet);
    const collisionVariant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    collisionVariant.id = 'collision-variant';
    collision.addNode(collisionVariant, collisionSet.id);
    const instance = createInstanceNode({
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      componentSetId: set.id,
      variantId: variant.id,
    });
    instance.id = 'consumer-instance';
    consumer.addNode(instance);

    let sourceAvailable = true;
    let publish: ((change: ComponentIndexChange) => void) | undefined;
    const components: ComponentIndexReader & ComponentIndexChangeSource = {
      resolveComponentSet: ({ pageId, nodeId }) => {
        if (pageId !== 'consumer' || nodeId !== set.id) return undefined;
        return sourceAvailable
          ? {
              address: { pageId: 'source', nodeId },
              node: set,
              scene: source,
            }
          : {
              address: { pageId: 'collision', nodeId },
              node: collisionSet,
              scene: collision,
            };
      },
      getComponentSet: ({ pageId, nodeId }) =>
        sourceAvailable && pageId === 'source' && nodeId === set.id
          ? set
          : pageId === 'collision' && nodeId === collisionSet.id
            ? collisionSet
            : undefined,
      getVariant: ({ pageId, componentSetId, variantId }) =>
        sourceAvailable &&
        pageId === 'source' &&
        componentSetId === set.id &&
        variantId === variant.id
          ? variant
          : pageId === 'collision' &&
              componentSetId === collisionSet.id &&
              variantId === collisionVariant.id
            ? collisionVariant
            : undefined,
      getVariantLayer: () => undefined,
      getInstances: () => [],
      subscribeComponentIndex: (listener) => {
        publish = listener;
        return () => {
          publish = undefined;
        };
      },
    };
    const serializer = new DeltaSerializerV2(
      consumer,
      new LocalScene(consumer),
      { pageId: 'consumer', components },
    );
    serializer.serializeBulk();
    const retiredSetId = serializer.internedId(set.id);
    expect(retiredSetId).toBeDefined();

    sourceAvailable = false;
    publish?.({
      pageId: 'source',
      componentSetIds: new Set([set.id]),
      dependentInstances: [{ pageId: 'consumer', nodeId: instance.id }],
    });
    const view = new DataView(serializer.serializeIncremental(new Set()));
    const records = readRecords(view);
    const removes = records.filter(({ op }) => op === OPS.REMOVE);
    const instanceRecord = records.find(
      ({ op, bodyOff }) =>
        op === OPS.UPSERT &&
        view.getUint32(bodyOff + CORE_OFFSETS.id, true) ===
          serializer.internedId(instance.id),
    );

    expect(
      removes.map(({ bodyOff }) => view.getUint32(bodyOff, true)),
    ).toContain(retiredSetId);
    expect(serializer.internedId(set.id)).toBeUndefined();
    expect(serializer.internedId(collisionVariant.id)).toBeUndefined();
    expect(instanceRecord).toBeDefined();
    expect(
      view.getUint32(instanceRecord!.bodyOff + CORE_OFFSETS._reserved, true),
    ).toBe(0);

    consumer.updateComponent(instance.id, 'instance', {
      variantId: collisionVariant.id,
    });
    const reboundView = new DataView(serializer.serializeIncremental());
    const reboundInstance = readRecords(reboundView).find(
      ({ op, bodyOff }) =>
        op === OPS.UPSERT &&
        reboundView.getUint32(bodyOff + CORE_OFFSETS.id, true) ===
          serializer.internedId(instance.id),
    );
    expect(serializer.internedId(collisionVariant.id)).toBeDefined();
    expect(
      reboundView.getUint32(
        reboundInstance!.bodyOff + CORE_OFFSETS._reserved,
        true,
      ),
    ).toBe(serializer.internedId(collisionVariant.id));
  });

  it('closes nested cross-page dependencies once, including a cycle', () => {
    const consumer = createStandaloneSceneGraph();
    const sourceA = createStandaloneSceneGraph();
    const sourceB = createStandaloneSceneGraph();
    const setA = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant-a', variantAxes: [] },
    });
    setA.id = 'set-a';
    sourceA.addNode(setA);
    const variantA = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    variantA.id = 'variant-a';
    sourceA.addNode(variantA, setA.id);
    const setB = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant-b', variantAxes: [] },
    });
    setB.id = 'set-b';
    sourceB.addNode(setB);
    const variantB = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    variantB.id = 'variant-b';
    sourceB.addNode(variantB, setB.id);
    const nestedB = createInstanceNode({
      transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
      componentSetId: setB.id,
      variantId: variantB.id,
    });
    nestedB.id = 'nested-b';
    sourceA.addNode(nestedB, variantA.id);
    const nestedA = createInstanceNode({
      transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
      componentSetId: setA.id,
      variantId: variantA.id,
    });
    nestedA.id = 'nested-a';
    sourceB.addNode(nestedA, variantB.id);
    const root = createInstanceNode({
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      componentSetId: setA.id,
      variantId: variantA.id,
    });
    root.id = 'root-instance';
    consumer.addNode(root);

    const components: ComponentIndexReader = {
      resolveComponentSet: ({ pageId, nodeId }) => {
        if (pageId === 'consumer' && nodeId === setA.id) {
          return {
            address: { pageId: 'source-a', nodeId },
            node: setA,
            scene: sourceA,
          };
        }
        if (pageId === 'source-a' && nodeId === setB.id) {
          return {
            address: { pageId: 'source-b', nodeId },
            node: setB,
            scene: sourceB,
          };
        }
        if (pageId === 'source-b' && nodeId === setA.id) {
          return {
            address: { pageId: 'source-a', nodeId },
            node: setA,
            scene: sourceA,
          };
        }
        return undefined;
      },
      getComponentSet: ({ pageId, nodeId }) =>
        pageId === 'source-a' && nodeId === setA.id
          ? setA
          : pageId === 'source-b' && nodeId === setB.id
            ? setB
            : undefined,
      getVariant: ({ pageId, componentSetId, variantId }) =>
        pageId === 'source-a' &&
        componentSetId === setA.id &&
        variantId === variantA.id
          ? variantA
          : pageId === 'source-b' &&
              componentSetId === setB.id &&
              variantId === variantB.id
            ? variantB
            : undefined,
      getVariantLayer: () => undefined,
      getInstances: () => [],
    };
    const serializer = new DeltaSerializerV2(
      consumer,
      new LocalScene(consumer),
      { pageId: 'consumer', components },
    );
    const view = new DataView(serializer.serializeBulk());
    const records = readRecords(view);
    const upserts = records.filter(({ op }) => op === OPS.UPSERT);

    expect(upserts).toHaveLength(7);
    expect(
      upserts.filter(
        ({ bodyOff }) =>
          view.getUint32(bodyOff + CORE_OFFSETS.id, true) ===
          serializer.internedId(setA.id),
      ),
    ).toHaveLength(1);
    const nestedRecord = upserts.find(
      ({ bodyOff }) =>
        view.getUint32(bodyOff + CORE_OFFSETS.id, true) ===
        serializer.internedId(nestedB.id),
    )!;
    expect(
      view.getUint32(nestedRecord.bodyOff + CORE_OFFSETS._reserved, true),
    ).toBe(serializer.internedId(variantB.id));

    consumer.removeNode(root.id);
    const departed = readRecords(
      new DataView(serializer.serializeIncremental()),
    );
    expect(departed.map(({ op }) => op)).toEqual([
      OPS.REMOVE,
      OPS.REMOVE,
      OPS.REMOVE,
    ]);
    expect(serializer.internedId(setA.id)).toBeUndefined();
    expect(serializer.internedId(setB.id)).toBeUndefined();
    serializer.dispose();
  });

  it('resolves a nested instance-variant override from its source page', () => {
    const consumer = createStandaloneSceneGraph();
    const sourceA = createStandaloneSceneGraph();
    const sourceB = createStandaloneSceneGraph();
    const setA = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant-a', variantAxes: [] },
    });
    setA.id = 'set-a';
    sourceA.addNode(setA);
    const variantA = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    variantA.id = 'variant-a';
    sourceA.addNode(variantA, setA.id);
    const setB = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant-b', variantAxes: [] },
    });
    setB.id = 'set-b';
    sourceB.addNode(setB);
    const variantB = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    variantB.id = 'variant-b';
    sourceB.addNode(variantB, setB.id);
    const variantB2 = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    variantB2.id = 'variant-b-2';
    sourceB.addNode(variantB2, setB.id);
    const nested = createInstanceNode({
      transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
      componentSetId: setB.id,
      variantId: variantB.id,
    });
    nested.id = 'nested';
    nested.components.componentLayer = { id: componentLayerId('nested') };
    sourceA.addNode(nested, variantA.id);
    const root = createInstanceNode({
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      componentSetId: setA.id,
      variantId: variantA.id,
    });
    root.id = 'root';
    root.components.instanceOverrides = {
      properties: [
        {
          layerPath: [componentLayerId('nested')],
          property: {
            kind: 'component-field',
            component: 'instance',
            path: ['variantId'],
          },
          value: { kind: 'value', value: variantB2.id },
        },
      ],
    };
    consumer.addNode(root);
    const components: ComponentIndexReader = {
      resolveComponentSet: ({ pageId, nodeId }) =>
        pageId === 'consumer' && nodeId === setA.id
          ? {
              address: { pageId: 'source-a', nodeId },
              node: setA,
              scene: sourceA,
            }
          : pageId === 'source-a' && nodeId === setB.id
            ? {
                address: { pageId: 'source-b', nodeId },
                node: setB,
                scene: sourceB,
              }
            : undefined,
      getComponentSet: ({ pageId, nodeId }) =>
        pageId === 'source-a' && nodeId === setA.id
          ? setA
          : pageId === 'source-b' && nodeId === setB.id
            ? setB
            : undefined,
      getVariant: ({ pageId, componentSetId, variantId }) =>
        pageId === 'source-a' &&
        componentSetId === setA.id &&
        variantId === variantA.id
          ? variantA
          : pageId === 'source-b' && componentSetId === setB.id
            ? sourceB.getNode(variantId)
            : undefined,
      getVariantLayer: ({ pageId, componentSetId, variantId, layerPath }) =>
        pageId === 'source-a' &&
        componentSetId === setA.id &&
        variantId === variantA.id &&
        layerPath.length === 1
          ? nested
          : undefined,
      getInstances: () => [],
    };
    const registry = new DeltaWireRegistry();
    const records = collectInstanceOverrideWire(root, consumer, registry, {
      pageId: 'consumer',
      components,
    })?.records;

    expect(records).toHaveLength(1);
    expect(records?.[0]?.instanceVariant).toBe(registry.intern(variantB2.id));
  });

  it('instance appearance overrides use collection section presence, including an explicit empty collection', () => {
    const g = createStandaloneSceneGraph();
    const variant = createTestNode('frame');
    g.addNode(variant);
    const instance = createInstanceNode({
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      componentSetId: 'set',
      variantId: variant.id,
    });
    g.addNode(instance);
    g.replaceCollectionItems(instance.id, 'fills', [
      solidFill({ r: 1, g: 0, b: 0, a: 1 }),
    ]);
    g.replaceCollectionItems(instance.id, 'effects', []);

    const s = new DeltaSerializerV2(g, new LocalScene(g));
    const view = new DataView(s.serializeBulk());
    const record = readRecords(view).find(
      (entry) =>
        view.getUint32(entry.bodyOff + CORE_OFFSETS.id, true) ===
        s.internedId(instance.id),
    );
    expect(record).toBeDefined();
    const mask = view.getUint16(
      record!.bodyOff + CORE_OFFSETS.sectionMask,
      true,
    );
    expect(mask & SECTION_BITS.fills).toBeTruthy();
    expect(mask & SECTION_BITS.strokes).toBe(0);
    expect(mask & SECTION_BITS.effects).toBeTruthy();

    const fillsSection = record!.bodyOff + UPSERT_CORE_SIZE;
    expect(view.getUint16(fillsSection, true)).toBe(1);
    const effectsSection = fillsSection + 2 + 13;
    expect(view.getUint16(effectsSection, true)).toBe(0);
  });

  it('serializes transient current-layout occurrence geometry without persisting child overrides', () => {
    const graph = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    set.id = 'set';
    graph.addNode(set);
    const sourceFlex = {
      mode: 'flex' as const,
      direction: 'horizontal' as const,
      sizing: { horizontal: 'hug' as const, vertical: 'hug' as const },
      alignment: { horizontal: 'start' as const, vertical: 'start' as const },
      distribution: { mode: 'packed' as const, gap: 10 },
      wrap: false,
      counterAxis: { mode: 'auto' as const },
      stacking: 'last-on-top' as const,
      padding: { top: 5, right: 5, bottom: 5, left: 5 },
      strokesIncludedInLayout: true,
    };
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
      children: {
        clipContent: false,
        flexLayout: sourceFlex,
      },
    });
    variant.id = 'variant';
    graph.addNode(variant, set.id);
    const firstLayer = componentLayerId('first');
    const secondLayer = componentLayerId('second');
    const first = createTestNode('rect', {
      componentLayer: { id: firstLayer },
      transform: { x: 5, y: 5, width: 20, height: 10 },
    });
    first.id = 'first';
    graph.addNode(first, variant.id);
    const second = createTestNode('rect', {
      componentLayer: { id: secondLayer },
      transform: { x: 35, y: 5, width: 30, height: 10 },
    });
    second.id = 'second';
    graph.addNode(second, variant.id);
    const instance = createInstanceNode({
      transform: { x: 100, y: 50, width: 70, height: 20, rotation: 0 },
      componentSetId: set.id,
      variantId: variant.id,
    });
    instance.id = 'instance';
    instance.components.instanceOverrides = {
      properties: [
        {
          layerPath: [],
          property: {
            kind: 'component-field',
            component: 'children',
            path: ['flexLayout'],
          },
          value: {
            kind: 'value',
            value: {
              ...sourceFlex,
              distribution: { mode: 'packed', gap: 20 },
              padding: { top: 10, right: 10, bottom: 10, left: 10 },
            },
          },
        },
      ],
    };
    graph.addNode(instance);
    const components: ComponentIndexReader = {
      resolveComponentSet: ({ pageId, nodeId }) =>
        pageId === 'page' && nodeId === set.id
          ? { address: { pageId, nodeId }, node: set, scene: graph }
          : undefined,
      getComponentSet: ({ pageId, nodeId }) =>
        pageId === 'page' && nodeId === set.id
          ? graph.getNode(set.id)
          : undefined,
      getVariant: ({ pageId, componentSetId, variantId }) =>
        pageId === 'page' &&
        componentSetId === set.id &&
        variantId === variant.id
          ? graph.getNode(variant.id)
          : undefined,
      getVariantLayer: ({ pageId, componentSetId, variantId, layerPath }) =>
        pageId === 'page' &&
        componentSetId === set.id &&
        variantId === variant.id
          ? graph.getNode(layerPath[0] === firstLayer ? first.id : second.id)
          : undefined,
      getInstances: () => [],
    };
    const registry = new DeltaWireRegistry();

    const wire = collectInstanceOverrideWire(instance, graph, registry, {
      pageId: 'page',
      components,
    })!;
    const firstRecord = wire.records.find(
      ({ sourceId }) => sourceId === registry.intern(first.id),
    )!;
    const secondRecord = wire.records.find(
      ({ sourceId }) => sourceId === registry.intern(second.id),
    )!;

    expect(firstRecord.coreMask & INSTANCE_OVERRIDE_CORE_FLAGS.X).toBeTruthy();
    expect(firstRecord).toMatchObject({ x: 10, y: 10 });
    expect(secondRecord).toMatchObject({ x: 50, y: 10 });
    expect(wire.rootTransform).toMatchObject({ width: 90, height: 30 });
    expect(instance.components.instanceOverrides?.properties).toHaveLength(1);

    const serializer = new DeltaSerializerV2(graph, new LocalScene(graph), {
      pageId: 'page',
      components,
    });
    const view = new DataView(serializer.serializeBulk());
    const instanceRecord = readRecords(view).find(
      ({ bodyOff }) =>
        view.getUint32(bodyOff + CORE_OFFSETS.id, true) ===
        serializer.internedId(instance.id),
    )!;
    expect(view.getFloat32(instanceRecord.bodyOff + CORE_OFFSETS.w, true)).toBe(
      90,
    );
    expect(view.getFloat32(instanceRecord.bodyOff + CORE_OFFSETS.h, true)).toBe(
      30,
    );
    const decoded = new DecodedPoolV2();
    applyDeltaV2ToPool(decoded, serializer.serializeBulk());
    const decodedInstanceId = serializer.internedId(instance.id);
    if (decodedInstanceId === undefined)
      throw new Error('Serialized instance has no wire identity');
    expect(decoded.get(decodedInstanceId)?.instanceOverrides?.records).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sourceId: serializer.internedId(first.id),
          x: 10,
          y: 10,
        }),
        expect.objectContaining({
          sourceId: serializer.internedId(second.id),
          x: 50,
          y: 10,
        }),
      ]),
    );
  });

  it('measures effective instance text before resolving enclosing Hug geometry', () => {
    const graph = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    set.id = 'set';
    graph.addNode(set);
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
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
          padding: { top: 5, right: 5, bottom: 5, left: 5 },
          strokesIncludedInLayout: true,
        },
      },
    });
    variant.id = 'variant';
    graph.addNode(variant, set.id);
    const labelLayer = componentLayerId('label');
    const label = createTestNode('text', {
      componentLayer: { id: labelLayer },
      transform: { x: 5, y: 5, width: 20, height: 10 },
    });
    label.id = 'label';
    label.components.text!.autoResize = 'auto-both';
    setPlainTextOnYFragment(label.components.text!.doc, 'Base');
    graph.addNode(label, variant.id);
    const instance = createInstanceNode({
      transform: { x: 0, y: 0, width: 30, height: 20, rotation: 0 },
      componentSetId: set.id,
      variantId: variant.id,
    });
    instance.id = 'instance';
    // One encoded override fits the 4 KiB wire-batch admission ledger; measuring
    // it independently for outer Flex and occurrence records would not.
    const overrideText = 'x'.repeat(2_100);
    instance.components.instanceOverrides = {
      properties: [
        {
          layerPath: [labelLayer],
          property: { kind: 'text-field', field: 'content' },
          value: { kind: 'value', value: overrideText },
        },
      ],
    };
    graph.addNode(instance);
    setActiveTextLayoutMetricsProvider({
      internFont: () => 1,
      measureText: ({ revision, document }) => {
        const content = new TextDecoder().decode(document);
        const width = content.includes(overrideText) ? 120 : 20;
        return {
          revision,
          logicalSize: { width, height: 20 },
          firstLine: { blockSize: 20, baselineFromTop: 15 },
        };
      },
    });

    const serializer = new DeltaSerializerV2(graph, new LocalScene(graph), {
      pageId: 'page',
      components: createTestComponentIndex(graph),
    });
    const view = new DataView(serializer.serializeBulk());
    const record = readRecords(view).find(
      ({ bodyOff }) =>
        view.getUint32(bodyOff + CORE_OFFSETS.id, true) ===
        serializer.internedId(instance.id),
    )!;

    expect(view.getFloat32(record.bodyOff + CORE_OFFSETS.w, true)).toBe(130);
    expect(view.getFloat32(record.bodyOff + CORE_OFFSETS.h, true)).toBe(30);
  });

  it('transports component-property visibility reflow and root Hug without explicit overrides', () => {
    const graph = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      componentPropertyDefs: {
        definitions: [
          {
            id: 'show-first',
            name: 'Show first',
            type: 'boolean',
            defaultValue: true,
          },
        ],
      },
    });
    set.id = 'set';
    graph.addNode(set);
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
      children: {
        clipContent: false,
        flexLayout: {
          mode: 'flex',
          direction: 'horizontal',
          sizing: { horizontal: 'hug', vertical: 'hug' },
          alignment: { horizontal: 'start', vertical: 'start' },
          distribution: { mode: 'packed', gap: 10 },
          wrap: false,
          counterAxis: { mode: 'auto' },
          stacking: 'last-on-top',
          padding: { top: 5, right: 5, bottom: 5, left: 5 },
          strokesIncludedInLayout: true,
        },
      },
    });
    variant.id = 'variant';
    graph.addNode(variant, set.id);
    const first = createTestNode('rect', {
      componentLayer: { id: componentLayerId('first') },
      componentPropertyRefs: { visible: 'show-first' },
      transform: { x: 5, y: 5, width: 20, height: 10 },
    });
    first.id = 'first';
    graph.addNode(first, variant.id);
    const second = createTestNode('rect', {
      componentLayer: { id: componentLayerId('second') },
      transform: { x: 35, y: 5, width: 30, height: 10 },
    });
    second.id = 'second';
    graph.addNode(second, variant.id);
    const instance = createInstanceNode({
      transform: { x: 100, y: 50, width: 100, height: 20, rotation: 0 },
      componentSetId: set.id,
      variantId: variant.id,
    });
    instance.id = 'instance';
    instance.components.componentProperties = {
      values: { 'show-first': false },
    };
    const outer = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 130, height: 30 },
      children: {
        clipContent: false,
        flexLayout: {
          mode: 'flex',
          direction: 'horizontal',
          sizing: { horizontal: 'hug', vertical: 'hug' },
          alignment: { horizontal: 'start', vertical: 'start' },
          distribution: { mode: 'packed', gap: 10 },
          wrap: false,
          counterAxis: { mode: 'auto' },
          stacking: 'last-on-top',
          padding: { top: 5, right: 5, bottom: 5, left: 5 },
          strokesIncludedInLayout: true,
        },
      },
    });
    outer.id = 'outer';
    graph.addNode(outer);
    graph.addNode(instance, outer.id);
    const sibling = createTestNode('rect', {
      transform: { x: 115, y: 5, width: 20, height: 10 },
    });
    sibling.id = 'sibling';
    graph.addNode(sibling, outer.id);
    let publish: ((change: ComponentIndexChange) => void) | undefined;
    const reader = createTestComponentIndex(graph);
    const components: ComponentIndexReader & ComponentIndexChangeSource = {
      ...reader,
      subscribeComponentIndex: (listener) => {
        publish = listener;
        return () => {
          publish = undefined;
        };
      },
    };
    const registry = new DeltaWireRegistry();

    const occurrence = collectInstanceOverrideWire(instance, graph, registry, {
      pageId: 'page',
      components,
    })!;

    expect(instance.components.instanceOverrides?.properties).toEqual([]);
    expect(occurrence.rootTransform).toMatchObject({ width: 40, height: 20 });
    expect(
      occurrence.records.find(
        ({ sourceId }) => sourceId === registry.intern(second.id),
      ),
    ).toMatchObject({ x: 5, y: 5 });

    const serializer = new DeltaSerializerV2(graph, new LocalScene(graph), {
      pageId: 'page',
      components,
    });
    const view = new DataView(serializer.serializeBulk());
    const core = (wire: DataView, id: string): DecodedRecord =>
      readRecords(wire).find(
        ({ op, bodyOff }) =>
          op === OPS.UPSERT &&
          wire.getUint32(bodyOff + CORE_OFFSETS.id, true) ===
            serializer.internedId(id),
      )!;
    const instanceRecord = core(view, instance.id);
    const outerRecord = core(view, outer.id);
    const siblingRecord = core(view, sibling.id);
    expect(view.getFloat32(instanceRecord.bodyOff + CORE_OFFSETS.w, true)).toBe(
      40,
    );
    expect(view.getFloat32(instanceRecord.bodyOff + CORE_OFFSETS.h, true)).toBe(
      20,
    );
    expect(view.getFloat32(outerRecord.bodyOff + CORE_OFFSETS.w, true)).toBe(
      80,
    );
    expect(view.getFloat32(siblingRecord.bodyOff + CORE_OFFSETS.x, true)).toBe(
      55,
    );

    graph.updateComponent(instance.id, 'instanceOverrides', {
      properties: [
        {
          layerPath: [],
          property: {
            kind: 'component-field',
            component: 'children',
            path: ['flexLayout', 'padding', 'left'],
          },
          value: { kind: 'value', value: 9 },
        },
      ],
    });
    const overrideIncremental = new DataView(
      serializer.serializeIncremental(new Set([instance.id])),
    );
    expect(
      overrideIncremental.getFloat32(
        core(overrideIncremental, instance.id).bodyOff + CORE_OFFSETS.w,
        true,
      ),
    ).toBe(44);
    expect(
      overrideIncremental.getFloat32(
        core(overrideIncremental, outer.id).bodyOff + CORE_OFFSETS.w,
        true,
      ),
    ).toBe(84);
    expect(
      overrideIncremental.getFloat32(
        core(overrideIncremental, sibling.id).bodyOff + CORE_OFFSETS.x,
        true,
      ),
    ).toBe(59);

    graph.updateComponent(second.id, 'transform', { width: 40 });
    publish?.({
      pageId: 'page',
      nodeIds: new Set([second.id]),
      componentSetIds: new Set([set.id]),
    });
    const incremental = new DataView(
      serializer.serializeIncremental(new Set()),
    );
    const nextInstance = core(incremental, instance.id);
    const nextOuter = core(incremental, outer.id);
    const nextSibling = core(incremental, sibling.id);
    expect(
      incremental.getFloat32(nextInstance.bodyOff + CORE_OFFSETS.w, true),
    ).toBe(54);
    expect(
      incremental.getFloat32(nextOuter.bodyOff + CORE_OFFSETS.w, true),
    ).toBe(94);
    expect(
      incremental.getFloat32(nextSibling.bodyOff + CORE_OFFSETS.x, true),
    ).toBe(69);

    const hydrated = decodeNativeSceneSnapshot(
      encodeNativeSceneSnapshot(graph, graph.getRootIds()),
    );
    const hydratedSerializer = new DeltaSerializerV2(
      hydrated,
      new LocalScene(hydrated),
      {
        pageId: 'page',
        components: createTestComponentIndex(hydrated),
      },
    );
    const hydratedBulk = new DataView(hydratedSerializer.serializeBulk());
    const hydratedCore = (id: string): DecodedRecord =>
      readRecords(hydratedBulk).find(
        ({ op, bodyOff }) =>
          op === OPS.UPSERT &&
          hydratedBulk.getUint32(bodyOff + CORE_OFFSETS.id, true) ===
            hydratedSerializer.internedId(id),
      )!;
    expect(
      hydratedBulk.getFloat32(
        hydratedCore(instance.id).bodyOff + CORE_OFFSETS.w,
        true,
      ),
    ).toBe(54);
    expect(
      hydratedBulk.getFloat32(
        hydratedCore(outer.id).bodyOff + CORE_OFFSETS.w,
        true,
      ),
    ).toBe(94);
    expect(
      hydratedBulk.getFloat32(
        hydratedCore(sibling.id).bodyOff + CORE_OFFSETS.x,
        true,
      ),
    ).toBe(69);
    expect(
      new DataView(
        hydratedSerializer.serializeIncremental(new Set()),
      ).getUint32(6, true),
    ).toBe(0);

    const flex = variant.components.children!.flexLayout!;
    graph.updateComponent(variant.id, 'children', {
      flexLayout: {
        ...flex,
        distribution: { ...flex.distribution, gap: Number.NaN },
      },
    });
    publish?.({
      pageId: 'page',
      nodeIds: new Set([variant.id]),
      componentSetIds: new Set([set.id]),
    });
    const arrival = createTestNode('rect');
    arrival.id = 'arrival-before-failed-projection';
    graph.addNode(arrival);
    expect(() =>
      serializer.serializeIncremental(new Set([arrival.id])),
    ).toThrow(
      /layout projection failed|refusing stale native geometry|contains a non-finite number/,
    );

    graph.updateComponent(variant.id, 'children', {
      flexLayout: {
        ...flex,
        distribution: { ...flex.distribution, gap: 10 },
      },
    });
    publish?.({
      pageId: 'page',
      nodeIds: new Set([variant.id]),
      componentSetIds: new Set([set.id]),
    });
    const recovery = new DataView(serializer.serializeIncremental(new Set()));
    expect(recovery.getUint16(10, true) & HEADER_FLAGS.BULK).toBe(
      HEADER_FLAGS.BULK,
    );
    expect(
      recovery.getFloat32(
        core(recovery, instance.id).bodyOff + CORE_OFFSETS.w,
        true,
      ),
    ).toBe(54);
    expect(core(recovery, arrival.id)).toBeDefined();
    expect(
      new DataView(serializer.serializeIncremental(new Set())).getUint32(
        6,
        true,
      ),
    ).toBe(0);
  });

  it('materializes thousands of direct occurrence overrides in one keyed walk', () => {
    const graph = createStandaloneSceneGraph();
    const variantId = 'scale-variant';
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: variantId, variantAxes: [] },
    });
    set.id = 'scale-set';
    graph.addNode(set);
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    variant.id = variantId;
    graph.addNode(variant, set.id);
    const overrides = [];
    for (let index = 0; index < 2_000; index += 1) {
      const logicalId = componentLayerId(`scale-${index}`);
      const child = createTestNode('rect', {
        componentLayer: { id: logicalId },
      });
      child.id = `scale-child-${index}`;
      graph.addNode(child, variant.id);
      overrides.push({
        layerPath: [logicalId],
        property: {
          kind: 'component-field' as const,
          component: 'appearance' as const,
          path: ['opacity'] as const,
        },
        value: { kind: 'value' as const, value: 0.5 },
      });
    }
    const instance = createInstanceNode({
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      componentSetId: set.id,
      variantId,
    });
    instance.id = 'scale-instance';
    instance.components.instanceOverrides = { properties: overrides };
    graph.addNode(instance);

    const wire = collectInstanceOverrideWire(
      instance,
      graph,
      new DeltaWireRegistry(),
      { pageId: 'page', components: createTestComponentIndex(graph) },
    );

    expect(wire?.records).toHaveLength(2_000);
  });

  it('projects normalized descendant overrides to the active source and carries one canonical hash', () => {
    const g = createStandaloneSceneGraph();
    const layerId = componentLayerId('label');
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    set.id = 'set';
    g.addNode(set);
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    variant.id = 'variant';
    g.addNode(variant, set.id);
    const child = createTestNode('rect', {
      componentLayer: { id: layerId },
      appearance: { opacity: 1 },
      transform: { width: 100, height: 50 },
    });
    child.id = 'child';
    g.addNode(child, variant.id);
    const overrideFill = solidFill({ r: 1, g: 0, b: 0, a: 1 });
    const instance = createTestNode('frame', {
      instance: { componentSetId: set.id, variantId: variant.id },
      instanceOverrides: {
        properties: [
          {
            layerPath: [layerId],
            property: {
              kind: 'component-field',
              component: 'appearance',
              path: ['opacity'],
            },
            value: { kind: 'value', value: 0.4 },
          },
          {
            layerPath: [layerId],
            property: {
              kind: 'component-field',
              component: 'fills',
              path: ['fills'],
            },
            value: { kind: 'value', value: [overrideFill] },
          },
          {
            layerPath: [layerId],
            property: {
              kind: 'component-field',
              component: 'transform',
              path: ['width'],
            },
            value: { kind: 'value', value: 240 },
          },
          {
            layerPath: [layerId],
            property: {
              kind: 'component-field',
              component: 'transform',
              path: ['height'],
            },
            value: { kind: 'value', value: 120 },
          },
        ],
      },
    });
    instance.id = 'instance';
    g.addNode(instance);
    const components: ComponentIndexReader = {
      resolveComponentSet: ({ pageId, nodeId }) =>
        pageId === 'page' && nodeId === set.id
          ? { address: { pageId, nodeId }, node: set, scene: g }
          : undefined,
      getComponentSet: ({ pageId, nodeId }) =>
        pageId === 'page' && nodeId === set.id ? set : undefined,
      getVariant: ({ pageId, componentSetId, variantId }) =>
        pageId === 'page' &&
        componentSetId === set.id &&
        variantId === variant.id
          ? variant
          : undefined,
      getVariantLayer: ({ pageId, componentSetId, variantId, layerPath }) =>
        pageId === 'page' &&
        componentSetId === set.id &&
        variantId === variant.id &&
        layerPath.length === 1 &&
        layerPath[0] === layerId
          ? child
          : undefined,
      getInstances: () => [],
    };

    expect(
      collectInstanceOverrideWire(instance, g, new DeltaWireRegistry(), {
        pageId: 'page',
        components,
      })?.records[0],
    ).toMatchObject({ width: 240, height: 120 });

    const serializer = new DeltaSerializerV2(g, new LocalScene(g), {
      pageId: 'page',
      components,
    });
    const view = new DataView(serializer.serializeBulk());
    const record = readRecords(view).find(
      (entry) =>
        view.getUint32(entry.bodyOff + CORE_OFFSETS.id, true) ===
        serializer.internedId(instance.id),
    )!;
    const mask = view.getUint16(
      record.bodyOff + CORE_OFFSETS.sectionMask,
      true,
    );
    expect(mask & SECTION_BITS.instanceOverrides).toBe(
      SECTION_BITS.instanceOverrides,
    );

    // Instance overrides are the final token section. This record carries
    // one solid fill payload: count u16 + fill header 8 B + solid paint 5 B.
    const fillPayloadSize = 2 + 8 + 5;
    const section =
      record.bodyOff +
      record.bodyLen -
      (INSTANCE_OVERRIDE_HEADER_SIZE +
        INSTANCE_OVERRIDE_RECORD_SIZE +
        fillPayloadSize);
    expect(view.getUint32(section, true)).not.toBe(0);
    expect(view.getUint32(section + 4, true)).not.toBe(0);
    expect(view.getUint16(section + 8, true)).toBe(1);
    expect(view.getUint32(section + 10, true)).toBe(
      serializer.internedId(child.id),
    );
    const overrideRecord = section + INSTANCE_OVERRIDE_HEADER_SIZE;
    expect(
      view.getUint16(
        overrideRecord + INSTANCE_OVERRIDE_RECORD_OFFSETS.coreMask,
        true,
      ) & INSTANCE_OVERRIDE_CORE_FLAGS.OPACITY,
    ).toBe(INSTANCE_OVERRIDE_CORE_FLAGS.OPACITY);
    expect(
      view.getFloat32(
        overrideRecord + INSTANCE_OVERRIDE_RECORD_OFFSETS.opacity,
        true,
      ),
    ).toBeCloseTo(0.4);
    const coreMask = view.getUint16(
      overrideRecord + INSTANCE_OVERRIDE_RECORD_OFFSETS.coreMask,
      true,
    );
    expect(coreMask & INSTANCE_OVERRIDE_CORE_FLAGS.WIDTH).toBe(
      INSTANCE_OVERRIDE_CORE_FLAGS.WIDTH,
    );
    expect(coreMask & INSTANCE_OVERRIDE_CORE_FLAGS.HEIGHT).toBe(
      INSTANCE_OVERRIDE_CORE_FLAGS.HEIGHT,
    );
    expect(
      view.getFloat32(
        overrideRecord + INSTANCE_OVERRIDE_RECORD_OFFSETS.width,
        true,
      ),
    ).toBe(240);
    expect(
      view.getFloat32(
        overrideRecord + INSTANCE_OVERRIDE_RECORD_OFFSETS.height,
        true,
      ),
    ).toBe(120);
    expect(
      view.getUint16(
        overrideRecord + INSTANCE_OVERRIDE_RECORD_OFFSETS.scopeCount,
        true,
      ),
    ).toBe(0);
    expect(
      view.getUint16(
        overrideRecord + INSTANCE_OVERRIDE_RECORD_OFFSETS.sectionMask,
        true,
      ) & SECTION_BITS.fills,
    ).toBe(SECTION_BITS.fills);
    expect(
      view.getUint16(overrideRecord + INSTANCE_OVERRIDE_RECORD_SIZE, true),
    ).toBe(1);
  });

  it('instance with a missing variant serializes _reserved = 0 (paints nothing)', () => {
    const g = createStandaloneSceneGraph();
    g.addNode(
      createTestNode('frame', {
        instance: {
          componentSetId: 'main',
          variantId: 'no-such-variant',
        },
      }),
      null,
    );
    const s = new DeltaSerializerV2(g, new LocalScene(g));
    const view = new DataView(s.serializeBulk());
    const records = readRecords(view);
    expect(records).toHaveLength(1);
    const { bodyOff } = recordAt(records, 0);
    expect(view.getUint8(bodyOff + CORE_OFFSETS.kind)).toBe(KINDS_V2.instance);
    expect(view.getUint32(bodyOff + CORE_OFFSETS._reserved, true)).toBe(0);
  });

  it('component props (B.1a): a variant-child ref and the instance value share one interned def-id', () => {
    // A variant-child binds its visibility to component-property `p1`
    // (`componentPropertyReferences.visible`); an instance sets `p1 = false`
    // (`componentProperties.values`). Both must serialize the SAME interned
    // def-id under the componentProps section (bit 128), so the Rust reader can
    // match the child's `visible` ref against the instance's value.
    const g = createStandaloneSceneGraph();
    // Child: a rect with NO fills (empty) so its ONLY section is componentProps.
    const child = createTestNode('rect', {
      fills: { fills: [] },
      componentPropertyRefs: { visible: 'p1' },
    });
    g.addNode(child, null);
    // Instance: a frame carrying the `instance` marker + a componentProperties
    // value for `p1`. An instance serializes as bare CORE + the values section.
    const instance = createInstanceNode({
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      componentSetId: 'set',
      variantId: 'variant',
    });
    instance.components.componentProperties = { values: { p1: false } };
    g.addNode(instance, null);

    const s = new DeltaSerializerV2(g, new LocalScene(g));
    const view = new DataView(s.serializeBulk());
    const records = readRecords(view);

    const childRec = records.find(
      (r) =>
        view.getUint32(r.bodyOff + CORE_OFFSETS.id, true) ===
        s.internedId(child.id),
    ) as DecodedRecord;
    const instRec = records.find(
      (r) =>
        view.getUint32(r.bodyOff + CORE_OFFSETS.id, true) ===
        s.internedId(instance.id),
    ) as DecodedRecord;
    expect(childRec).toBeDefined();
    expect(instRec).toBeDefined();

    // Both nodes carry the componentProps section bit.
    const childMask = view.getUint16(
      childRec.bodyOff + CORE_OFFSETS.sectionMask,
      true,
    );
    const instMask = view.getUint16(
      instRec.bodyOff + CORE_OFFSETS.sectionMask,
      true,
    );
    expect(childMask & SECTION_BITS.componentProps).toBeTruthy();
    expect(instMask & SECTION_BITS.componentProps).toBeTruthy();

    // CHILD refs section (its only section): visible u32, characters u32, main u32.
    const childSec = childRec.bodyOff + UPSERT_CORE_SIZE;
    const childVisibleDef = view.getUint32(childSec, true);
    expect(childVisibleDef).not.toBe(0); // bound
    expect(view.getUint32(childSec + 4, true)).toBe(0); // characters unbound
    expect(view.getUint32(childSec + 8, true)).toBe(0); // mainComponent unbound

    // INSTANCE section: a refs PREFIX (visible/characters/mainComponent u32×3,
    // all 0 for this outer instance) THEN count u16, then defId u32 + kind u8
    // (0 = bool) + value u8.
    const instSec = instRec.bodyOff + UPSERT_CORE_SIZE;
    expect(view.getUint32(instSec, true)).toBe(0); // visible ref unbound
    expect(view.getUint32(instSec + 4, true)).toBe(0); // characters ref unbound
    expect(view.getUint32(instSec + 8, true)).toBe(0); // mainComponent ref unbound
    const instValues = instSec + 12; // values follow the 12-byte refs prefix
    expect(view.getUint16(instValues, true)).toBe(1); // one value
    const instValueDef = view.getUint32(instValues + 2, true);
    expect(view.getUint8(instValues + 6)).toBe(0); // PROP_VALUE_BOOL
    expect(view.getUint8(instValues + 7)).toBe(0); // false

    // THE KEY PROPERTY: the child's `visible` ref and the instance's value key
    // resolve to the SAME interned def-id; the wire join the reader relies on.
    expect(instValueDef).toBe(childVisibleDef);
  });

  it('component props serialize effective boolean/text defaults and re-emit instances when defaults change', () => {
    const g = createStandaloneSceneGraph();
    const variant = createTestNode('frame');
    g.addNode(variant, null);
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: variant.id, variantAxes: [] },
      componentPropertyDefs: {
        definitions: [
          {
            id: 'visible',
            name: 'Visible',
            type: 'boolean',
            defaultValue: true,
          },
          { id: 'label', name: 'Label', type: 'text', defaultValue: 'Default' },
        ],
      },
    });
    g.addNode(set, null);
    const instance = createInstanceNode({
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      componentSetId: set.id,
      variantId: variant.id,
    });
    g.addNode(instance, null);

    const s = new DeltaSerializerV2(g, new LocalScene(g));
    const bulk = new DataView(s.serializeBulk());
    const bulkRecord = readRecords(bulk).find(
      (r) =>
        bulk.getUint32(r.bodyOff + CORE_OFFSETS.id, true) ===
        s.internedId(instance.id),
    ) as DecodedRecord;
    const values = bulkRecord.bodyOff + UPSERT_CORE_SIZE + 12;
    expect(bulk.getUint16(values, true)).toBe(2);
    expect(bulk.getUint8(values + 6)).toBe(0);
    expect(bulk.getUint8(values + 7)).toBe(1);
    const defaultText = values + 8;
    expect(bulk.getUint8(defaultText + 4)).toBe(1);
    const defaultTextLength = bulk.getUint32(defaultText + 5, true);
    expect(
      new TextDecoder().decode(
        new Uint8Array(bulk.buffer, defaultText + 9, defaultTextLength),
      ),
    ).toBe('Default');

    g.updateComponent(set.id, 'componentPropertyDefs', {
      definitions: [
        {
          id: 'visible',
          name: 'Visible',
          type: 'boolean',
          defaultValue: false,
        },
        { id: 'label', name: 'Label', type: 'text', defaultValue: 'Edited' },
      ],
    });
    const incremental = new DataView(s.serializeIncremental());
    const instanceRecords = readRecords(incremental).filter(
      (r) =>
        incremental.getUint32(r.bodyOff + CORE_OFFSETS.id, true) ===
        s.internedId(instance.id),
    );
    expect(instanceRecords).toHaveLength(1);
    const editedValues = instanceRecords[0]!.bodyOff + UPSERT_CORE_SIZE + 12;
    expect(incremental.getUint16(editedValues, true)).toBe(2);
    expect(incremental.getUint8(editedValues + 6)).toBe(0);
    expect(incremental.getUint8(editedValues + 7)).toBe(0);
    const editedText = editedValues + 8;
    const editedTextLength = incremental.getUint32(editedText + 5, true);
    expect(
      new TextDecoder().decode(
        new Uint8Array(incremental.buffer, editedText + 9, editedTextLength),
      ),
    ).toBe('Edited');
  });

  it('ordinary incrementals do not scan all nodes for default dependents', () => {
    const g = createStandaloneSceneGraph();
    const rect = createTestNode('rect');
    g.addNode(rect, null);
    const s = new DeltaSerializerV2(g, new LocalScene(g));
    s.serializeBulk();
    const allNodes = vi.spyOn(g, 'getAllNodes');
    g.updateComponent(rect.id, 'appearance', { opacity: 0.5 });
    s.serializeIncremental();
    expect(allNodes).not.toHaveBeenCalled();
  });

  it('instance-swap (CP-E): a nested instance emits its mainComponent ref; an outer instance encodes the swap value as a ref to the target set default variant', () => {
    // Target componentSet Y with a default variant. Source set S with an
    // instanceSwap def `swap1`. A nested instance binds its `mainComponent` to
    // `swap1`; an outer instance-of-S sets `swap1 = Y` → the wire must carry the
    // nested instance's mainComponent ref AND encode the outer's value as a `ref`
    // to Y's DEFAULT variant (engine-resolved), so the Rust lens repoints.
    const g = createStandaloneSceneGraph();
    // Target set Y with a default variant (a plain serializable frame: the
    // serializer resolves set → defaultVariant → interned id; it needn't be a
    // structurally-valid variant for this wire test).
    const targetVariant = createTestNode('frame');
    g.addNode(targetVariant, null);
    const targetSet = createTestNode('frame', {
      componentSet: { defaultVariantId: targetVariant.id, variantAxes: [] },
    });
    g.addNode(targetSet, null);

    // Source set S with an instanceSwap def `swap1`.
    const sourceSet = createTestNode('frame', {
      componentSet: { defaultVariantId: targetVariant.id, variantAxes: [] },
      componentPropertyDefs: {
        definitions: [
          {
            id: 'swap1',
            name: 'Icon',
            type: 'instanceSwap',
            defaultValue: targetSet.id,
          },
        ],
      },
    });
    g.addNode(sourceSet, null);

    // Nested instance: an instance carrying a mainComponent ref to `swap1`.
    const nested = createInstanceNode({
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      componentSetId: sourceSet.id,
      variantId: targetVariant.id,
    });
    nested.components.componentPropertyRefs = { mainComponent: 'swap1' };
    g.addNode(nested, null);

    // Outer instance-of-S: swaps `swap1` to target set Y.
    const outer = createInstanceNode({
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      componentSetId: sourceSet.id,
      variantId: targetVariant.id,
    });
    outer.components.componentProperties = { values: { swap1: targetSet.id } };
    g.addNode(outer, null);

    const s = new DeltaSerializerV2(g, new LocalScene(g));
    const view = new DataView(s.serializeBulk());
    const records = readRecords(view);

    const nestedRec = records.find(
      (r) =>
        view.getUint32(r.bodyOff + CORE_OFFSETS.id, true) ===
        s.internedId(nested.id),
    ) as DecodedRecord;
    const outerRec = records.find(
      (r) =>
        view.getUint32(r.bodyOff + CORE_OFFSETS.id, true) ===
        s.internedId(outer.id),
    ) as DecodedRecord;
    expect(nestedRec).toBeDefined();
    expect(outerRec).toBeDefined();

    // NESTED instance section: refs prefix; mainComponent (slot 2, +8) bound.
    const nestedSec = nestedRec.bodyOff + UPSERT_CORE_SIZE;
    expect(view.getUint32(nestedSec, true)).toBe(0); // visible unbound
    expect(view.getUint32(nestedSec + 4, true)).toBe(0); // characters unbound
    const nestedMainRef = view.getUint32(nestedSec + 8, true);
    expect(nestedMainRef).not.toBe(0); // mainComponent bound to swap1
    expect(view.getUint16(nestedSec + 12, true)).toBe(1); // effective default value
    expect(view.getUint8(nestedSec + 18)).toBe(2); // PROP_VALUE_REF
    expect(view.getUint32(nestedSec + 19, true)).toBe(
      s.internedId(targetVariant.id),
    );

    // OUTER instance section: refs prefix all-0, then one REF value.
    const outerSec = outerRec.bodyOff + UPSERT_CORE_SIZE;
    expect(view.getUint32(outerSec + 8, true)).toBe(0); // outer has no mainComponent ref
    const outerValues = outerSec + 12;
    expect(view.getUint16(outerValues, true)).toBe(1); // one value
    const outerValueDef = view.getUint32(outerValues + 2, true);
    expect(view.getUint8(outerValues + 6)).toBe(2); // PROP_VALUE_REF (instanceSwap)
    const swapTarget = view.getUint32(outerValues + 7, true);

    // The swap TARGET is Y's DEFAULT variant (engine-resolved), interned.
    expect(swapTarget).toBe(s.internedId(targetVariant.id));
    // The wire join: the nested instance's mainComponent ref and the outer's swap
    // value key are the SAME interned def-id (`swap1`).
    expect(nestedMainRef).toBe(outerValueDef);
  });

  it('a variant that comes back re-emits its instances with the new wire number', () => {
    // An instance carries its variant by interned number. Interning is
    // monotonic and a REMOVE retires the entry, so a deleted-then-undone variant
    // returns under a DIFFERENT number while the untouched instances still hold
    // the old one, which resolves to nothing. On screen the component reappears
    // in the layers panel and every instance of it stays blank.
    const g = createStandaloneSceneGraph();
    const set = createTestNode('frame');
    g.addNode(set, null);
    g.updateComponent(set.id, 'children', {});
    const variant = createTestNode('frame');
    g.addNode(variant, set.id);
    g.updateComponent(variant.id, 'componentVariant', { coordinates: {} });
    g.updateComponent(set.id, 'componentSet', { defaultVariantId: variant.id });
    const instance = createInstanceNode({
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      componentSetId: set.id,
      variantId: variant.id,
    });
    g.addNode(instance, null);

    const s = new DeltaSerializerV2(g, new LocalScene(g));
    s.serializeBulk();
    const firstVariantRef = s.internedId(variant.id);

    // Delete the variant, then put it back: what an undo does.
    g.removeNode(variant.id);
    s.serializeIncremental();
    const restored = { ...variant };
    g.addNode(restored, set.id);
    g.updateComponent(restored.id, 'componentVariant', { coordinates: {} });

    const view = new DataView(s.serializeIncremental());
    const records = readRecords(view);
    const secondVariantRef = s.internedId(variant.id);
    expect(secondVariantRef).not.toBe(firstVariantRef);

    const instanceRecord = records.find(
      (r) =>
        r.op === OPS.UPSERT &&
        view.getUint32(r.bodyOff + CORE_OFFSETS.id, true) ===
          s.internedId(instance.id),
    );
    expect(
      instanceRecord,
      'the instance must be re-emitted, or it keeps pointing at a number nothing answers to',
    ).toBeDefined();
    expect(
      view.getUint32(
        (instanceRecord as DecodedRecord).bodyOff + CORE_OFFSETS._reserved,
        true,
      ),
    ).toBe(secondVariantRef);
  });

  it('incremental REMOVE: a deleted leaf emits one REMOVE and retires its id', () => {
    const g = createStandaloneSceneGraph();
    const r = createTestNode('rect');
    g.addNode(r, null);
    const s = new DeltaSerializerV2(g, new LocalScene(g));
    s.serializeBulk();
    const interned = s.internedId(r.id);
    expect(interned).toBe(1);

    g.removeNode(r.id);
    const view = new DataView(s.serializeIncremental());
    const records = readRecords(view);
    expect(records).toHaveLength(1);
    expect(recordAt(records, 0).op).toBe(OPS.REMOVE);
    expect(recordAt(records, 0).bodyLen).toBe(4);
    expect(view.getUint32(recordAt(records, 0).bodyOff, true)).toBe(interned);
    expect(s.internedId(r.id)).toBeUndefined();
  });
});

/** Decode one delta buffer and return its canonical pool dump. */
function dumpOf(buf: ArrayBuffer): string {
  const pool = new DecodedPoolV2();
  applyDeltaV2ToPool(pool, buf);
  return dumpPoolJsonV2(pool);
}

describe('DeltaSerializerV2 × LocalScene (merged scene)', () => {
  it('golden §9a: a scene built as ghosts dumps identically to the same scene committed', () => {
    // The SAME BaseNode objects drive both routes (the graph copies values in;
    // LocalScene stores the reference), so ids and component data are
    // literally shared: the comparison is id-stable by construction.
    const frame = createNode('frame', {
      transform: { x: 10, y: 20, width: 300, height: 200, rotation: 0 },
      children: { clipContent: true },
    });
    const child = createNode('rect', {
      transform: { x: 5, y: 5, width: 40, height: 40, rotation: 15 },
      fills: {
        fills: [solidFill({ r: 1, g: 0, b: 0, a: 1 }, { opacity: 0.5 })],
      },
      cornerRadius: {
        cornerRadius: perCornerValue({
          topLeft: 1,
          topRight: 2,
          bottomRight: 3,
          bottomLeft: 4,
        }),
      },
    });
    const ellipse = createNode('ellipse', {
      transform: { x: 60, y: 5, width: 30, height: 30, rotation: 0 },
      effects: { effects: [{ type: 'blur', visible: true, radius: 6 }] },
    });
    const rootRect = createNode('rect', {
      transform: { x: 400, y: 0, width: 50, height: 50, rotation: 0 },
      strokes: {
        strokes: [
          {
            paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
            weight: uniformValue(2),
            opacity: 1,
            position: 'outside',
            visible: true,
          },
        ],
      },
    });

    // Route 1 (committed): the nodes live on the graph, overlay empty.
    const committed = createStandaloneSceneGraph();
    committed.addNode(frame, null);
    committed.addNode(child, frame.id);
    committed.addNode(ellipse, frame.id);
    committed.addNode(rootRect, null);
    const committedDump = dumpOf(
      new DeltaSerializerV2(
        committed,
        new LocalScene(committed),
      ).serializeBulk(),
    );

    // Route 2, ghosts: an EMPTY graph; the same nodes enter as LocalScene
    // ghosts in the same DFS-encounter order.
    const empty = createStandaloneSceneGraph();
    const overlay = new LocalScene(empty);
    overlay.forOwner('test').addGhost(frame, null);
    overlay.forOwner('test').addGhost(child, frame.id);
    overlay.forOwner('test').addGhost(ellipse, frame.id);
    overlay.forOwner('test').addGhost(rootRect, null);
    const ghostDump = dumpOf(
      new DeltaSerializerV2(empty, overlay).serializeBulk(),
    );

    expect(ghostDump).toBe(committedDump);
  });

  it('golden §9a: overlay mechanics (override + hide + ghost) == the committed final state', () => {
    const mkFrame = () =>
      createNode('frame', {
        transform: { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
      });
    const mkRect = (x: number) =>
      createTestNode('rect', {
        transform: { x, y: 10, width: 50, height: 40 },
        fills: { fills: [solidFill({ r: 0, g: 1, b: 0, a: 1 })] },
      });

    // Route 1, the FINAL state, committed directly: frame with the rect
    // already at x=99, plus the ghost-to-be rect at root.
    const finalGraph = createStandaloneSceneGraph();
    const f1 = mkFrame();
    finalGraph.addNode(f1, null);
    finalGraph.addNode(mkRect(99), f1.id);
    const z1 = createNode('rect', {
      transform: { x: 500, y: 0, width: 20, height: 20, rotation: 0 },
    });
    finalGraph.addNode(z1, null);
    const finalDump = dumpOf(
      new DeltaSerializerV2(
        finalGraph,
        new LocalScene(finalGraph),
      ).serializeBulk(),
    );

    // Route 2, a BASE state plus overlay mechanics reaching the same place:
    // rect committed at x=0 then overridden to 99; an extra sibling hidden;
    // the root rect added as a ghost.
    const baseGraph = createStandaloneSceneGraph();
    const f2 = mkFrame();
    baseGraph.addNode(f2, null);
    const moved = mkRect(0);
    baseGraph.addNode(moved, f2.id);
    const extra = mkRect(0);
    baseGraph.addNode(extra, f2.id);
    const overlay = new LocalScene(baseGraph);
    overlay.forOwner('test').overrideNode(moved.id, { transform: { x: 99 } });
    overlay.forOwner('test').setHidden(extra.id, true);
    // A ghost's default index ('') sorts BEFORE real fractional indices:
    // place it explicitly after the frame, matching the committed root order.
    overlay.forOwner('test').addGhost(
      createNode('rect', {
        transform: { x: 500, y: 0, width: 20, height: 20, rotation: 0 },
      }),
      null,
      'zzzz',
    );
    const mergedDump = dumpOf(
      new DeltaSerializerV2(baseGraph, overlay).serializeBulk(),
    );

    expect(mergedDump).toBe(finalDump);
  });

  it('bulk serializes a reparented real node under its ghost parent (entry.parentId, not node.parentId)', () => {
    const g = createStandaloneSceneGraph();
    const committedParent = createTestNode('frame');
    g.addNode(committedParent, null);
    const child = createTestNode('rect');
    g.addNode(child, committedParent.id);

    const overlay = new LocalScene(g);
    const ghostParent = createTestNode('frame');
    overlay.forOwner('test').addGhost(ghostParent, null);
    overlay.forOwner('test').reparent(child.id, ghostParent.id);

    const s = new DeltaSerializerV2(g, overlay);
    const view = new DataView(s.serializeBulk());
    const records = readRecords(view);
    expect(records).toHaveLength(3);
    const childRecord = records.find(
      (r) =>
        view.getUint32(r.bodyOff + CORE_OFFSETS.id, true) ===
        s.internedId(child.id),
    );
    expect(childRecord).toBeDefined();
    // `child.node.parentId` still points at the committed parent: the wire
    // parent must be the EFFECTIVE (ghost) one.
    expect(
      view.getUint32(childRecord!.bodyOff + CORE_OFFSETS.parent, true),
    ).toBe(s.internedId(ghostParent.id));
  });

  it('an active overlay produces an O(overlay) incremental delta, never a re-bulk (9b.1)', () => {
    const g = createStandaloneSceneGraph();
    // Several committed roots, none of which the overlay touches.
    for (let i = 0; i < 4; i++) g.addNode(createTestNode('rect'), null);
    const overlay = new LocalScene(g);
    const s = new DeltaSerializerV2(g, overlay);
    s.serializeBulk();

    const bulkFlag = (buf: ArrayBuffer): number =>
      new DataView(buf).getUint16(10, true) & HEADER_FLAGS.BULK;
    const count = (buf: ArrayBuffer): number =>
      new DataView(buf).getUint32(6, true);

    // Pass-through overlay → a plain (empty) incremental.
    const idle = s.serializeIncremental();
    expect(bulkFlag(idle)).toBe(0);
    expect(count(idle)).toBe(0);

    // Ghost add → the next incremental is NOT a re-bulk: it carries only the
    // ghost's contribution (UPSERT) + a root REORDER, never the 4 untouched
    // committed roots.
    overlay.forOwner('test').addGhost(createTestNode('rect'), null, 'zzz');
    const activate = s.serializeIncremental();
    expect(bulkFlag(activate)).toBe(0);
    expect(count(activate)).toBeLessThanOrEqual(2);
    expect(count(activate)).toBeGreaterThanOrEqual(1);

    // Another active frame with no overlay change → empty (nothing moved).
    const steady = s.serializeIncremental();
    expect(bulkFlag(steady)).toBe(0);
    expect(count(steady)).toBe(0);

    // Clearing the overlay → one incremental that REMOVEs the ghost only; after
    // that the incremental path is back to pass-through.
    overlay.forOwner('test').clear();
    const afterClear = s.serializeIncremental();
    expect(bulkFlag(afterClear)).toBe(0);
    expect(count(afterClear)).toBe(1); // the ghost's REMOVE
    const settled = s.serializeIncremental();
    expect(bulkFlag(settled)).toBe(0);
    expect(count(settled)).toBe(0);
  });

  it('does not re-emit an unchanged text override on every active-overlay frame', () => {
    const g = createStandaloneSceneGraph();
    const text = createNode('text', {
      transform: { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
      text: {
        autoResize: 'fixed',
        verticalAlign: 'top',
        textTruncation: 'none',
        maxLines: null,
        leadingTrim: 'none',
        hangingPunctuation: false,
        hangingList: false,
        doc: buildTextDocFragment([
          { runs: [{ text: 'Still editing', marks: [] }] },
        ]),
      },
    });
    g.addNode(text);
    const overlay = new LocalScene(g);
    overlay.forOwner('text-edit').overrideNode(text.id, {
      transform: { x: 12 },
    });
    const serializer = new DeltaSerializerV2(g, overlay);

    serializer.serializeBulk();
    const firstSteadyFrame = serializer.serializeIncremental();
    expect(readRecords(new DataView(firstSteadyFrame))).toHaveLength(0);
    expect(serializer.expectedTextLayoutRevision(text.id)).toBe(1);

    const secondSteadyFrame = serializer.serializeIncremental();
    expect(readRecords(new DataView(secondSteadyFrame))).toHaveLength(0);
    expect(serializer.expectedTextLayoutRevision(text.id)).toBe(1);

    const liveText = g.getNode(text.id)?.components.text;
    expect(liveText).toBeDefined();
    setPlainTextOnYFragment(liveText!.doc, 'Actually changed');
    const edited = serializer.serializeIncremental();
    expect(readRecords(new DataView(edited))).toHaveLength(1);
    expect(serializer.expectedTextLayoutRevision(text.id)).toBe(2);
  });
});

describe('DeltaSerializerV2 × a large persistent overlay', () => {
  it('re-reads only the overlay ids that changed since the last frame', () => {
    const g = createStandaloneSceneGraph();
    const ids: string[] = [];
    g.batchUpdate(() => {
      for (let index = 0; index < 2000; index += 1) {
        const rect = createNode('rect', {
          transform: { x: index, y: 0, width: 10, height: 10, rotation: 0 },
        });
        g.addNode(rect);
        ids.push(rect.id);
      }
    });
    const overlay = new LocalScene(g);
    // Derived geometry keeps a private box for most of a large page.
    const background = overlay.forOwner('derived', {
      role: 'derived-background',
    });
    background.batch(() => {
      for (const id of ids)
        background.overrideNode(id, { transform: { width: 11 } });
    });
    const serializer = new DeltaSerializerV2(g, overlay);
    serializer.serializeBulk();
    serializer.serializeIncremental();

    const reads = vi.spyOn(overlay, 'getEffectiveNode');
    background.overrideNode(ids[7]!, { transform: { width: 12 } });
    const frame = serializer.serializeIncremental();

    expect(readRecords(new DataView(frame))).toHaveLength(1);
    // One changed override, not a re-key of all 2000.
    expect(reads.mock.calls.length).toBeLessThan(20);
    reads.mockRestore();
  });
});

describe('DeltaSerializerV2 font-id ↔ register_font alias round-trip (9b.6)', () => {
  // The wire invariant: every span's `fontId` on the wire MUST resolve to the
  // family registered under `register_font(fontId, faceId, bytes, weight,
  // style)`, i.e. the Rust alias `{fontId}-{weight}-{style}`. `resolveFontId` (the public
  // hook the bootstrap font-push drives) MUST return the SAME id `fontIdFor`
  // writes into the spans, or every real-font run falls back.

  it('resolveFontId returns the SAME id the serializer writes into each span', () => {
    const g = createStandaloneSceneGraph();
    const doc = buildTextDocFragment([
      {
        runs: [
          { text: 'Zażółć ', marks: [] }, // Inter regular + Polish diacritics
          {
            text: 'bold',
            marks: [{ type: 'fontWeight', attrs: { value: 700 } }],
          },
        ],
      },
      {
        runs: [
          {
            text: 'italic',
            marks: [{ type: 'fontStyle', attrs: { value: 'italic' } }],
          },
        ],
      },
    ]);
    const text = createNode('text', {
      transform: { x: 0, y: 0, width: 200, height: 80, rotation: 0 },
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

    const s = new DeltaSerializerV2(g, new LocalScene(g));
    const buf = s.serializeBulk();

    // Decode the wire spans back out.
    const pool = new DecodedPoolV2();
    applyDeltaV2ToPool(pool, buf);
    const interned = s.internedId(text.id);
    expect(interned).toBeDefined();
    const decoded = pool.get(interned as number);
    expect(decoded?.text).not.toBeNull();
    const spans = decoded!.text!.paragraphs.flatMap((p) => p.spans);
    // regular, bold, italic: three distinct font tuples.
    expect(spans.length).toBe(3);

    // The serializer is the SOURCE OF TRUTH for the wire id. For each span,
    // resolving the tuple via the PUBLIC hook MUST return the id the span
    // carries, so the font-push registers under the id the run will resolve.
    for (const span of spans) {
      const expected = s.resolveFontId(
        'Inter',
        span.fontWeight,
        span.fontStyle === 1,
      );
      expect(span.fontId).toBe(expected);
    }

    // The three tuples (regular / bold / italic) must get DISTINCT ids: a
    // collision would alias bold onto regular's registered face.
    const ids = new Set(spans.map((sp) => sp.fontId));
    expect(ids.size).toBe(3);
  });

  it('the wire fontId + (weight, style) builds the alias register_font keys on', () => {
    // fontIdFor(write) → register_font(thatId, faceId, bytes, weight, style)(register)
    //   → font_alias(resolve) all agree on ONE id↔face string.
    const g = createStandaloneSceneGraph();
    const s = new DeltaSerializerV2(g, new LocalScene(g));

    // Bundled Inter's four slots: the ids the bootstrap push registers under.
    const slots: ReadonlyArray<[number, boolean]> = [
      [400, false],
      [700, false],
      [400, true],
      [700, true],
    ];
    for (const [weight, italic] of slots) {
      const id = s.resolveFontId('Inter', weight, italic);
      // The TS-side alias the loader's registerFont uses, and the Rust-side
      // alias the wire span resolves to, are the SAME string.
      expect(fontAlias(id, weight, italic)).toBe(
        `${id}-${weight}-${italic ? 'italic' : 'normal'}`,
      );
    }

    // A fetched font (different family) gets its own fresh id, distinct from
    // every Inter slot: registers under its own alias on load.
    const fetchedId = s.resolveFontId('Roboto', 500, false);
    const interIds = new Set(
      slots.map(([w, i]) => s.resolveFontId('Inter', w, i)),
    );
    expect(interIds.has(fetchedId)).toBe(false);
    expect(fontAlias(fetchedId, 500, false)).toBe(`${fetchedId}-500-normal`);
  });

  it('keeps one logical family id while assigning stable ids to physical subset faces', () => {
    const g = createStandaloneSceneGraph();
    const s = new DeltaSerializerV2(g, new LocalScene(g));

    const familyId = s.resolveFontId('Lobster', 400, false);
    const canonical = s.resolveFontFaceId('Lobster', 400, false);
    const cyrillic = s.resolveFontFaceId('Lobster', 400, false, 'cyrillic');
    const latinExt = s.resolveFontFaceId('Lobster', 400, false, 'latin-ext');

    expect(canonical).toBe(familyId);
    expect(cyrillic).not.toBe(familyId);
    expect(latinExt).not.toBe(familyId);
    expect(cyrillic).not.toBe(latinExt);
    expect(s.resolveFontFaceId('Lobster', 400, false, 'cyrillic')).toBe(
      cyrillic,
    );

    s.serializeBulk();
    expect(s.resolveFontFaceId('Lobster', 400, false, 'latin-ext')).toBe(
      latinExt,
    );
  });
});

it('owns resolved instance fonts and installed dependency faces only for its bound serializer lifetime', () => {
  const graph = createStandaloneSceneGraph();
  const source = createStandaloneSceneGraph();
  const set = createTestNode('frame', {
    componentSet: { defaultVariantId: 'font-variant', variantAxes: [] },
  });
  set.id = 'font-set';
  const variant = createTestNode('frame', {
    componentVariant: { coordinates: {} },
  });
  variant.id = 'font-variant';
  const layerId = componentLayerId('font-label');
  const label = createNode(
    'text',
    { componentLayer: { id: layerId } },
    {
      content: { textContent: 'Hello' },
      creationProperties: {
        ...DEFAULT_TEXT_CREATION_PROPERTIES,
        fontFamily: 'Bound runtime face',
        fontWeight: 400,
      },
    },
  );
  source.addNode(set);
  source.addNode(variant, set.id);
  source.addNode(label, variant.id);
  const unrelated = createNode(
    'text',
    {},
    {
      content: { textContent: 'Unrelated' },
      creationProperties: {
        ...DEFAULT_TEXT_CREATION_PROPERTIES,
        fontFamily: 'Uninstalled face',
      },
    },
  );
  source.addNode(unrelated);
  const sourceIndex = createTestComponentIndex(source, 'source');
  const components: ComponentIndexReader = {
    ...sourceIndex,
    resolveComponentSet: ({ pageId, nodeId }) =>
      sourceIndex.resolveComponentSet({
        pageId: pageId === 'consumer' ? 'source' : pageId,
        nodeId,
      }),
  };
  const instance = createInstanceNode({
    transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    componentSetId: set.id,
    variantId: variant.id,
  });
  graph.addNode(instance);
  const serializer = new DeltaSerializerV2(graph, new LocalScene(graph), {
    pageId: 'consumer',
    components,
  });
  const latin = {
    family: 'Bound runtime face',
    weight: 400,
    italic: false,
    unicodeRanges: [[0, 255]] as const,
  };
  const cyrillic = { ...latin, unicodeRanges: [[0x400, 0x4ff]] as const };
  expect(serializer.fontConsumerNodeIds(latin)).toEqual([instance.id]);
  expect(serializer.usesFont(latin)).toBe(true);
  serializer.serializeBulk();
  expect(
    serializer.usesFont({
      family: 'Uninstalled face',
      weight: 400,
      italic: false,
    }),
  ).toBe(false);
  graph.updateComponent(instance.id, 'instanceOverrides', {
    properties: [
      {
        layerPath: [layerId],
        property: { kind: 'text-field', field: 'content' },
        value: { kind: 'value', value: 'Я' },
      },
    ],
  });
  serializer.serializeIncremental();
  expect(serializer.fontConsumerNodeIds(latin)).toEqual([]);
  expect(serializer.fontConsumerNodeIds(cyrillic)).toEqual([instance.id]);
  // The installed definition still contains its original Latin payload.
  expect(serializer.usesFont(latin)).toBe(true);
  serializer.serializeBulk();
  expect(serializer.usesFont(latin)).toBe(true);
  const currentInstance = graph.getNode(instance.id)!;
  graph.removeNode(instance.id);
  serializer.serializeIncremental();
  expect(serializer.usesFont(latin)).toBe(false);
  graph.addNode(currentInstance);
  expect(serializer.usesFont(cyrillic)).toBe(true);
  serializer.dispose();
  expect(serializer.usesFont(cyrillic)).toBe(false);
  expect(serializer.fontConsumerNodeIds(cyrillic)).toEqual([]);
});

describe('DeltaSerializerV2: one batch, mirror equals a fresh bulk', () => {
  type Graph = ReturnType<typeof createStandaloneSceneGraph>;
  const frame = () =>
    createNode('frame', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });

  /** A pool dump with interned numbers rewritten to node ids. */
  function dumpByNodeId(
    pool: DecodedPoolV2,
    serializer: DeltaSerializerV2,
    graph: Graph,
  ): unknown {
    const nodeIdOf = new Map<number, string>();
    for (const id of graph.getAllNodes().keys()) {
      const interned = serializer.internedId(id);
      if (interned !== undefined) nodeIdOf.set(interned, id);
    }
    const name = (n: number) =>
      n === 0 ? 'root' : (nodeIdOf.get(n) ?? `?${n}`);
    const dump = JSON.parse(dumpPoolJsonV2(pool)) as {
      roots: number[];
      shapes: { id: number; parent: number; children: number[] }[];
    };
    return {
      roots: dump.roots.map(name),
      shapes: dump.shapes
        .map((shape) => ({
          ...shape,
          id: name(shape.id),
          parent: name(shape.parent),
          children: shape.children.map(name),
        }))
        .sort((a, b) => a.id.localeCompare(b.id)),
    };
  }

  /** Bulk, run `edit`, apply incrementals; return the incremental mirror and
   *  the mirror a fresh bulk of the edited graph gives, by node id. */
  function mirrorsAfter(
    build: (graph: Graph) => void,
    edit: (graph: Graph) => void,
    watched?: string,
  ): { incremental: unknown; bulk: unknown; before?: number; after?: number } {
    const graph = createStandaloneSceneGraph();
    build(graph);
    const serializer = new DeltaSerializerV2(graph, new LocalScene(graph));
    const pool = new DecodedPoolV2();
    applyDeltaV2ToPool(pool, serializer.serializeBulk());
    const before = watched && serializer.internedId(watched);
    edit(graph);
    applyDeltaV2ToPool(pool, serializer.serializeIncremental());
    // A second, empty frame must apply too: nothing the mirror holds was
    // retired on this side.
    applyDeltaV2ToPool(pool, serializer.serializeIncremental());
    const after = watched && serializer.internedId(watched);
    const incremental = dumpByNodeId(pool, serializer, graph);
    const fresh = new DecodedPoolV2();
    applyDeltaV2ToPool(fresh, serializer.serializeBulk());
    const bulk = dumpByNodeId(fresh, serializer, graph);
    serializer.dispose();
    return {
      incremental,
      bulk,
      before: before || undefined,
      after: after || undefined,
    };
  }

  it.each([
    ['to the root', 'root'],
    ['into another frame', 'other'],
  ] as const)(
    'a node moved out of a subtree %s keeps its id when that subtree is removed',
    (_label, target) => {
      const old = frame();
      const other = frame();
      const inner = frame();
      const moved = createNode('rect', {
        transform: { x: 1, y: 2, width: 3, height: 4, rotation: 0 },
      });
      const { incremental, bulk, before, after } = mirrorsAfter(
        (graph) => {
          graph.addNode(old);
          graph.addNode(other);
          graph.addNode(inner, old.id);
          graph.addNode(moved, inner.id);
        },
        (graph) => {
          graph.moveNode(moved.id, target === 'root' ? null : other.id);
          graph.removeNode(old.id);
        },
        moved.id,
      );
      expect(after).toBe(before);
      expect(incremental).toEqual(bulk);
    },
  );

  it('writing 0 over an x of -0 reaches the mirror as a bulk encodes it', () => {
    const rect = createNode('rect', {
      transform: { x: -0, y: 5, width: 10, height: 10, rotation: 0 },
    });
    const { incremental, bulk } = mirrorsAfter(
      (graph) => graph.addNode(rect),
      (graph) => graph.updateComponent(rect.id, 'transform', { x: 0 }),
    );
    expect(incremental).toEqual(bulk);
    expect(incremental).toMatchObject({ shapes: [{ x_bits: 0 }] });
  });
});
