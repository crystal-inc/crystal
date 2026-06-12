import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { solidFill } from '@repo/paint';
import { DeltaSerializer } from '../../src/render-core/DeltaSerializer';
import {
  DELTA_VERSION,
  HEADER_SIZE,
  RECORD_TAG_SIZE,
  OFFSETS,
  OPS,
  HEADER_FLAGS,
  UPSERT_FLAGS,
} from '../../src/render-core/generated/deltaLayout';

/** Byte offset of the first UPSERT record's body inside a bulk buffer. */
const FIRST_BODY_OFF = HEADER_SIZE + RECORD_TAG_SIZE;

describe('DeltaSerializer', () => {
  it('bulk(): header magic+version and one record per node, parents before children', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 10, y: 20, width: 200, height: 100 } });
    g.addNode(frame, null);
    g.addNode(createNode('rect', { transform: { x: 5, y: 5, width: 50, height: 50 } }), frame.id);
    const buf = new DeltaSerializer(g).serializeBulk();
    const view = new DataView(buf);
    expect(
      String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3)),
    ).toBe('GLZD');
    expect(view.getUint16(4, true)).toBe(DELTA_VERSION);
    expect(view.getUint32(6, true)).toBe(2); // count

    // First record is the frame (parent before child). Tag op === UPSERT.
    const firstTagOff = HEADER_SIZE;
    expect(view.getUint8(firstTagOff)).toBe(OPS.UPSERT);
    const firstBodyOff = firstTagOff + RECORD_TAG_SIZE;
    // Frame's transform x/y confirms parent-before-child ordering.
    expect(view.getFloat32(firstBodyOff + OFFSETS.x, true)).toBe(10);
    expect(view.getFloat32(firstBodyOff + OFFSETS.y, true)).toBe(20);
    // Frame's interned id is 1 (counter starts at 1; 0 reserved for root).
    expect(view.getUint32(firstBodyOff + OFFSETS.id, true)).toBe(1);
    expect(view.getUint32(firstBodyOff + OFFSETS.parent, true)).toBe(0); // root parent
  });

  it('incremental(): emits only changed nodes from dirty-pull (drain-order!)', () => {
    const g = createStandaloneSceneGraph();
    const r = createNode('rect');
    g.addNode(r, null);
    const s = new DeltaSerializer(g);
    s.serializeBulk(); // resets accumulators
    g.updateComponent(r.id, 'transform', { x: 99 });
    const buf = s.serializeIncremental();
    expect(new DataView(buf).getUint32(6, true)).toBe(1);
  });

  it('incremental(): removing a node emits a REMOVE record', () => {
    const g = createStandaloneSceneGraph();
    const r = createNode('rect');
    g.addNode(r, null);
    const s = new DeltaSerializer(g);
    s.serializeBulk();
    const internedId = s.internedId(r.id);
    expect(internedId).toBe(1);
    g.removeNode(r.id);
    const buf = s.serializeIncremental();
    const view = new DataView(buf);
    expect(view.getUint32(6, true)).toBe(1);
    // Record tag op === OPS.REMOVE; body = the interned u32 id.
    const tagOff = HEADER_SIZE;
    expect(view.getUint8(tagOff)).toBe(OPS.REMOVE);
    expect(view.getUint32(tagOff + RECORD_TAG_SIZE, true)).toBe(internedId);
    // The interned id is retired, not reused.
    expect(s.internedId(r.id)).toBeUndefined();
  });

  it('skips node types outside the v1 KINDS scope, adjusting count', () => {
    const g = createStandaloneSceneGraph();
    g.addNode(createNode('rect'), null);
    g.addNode(createNode('ellipse'), null); // not in KINDS — skipped in v1
    g.addNode(createNode('frame'), null);
    const buf = new DeltaSerializer(g).serializeBulk();
    expect(new DataView(buf).getUint32(6, true)).toBe(2); // ellipse skipped
  });

  it('bulk(): skips the WHOLE subtree of an unsupported-kind container', () => {
    // A rect under a section must NOT be emitted: its wire parent would be an
    // interned id the reader never stores (phantom bucket + remove-leak).
    const g = createStandaloneSceneGraph();
    const section = createNode('section');
    g.addNode(section, null);
    const inside = createNode('rect');
    g.addNode(inside, section.id);
    g.addNode(createNode('rect'), null); // serializable sibling at root

    const s = new DeltaSerializer(g);
    const buf = s.serializeBulk();
    expect(new DataView(buf).getUint32(6, true)).toBe(1); // only the root rect
    expect(s.internedId(section.id)).toBeUndefined();
    expect(s.internedId(inside.id)).toBeUndefined();
  });

  it('incremental(): a touched node under an unsupported-kind ancestor is not upserted', () => {
    const g = createStandaloneSceneGraph();
    const section = createNode('section');
    g.addNode(section, null);
    const inside = createNode('rect');
    g.addNode(inside, section.id);

    const s = new DeltaSerializer(g);
    s.serializeBulk(); // emits nothing; drains accumulators
    g.updateComponent(inside.id, 'transform', { x: 5 });
    const buf = s.serializeIncremental();
    expect(new DataView(buf).getUint32(6, true)).toBe(0);
  });

  it('incremental(): moving an emitted node under an unsupported container emits REMOVE', () => {
    const g = createStandaloneSceneGraph();
    const section = createNode('section');
    g.addNode(section, null);
    const rect = createNode('rect');
    g.addNode(rect, null);

    const s = new DeltaSerializer(g);
    s.serializeBulk(); // rect emitted (interned)
    const internedId = s.internedId(rect.id);
    expect(internedId).toBeDefined();

    g.moveNode(rect.id, section.id);
    const view = new DataView(s.serializeIncremental());
    expect(view.getUint32(6, true)).toBe(1);
    // Leaving the serializable v1 scene IS a removal for the reader.
    expect(view.getUint8(HEADER_SIZE)).toBe(OPS.REMOVE);
    expect(view.getUint32(HEADER_SIZE + RECORD_TAG_SIZE, true)).toBe(internedId);
    expect(s.internedId(rect.id)).toBeUndefined();
  });

  it('body: fillRgba packs an opaque-red solid fill as 0xFF0000FF (0xRRGGBBAA)', () => {
    const g = createStandaloneSceneGraph();
    g.addNode(
      createNode('rect', {
        fills: { fills: [solidFill({ r: 1, g: 0, b: 0, a: 1 }, { opacity: 1 })] },
      }),
      null,
    );
    const view = new DataView(new DeltaSerializer(g).serializeBulk());
    // The Rust reader treats this u32 as opaque — this serializer pins its meaning.
    expect(view.getUint32(FIRST_BODY_OFF + OFFSETS.fillRgba, true)).toBe(0xff0000ff);
  });

  it('body: fillRgba premultiplies fill opacity into the alpha byte', () => {
    const g = createStandaloneSceneGraph();
    g.addNode(
      createNode('rect', {
        fills: { fills: [solidFill({ r: 1, g: 0, b: 0, a: 1 }, { opacity: 0.5 })] },
      }),
      null,
    );
    const view = new DataView(new DeltaSerializer(g).serializeBulk());
    // a = round(1 * 0.5 * 255) = 128 → 0xFF000080.
    const packed = view.getUint32(FIRST_BODY_OFF + OFFSETS.fillRgba, true);
    expect(packed & 0xff).toBe(0x80);
    expect(packed).toBe(0xff000080);
  });

  it('body: cornerRadius scalar fills all four f32 slots equally', () => {
    const g = createStandaloneSceneGraph();
    g.addNode(createNode('rect', { cornerRadius: { cornerRadius: 7 } }), null);
    const view = new DataView(new DeltaSerializer(g).serializeBulk());
    const base = FIRST_BODY_OFF + OFFSETS.cornerRadius;
    expect(view.getFloat32(base + 0, true)).toBe(7);
    expect(view.getFloat32(base + 4, true)).toBe(7);
    expect(view.getFloat32(base + 8, true)).toBe(7);
    expect(view.getFloat32(base + 12, true)).toBe(7);
  });

  it('body: cornerRadius 4-tuple writes [tl, tr, br, bl] in order', () => {
    const g = createStandaloneSceneGraph();
    g.addNode(createNode('rect', { cornerRadius: { cornerRadius: [1, 2, 3, 4] } }), null);
    const view = new DataView(new DeltaSerializer(g).serializeBulk());
    const base = FIRST_BODY_OFF + OFFSETS.cornerRadius;
    expect(view.getFloat32(base + 0, true)).toBe(1);
    expect(view.getFloat32(base + 4, true)).toBe(2);
    expect(view.getFloat32(base + 8, true)).toBe(3);
    expect(view.getFloat32(base + 12, true)).toBe(4);
  });

  it('body: flags byte sets VISIBLE and CLIP_CONTENT for a visible clipping frame', () => {
    const g = createStandaloneSceneGraph();
    g.addNode(
      createNode('frame', {
        appearance: { visible: true },
        children: { clipContent: true },
      }),
      null,
    );
    const view = new DataView(new DeltaSerializer(g).serializeBulk());
    const flags = view.getUint8(FIRST_BODY_OFF + OFFSETS.flags);
    expect(flags & UPSERT_FLAGS.VISIBLE).toBe(UPSERT_FLAGS.VISIBLE);
    expect(flags & UPSERT_FLAGS.CLIP_CONTENT).toBe(UPSERT_FLAGS.CLIP_CONTENT);
  });

  it('header flags: bulk sets the BULK bit, incremental does not', () => {
    const g = createStandaloneSceneGraph();
    const r = createNode('rect');
    g.addNode(r, null);
    const s = new DeltaSerializer(g);

    const bulk = new DataView(s.serializeBulk());
    expect(bulk.getUint16(10, true) & HEADER_FLAGS.BULK).toBe(HEADER_FLAGS.BULK);

    g.updateComponent(r.id, 'transform', { x: 1 });
    const incremental = new DataView(s.serializeIncremental());
    expect(incremental.getUint16(10, true) & HEADER_FLAGS.BULK).toBe(0);
  });
});
