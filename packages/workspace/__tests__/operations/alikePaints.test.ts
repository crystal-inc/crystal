/** A Token that paints many layers alike is planned once, not once per layer. */
import { afterEach, expect, it, vi } from 'vitest';
import type * as Y from 'yjs';
import { createTestNode } from '@repo/engine/testing';
import * as operations from '@repo/engine/operations';
import { parseTokenId } from '@repo/engine/tokens';
import type { Paint } from '@repo/paint';
import { WorkspaceTesting } from '../../src/testing';
import { WorkspaceActionRunner } from '../../src/mutations/WorkspaceActionRunner';
import { planValueSourcePreviews } from '../../src/operations/values/planValueSourcePreviews';
import { propagateValueSources } from '../../src/operations/values/propagateValueSources';

vi.mock('@repo/engine/operations', async (load) => {
  const original = await load<typeof operations>();
  return {
    ...original,
    planEditIntents: vi.fn(original.planEditIntents),
  };
});

const plans = vi.mocked(operations.planEditIntents);
afterEach(() => plans.mockClear());

const solid = (r: number, g: number, b: number) => ({
  type: 'solid' as const,
  color: { r, g, b, a: 1 },
});
const white = solid(1, 1, 1);
const red = solid(1, 0, 0);

/** Layers painted alike with `paints`, whose `fields` of every paint follow `{ink}`. */
async function openWith(
  layers: number,
  {
    paints = [white],
    fields = ['paint'],
    ink = { type: 'color', source: '#000000' },
  }: {
    paints?: readonly Paint[];
    fields?: readonly string[];
    ink?: { readonly type: 'color' | 'opacity'; readonly source: string };
  } = {},
) {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  doc.tokenStore.addSet({ id: 'base', name: 'Base', tokens: {} });
  const id = parseTokenId('ink');
  const paint = (source: string) =>
    doc.tokenStore.setToken('base', id, {
      id,
      setId: 'base',
      path: 'ink',
      name: 'ink',
      type: ink.type,
      value: { type: ink.type, source },
    });
  paint(ink.source);
  const graph = doc.getPages()[0]!.sceneGraph;
  for (let index = 0; index < layers; index++) {
    const node = createTestNode('rect', {
      transform: { x: index * 10, y: 0, width: 8, height: 8, rotation: 0 },
      fills: {
        fills: paints.map((paint, at) => ({
          referenceId: `fill-${index}-${at}`,
          paint,
          opacity: 1,
          visible: true,
        })),
      },
      valueSources: {
        sources: Object.fromEntries(
          paints.flatMap((_, at) =>
            fields.map((field) => [
              `fill:fill-${index}-${at}:${field}`,
              { source: '{ink}' },
            ]),
          ),
        ),
      },
    });
    node.id = `layer-${index}`;
    graph.addNode(node);
  }
  const recolor = async (source: string) => {
    const result = await new WorkspaceActionRunner(doc).run(
      'Edit token',
      (mutation) => {
        paint(source);
        return propagateValueSources(doc, mutation, new Set(['ink']));
      },
    );
    if (!result.ok) throw result.error.cause;
    return result.value;
  };
  const colors = () =>
    [...graph.getAllNodes().values()].flatMap(({ components }) =>
      components.fills!.fills.map(({ paint }) => paint),
    );
  /** The bindings with a diagnostic, by layer and field. */
  const diagnosed = () =>
    [...doc.valueSourceIndex.getAllConsumers()]
      .filter((address) => doc.propertySourceDiagnostics.get(address))
      .map(({ sceneTarget, bindingTarget }) => [
        sceneTarget.kind === 'node' && sceneTarget.nodeId,
        bindingTarget.kind === 'fill' && bindingTarget.field,
      ]);
  return { doc, graph, recolor, colors, diagnosed };
}

it('plans a colour once for all layers it paints alike', async () => {
  const { doc, recolor, colors } = await openWith(40);
  const results = await recolor('#ff0000');
  expect(colors()).toEqual(Array.from({ length: 40 }, () => red));
  expect(results).toHaveLength(40);
  expect(results.every(({ ok }) => ok)).toBe(true);
  expect(plans).toHaveBeenCalledTimes(1);
  await doc.destroy();
});

