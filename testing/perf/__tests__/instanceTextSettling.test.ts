/**
 * A page where one label shows many texts settles.
 *
 * A list component repeats one row, each with a text of its own, and the page
 * shows that list. The texts are measured over a few frames, as the measuring
 * budget asks for, and then the loop sleeps. If a text counts against the budget
 * again although it was measured before, the list never fits: every frame sends
 * the page anew and the editor stays busy for as long as it is open.
 * Counts, not time.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createNode, setPlainTextOnYFragment } from '@repo/engine/nodes';
import { componentLayerId, type SceneGraph } from '@repo/engine/scene';
import {
  TEXT_LAYOUT_METRICS_BYTES,
  TEXT_LAYOUT_METRICS_VERSION,
  type TextLayoutMetricsTransport,
} from '@repo/renderer/render-core/readback/TextLayoutMetricsChannel';
import { bootEditor, type BootedEditor } from '../src/boot/bootEditor';

const ROWS = 200;
const LISTS = 3;
/** It takes three; the margin is for another split of the same work. */
const FRAMES = 10;
const LABEL = componentLayerId('label');

let booted: BootedEditor | null = null;
afterEach(async () => {
  await booted?.destroy();
  booted = null;
});

/** Two lines of 20 px in any box: the count is what is under test, not the type. */
function countingMeasurer(): {
  readonly measured: () => number;
  readonly measure: TextLayoutMetricsTransport;
} {
  let measured = 0;
  return {
    measured: () => measured,
    measure: (_document, boxWidth, _boxHeight, revision) => {
      measured += 1;
      const answer = new Uint8Array(TEXT_LAYOUT_METRICS_BYTES);
      const view = new DataView(answer.buffer);
      view.setUint32(0, TEXT_LAYOUT_METRICS_VERSION, true);
      view.setUint32(4, revision, true);
      view.setFloat32(8, boxWidth, true);
      view.setFloat32(12, 40, true);
      view.setUint32(16, 1, true);
      view.setFloat32(20, 20, true);
      view.setFloat32(24, 15, true);
      return answer;
    },
  };
}

function addComponent(graph: SceneGraph, id: string, height: number): string {
  graph.addNode({
    ...createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height },
      componentSet: { defaultVariantId: `${id}-variant`, variantAxes: [] },
    }),
    id,
  });
  const variant = {
    ...createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height },
      componentVariant: { coordinates: {} },
    }),
    id: `${id}-variant`,
  };
  graph.addNode(variant, id);
  return variant.id;
}

/** A list component made of instances of one row, and instances of that list. */
function addListOfOneLabel(graph: SceneGraph): void {
  const row = addComponent(graph, 'row', 60);
  const label = createNode('text', {
    transform: { x: 0, y: 0, width: 100, height: 20 },
    componentLayer: { id: LABEL },
  });
  label.components.text!.autoResize = 'auto-height';
  setPlainTextOnYFragment(label.components.text!.doc, 'Label');
  graph.addNode({ ...label, id: 'label' }, row);

  const list = addComponent(graph, 'list', ROWS * 60);
  for (let index = 0; index < ROWS; index += 1)
    graph.addNode(
      {
        ...createNode('frame', {
          transform: { x: 0, y: index * 60, width: 200, height: 60 },
          componentLayer: { id: componentLayerId(`row-${index}`) },
          instance: { componentSetId: 'row', variantId: row },
          instanceOverrides: {
            properties: [
              {
                layerPath: [LABEL],
                property: { kind: 'text-field', field: 'content' },
                value: { kind: 'value', value: `Item ${index}` },
              },
            ],
          },
        }),
        id: `row-${index}`,
      },
      list,
    );
  for (let index = 0; index < LISTS; index += 1)
    graph.addNode({
      ...createNode('frame', {
        transform: {
          x: 400 + index * 220,
          y: 0,
          width: 200,
          height: ROWS * 60,
        },
        instance: { componentSetId: 'list', variantId: list },
      }),
      id: `list-${index}`,
    });
}

describe('a label that shows many texts', () => {
  it('has each of them measured, then sleeps', async () => {
    const { measured, measure } = countingMeasurer();
    booted = await bootEditor({
      workspaceId: 'instance-texts',
      width: 1200,
      height: 800,
      dpr: 1,
      decorateHost: (host) => ({ ...host, textLayoutMetrics: measure }),
    });
    booted.flushFrames(3);
    const page = booted.doc.getPages()[0]!;
    await booted.doc.atomic('insert lists', () =>
      addListOfOneLabel(page.sceneGraph as unknown as SceneGraph),
    );

    for (let frame = 0; frame < FRAMES && booted.pending() > 0; frame += 1)
      booted.flushFrames(1);
    expect(booted.pending()).toBe(0);
    const settled = measured();
    expect(settled).toBeGreaterThanOrEqual(ROWS);

    booted.resetCounters();
    booted.flushFrames(120);
    expect(measured()).toBe(settled);
    expect(booted.counts.renderCalls).toBe(0);
    expect(booted.counts.deltaRecords).toBe(0);
  }, 120_000);
});
