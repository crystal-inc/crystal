import { textFills } from '@test/_textFills';
import { describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { createStandaloneTextFragment } from '@repo/engine/nodes';
import { nodeSceneTarget } from '@repo/engine/scene';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { Fill, Paint, Stroke } from '@repo/paint';
import { uniformValue } from '@repo/shared';
import { bindingTargetKey } from '@repo/engine/tokens';
import { collectSelectionColors } from '@/features/editor/core/operations/selection-colors/collectSelectionColors';

const red: Paint = { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } };
const blue: Paint = { type: 'solid', color: { r: 0, g: 0, b: 1, a: 1 } };
const fill = (paint: Paint, opacity = 1): Fill => ({
  paint,
  opacity,
  visible: true,
});
const stroke = (paint: Paint): Stroke => ({
  ...fill(paint),
  weight: uniformValue(2),
  position: 'center',
});

async function fixture() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `colors-${crypto.randomUUID()}`,
  });
  const page = doc.getPages()[0]!;
  return {
    doc,
    graph: page.sceneGraph,
    input: {
      pageId: page.id,
      graph: page.sceneGraph,
      components: doc.componentIndex,
    },
  };
}

describe('collectSelectionColors', () => {
  it('distinguishes gradient stop sources while grouping equal sources with different handles', async () => {
    const { graph, input } = await fixture();
    for (const [id, path] of [
      ['first', 'brand.red'],
      ['second', 'brand.other'],
      ['third', 'brand.red'],
      ['plain', null],
    ] as const) {
      const paint: Paint = {
        type: 'linear-gradient',
        angle: 90,
        stops: [
          { id: `${id}-start`, position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
          { id: `${id}-end`, position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
        ],
      };
      graph.addNode({
        ...createTestNode('rect', {
          fills: { fills: [{ ...fill(paint), referenceId: id }] },
          valueSources: {
            sources: path
              ? {
                  [bindingTargetKey({
                    kind: 'fill',
                    fillKey: id,
                    field: 'paint',
                    stopId: `${id}-start`,
                  })]: { source: `{${path}}` },
                }
              : {},
          },
        }),
        id,
      });
    }
    const colors = collectSelectionColors({
      ...input,
      targets: ['first', 'second', 'third', 'plain'].map(nodeSceneTarget),
    });
    expect(colors).toHaveLength(3);
    expect(colors.map((color) => color.occurrences.length).sort()).toEqual([
      1, 1, 2,
    ]);
  });
  it('walks selected containers once and groups matching fill/stroke slots without touching other paints', async () => {
    const { graph, input } = await fixture();
    graph.addNode({
      ...createTestNode('frame', { fills: { fills: [fill(blue)] } }),
      id: 'frame',
    });
    graph.addNode(
      {
        ...createTestNode('rect', {
          fills: { fills: [fill(red), fill(blue)] },
          strokes: { strokes: [stroke(red)] },
        }),
        id: 'child',
      },
      'frame',
    );
    graph.addNode({
      ...createTestNode('rect', { fills: { fills: [fill(red)] } }),
      id: 'outside',
    });
    const colors = collectSelectionColors({
      ...input,
      targets: [nodeSceneTarget('frame'), nodeSceneTarget('child')],
    });
    expect(colors).toHaveLength(2);
    expect(
      colors
        .find(
          (entry) => entry.paint.type === 'solid' && entry.paint.color.r === 1,
        )
        ?.occurrences.map((occurrence) => occurrence.kind),
    ).toEqual(['collection', 'collection']);
    expect(
      colors
        .flatMap((entry) => entry.occurrences)
        .every(
          (occurrence) =>
            occurrence.target.kind === 'node' &&
            occurrence.target.nodeId !== 'outside',
        ),
    ).toBe(true);
  });

  it('excludes hidden paints and image paints, preserves gradient identity, and distinguishes opacity and sources', async () => {
    const { graph, input } = await fixture();
    const gradient: Paint = {
      type: 'linear-gradient',
      angle: 90,
      stops: [
        { id: 'a', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
        { id: 'b', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
      ],
    };
    graph.addNode({
      ...createTestNode('rect', {
        fills: {
          fills: [
            fill(red),
            fill(red, 0.5),
            { ...fill(blue), visible: false },
            fill({ type: 'image', imageHash: 'image', scaleMode: 'fill' }),
            fill(gradient),
            { ...fill(red), referenceId: 'bound' },
          ],
        },
        valueSources: {
          sources: { 'fill:bound:paint': { source: '{brand.red}' } },
        },
      }),
      id: 'shape',
    });
    const colors = collectSelectionColors({
      ...input,
      targets: [nodeSceneTarget('shape')],
    });
    expect(colors).toHaveLength(4);
    expect(
      colors.filter((entry) => entry.paint.type === 'linear-gradient'),
    ).toHaveLength(1);
    expect(colors.find((entry) => entry.boundPath === 'brand.red')?.kind).toBe(
      'token',
    );
  });

  it('includes only the rendered text colors and keeps rich-text ranges exact', async () => {
    const { graph, input } = await fixture();
    const textDoc = createStandaloneTextFragment({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'red',
              marks: [
                {
                  type: 'fills',
                  attrs: { value: textFills('#FF0000'), tokenRef: null },
                },
              ],
            },
            {
              type: 'text',
              text: 'blue',
              marks: [
                {
                  type: 'fills',
                  attrs: { value: textFills('#0000FF'), tokenRef: null },
                },
              ],
            },
          ],
        },
      ],
    });
    graph.addNode({
      ...createTestNode('text', {
        text: { ...createTestNode('text').components.text!, doc: textDoc },
        fills: { fills: [] },
      }),
      id: 'text',
    });
    const colors = collectSelectionColors({
      ...input,
      targets: [nodeSceneTarget('text')],
    });
    expect(colors).toHaveLength(2);
    expect(
      colors
        .flatMap((entry) => entry.occurrences)
        .map((occurrence) =>
          occurrence.kind === 'text'
            ? { from: occurrence.range.from, to: occurrence.range.to }
            : null,
        ),
    ).toEqual([
      { from: 1, to: 4 },
      { from: 4, to: 8 },
    ]);
    graph.insertCollectionItem('text', 'fills', fill(blue));
    const overridden = collectSelectionColors({
      ...input,
      targets: [nodeSceneTarget('text')],
    });
    expect(overridden).toHaveLength(2);
    expect(
      overridden
        .flatMap((entry) => entry.occurrences)
        .every((occurrence) => occurrence.kind === 'text'),
    ).toBe(true);
  });
});