it('previews a paint stored without an id under the id its binding names', async () => {
  const { doc, graph } = await openWith(0, {
    ink: { type: 'opacity', source: '0.5' },
  });
  for (const id of ['first', 'second']) {
    const node = createTestNode('rect', {
      fills: {
        fills: [
          { referenceId: 'legacy', paint: white, opacity: 1, visible: true },
        ],
      },
      valueSources: { sources: { 'fill:legacy:opacity': { source: '{ink}' } } },
    });
    node.id = id;
    graph.addNode(node);
  }
  // Stored before ids were mandatory: no write of the engine leaves one out.
  await doc.atomic('Drop the ids', () => {
    const { yNodes } = graph as unknown as { yNodes: Y.Map<Y.Map<unknown>> };
    for (const id of ['first', 'second'])
      for (const fill of yNodes.get(id)!.get('fills') as Y.Array<
        Y.Map<unknown>
      >)
        fill.delete('referenceId');
  });
  expect(
    graph.getNode('first')!.components.fills!.fills[0]!.referenceId,
  ).toBeUndefined();
  const pages = planValueSourcePreviews(doc, ['ink'], {
    previewSelection: { kind: 'canonical' },
  });
  const layers = pages!.get(doc.getPages()[0]!.id)!;
  expect(
    ['first', 'second'].map((id) =>
      layers
        .get(id)
        ?.fills?.fills?.map(({ referenceId, opacity }) => [
          referenceId,
          opacity,
        ]),
    ),
  ).toEqual([[['legacy', 0.5]], [['legacy', 0.5]]]);
  await doc.destroy();
});

it('plans a layer whose paints differ for itself', async () => {
  const { doc, graph, recolor, colors } = await openWith(6);
  graph.updateCollectionItem('layer-3', 'fills', 'fill-3-0', { opacity: 0.5 });
  await recolor('#ff0000');
  expect(colors()).toEqual(Array.from({ length: 6 }, () => red));
  expect(graph.getNode('layer-3')!.components.fills!.fills[0]!.opacity).toBe(
    0.5,
  );
  expect(plans).toHaveBeenCalledTimes(2);
  await doc.destroy();
});

it('paints the other fills of a layer when one had the colour already', async () => {
  const { doc, recolor, colors } = await openWith(3, {
    paints: [red, white, red],
  });
  await recolor('#ff0000');
  expect(colors()).toEqual(Array.from({ length: 9 }, () => red));
  await doc.destroy();
});

it('diagnoses every layer whose binding the token cannot serve', async () => {
  const { doc, recolor, colors, diagnosed } = await openWith(3, {
    paints: [red],
    fields: ['paint', 'opacity'],
  });
  await recolor('#ff0000');
  expect(colors()).toEqual([red, red, red]);
  expect(diagnosed()).toEqual([
    ['layer-0', 'opacity'],
    ['layer-1', 'opacity'],
    ['layer-2', 'opacity'],
  ]);
  await doc.destroy();
});

it('keeps two bindings of one paint to the same token apart', async () => {
  const { doc, recolor, diagnosed } = await openWith(3, {
    fields: ['paint', 'opacity'],
    ink: { type: 'opacity', source: '0.5' },
  });
  // The opacity has the value already; the paint cannot take it.
  await recolor('1');
  expect(diagnosed()).toEqual([
    ['layer-0', 'paint'],
    ['layer-1', 'paint'],
    ['layer-2', 'paint'],
  ]);
  await doc.destroy();
});

it('gives every layer the colour of its bound gradient stop', async () => {
  const gradient = (end: typeof white): Paint => ({
    type: 'linear-gradient',
    angle: 90,
    stops: [
      { id: 'start', position: 0, color: white.color },
      { id: 'end', position: 1, color: end.color },
    ],
  });
  const { doc, recolor, colors } = await openWith(5, {
    paints: [gradient(solid(0, 0, 0))],
    fields: ['paint-stop:"end"'],
  });
  await recolor('#ff0000');
  expect(colors()).toEqual(Array.from({ length: 5 }, () => gradient(red)));
  await doc.destroy();
});
