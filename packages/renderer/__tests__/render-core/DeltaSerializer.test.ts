import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { DeltaSerializer } from '../../src/render-core/DeltaSerializer';
import {
  DELTA_VERSION,
  HEADER_SIZE,
  RECORD_TAG_SIZE,
  OFFSETS,
  OPS,
} from '../../src/render-core/generated/deltaLayout';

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
});
