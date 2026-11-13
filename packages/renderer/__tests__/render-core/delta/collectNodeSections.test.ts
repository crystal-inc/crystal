import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { uniformValue } from '@repo/shared';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import * as Y from 'yjs';
import { PAINT_TYPES } from '../../../src/render-core/generated/deltaLayoutV2';
import { makeFragmentFromPlainText } from '../../shapes/text/_fixtures';
import { applyDeltaV2ToPool, DecodedPoolV2 } from './_deltaDecodeV2';

const TEXT_CONTAINER = {
  autoResize: 'auto-both' as const,
  verticalAlign: 'top' as const,
  textTruncation: 'none' as const,
  maxLines: null,
  leadingTrim: 'none' as const,
  hangingPunctuation: false,
  hangingList: false,
};
const RED = { r: 1, g: 0, b: 0, a: 1 };

describe('delta sections — program items', () => {
  it('program items keep their engine index on the node wire, even without a definition', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 60, rotation: 0 },
        fills: {
          fills: [
            { paint: { type: 'solid', color: RED }, opacity: 1, visible: true },
            {
              paint: { type: 'program', programId: 'p', inputs: {} },
              opacity: 1,
              visible: true,
            },
          ],
        },
        strokes: {
          strokes: [
            {
              paint: { type: 'program', programId: 'p', inputs: {} },
              weight: uniformValue(2),
              opacity: 1,
              position: 'center',
              visible: true,
            },
          ],
        },
        effects: {
          effects: [
            { type: 'blur', visible: true, radius: 4 },
            { type: 'program', programId: 'p', inputs: {}, visible: true },
          ],
        },
      }),
    );

    const serializer = new DeltaSerializerV2(graph, new LocalScene(graph));
    const pool = new DecodedPoolV2();
    // The test decoder twin throws on a malformed delta, so decoding at all
    // proves the wire stayed valid.
    applyDeltaV2ToPool(pool, serializer.serializeBulk());

    // This serializer has no program definitions: each usage holds its slot
    // as an invisible stand-in (programWire.test.ts covers defined programs).
    const shapes = pool.sortedIds().map((id) => pool.get(id)!);
    expect(shapes).toHaveLength(1);
    expect(shapes[0]!.fills.map((f) => f.visible)).toEqual([true, false]);
    expect(shapes[0]!.strokes.map((s) => s.visible)).toEqual([false]);
    expect(shapes[0]!.effects.map((e) => e.visible)).toEqual([true, false]);
  });

  it('program fills on a text node default and on a fills mark stay off the span wire', () => {
    const graph = createStandaloneSceneGraph();
    const program = { type: 'program' as const, programId: 'p', inputs: {} };
    const doc = makeFragmentFromPlainText('AB');
    const run = (doc.get(0) as Y.XmlElement).get(0) as Y.XmlText;
    run.format(1, 1, {
      fills: {
        value: [
          { visible: true, opacity: 1, paint: program },
          { visible: true, opacity: 1, paint: { type: 'solid', color: RED } },
        ],
      },
    });
    graph.addNode(
      createNode('text', {
        transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
        fills: {
          fills: [
            { paint: program, opacity: 1, visible: true },
            { paint: { type: 'solid', color: RED }, opacity: 1, visible: true },
          ],
        },
        text: { ...TEXT_CONTAINER, doc },
      }),
    );
    const serializer = new DeltaSerializerV2(graph, new LocalScene(graph));
    const pool = new DecodedPoolV2();
    applyDeltaV2ToPool(pool, serializer.serializeBulk());
    const shape = pool.sortedIds().map((id) => pool.get(id)!)[0]!;
    const spans = shape.text!.paragraphs.flatMap((p) => p.spans);
    expect(spans.length).toBeGreaterThan(0);
    for (const span of spans) {
      expect(span.fills).toHaveLength(1);
      expect(span.fills[0]!.paint).toMatchObject({ type: PAINT_TYPES.solid });
    }
    // Node fills keep the program's slot; only the spans drop it.
    expect(shape.fills).toHaveLength(2);
  });
});
