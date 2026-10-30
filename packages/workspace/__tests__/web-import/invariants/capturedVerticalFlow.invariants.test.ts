// @vitest-environment jsdom
import { expect, it } from 'vitest';
import fc from 'fast-check';
import { WebImportLayerTreeSchema } from '@repo/api-contracts';
import { validateSourceIR } from '@repo/engine/import';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
} from '@repo/engine/testing';
import { resolveInstanceTree, resolveSceneTarget } from '@repo/engine/scene';
import type { ComponentLayerPath } from '@repo/engine/scene';
import { convertWebLayersToSourceIR } from '../../../src/web-import/convertToSourceIR';

function sceneTree(mode: 'mixed' | 'overlap' | 'absolute', fraction = 0) {
  const rect = {
    x: 0,
    y: 0,
    width: 300 + fraction,
    height: 500 + 2 * fraction,
  };
  const flow = {
    participation: 'flow',
    sizing: { horizontal: 'fixed', vertical: 'fixed' },
  };
  const layout = {
    display: 'flex',
    direction: 'vertical',
    wrap: false,
    reverse: false,
    distribution: 'packed',
    gap: 300,
    counterGap: 0,
    padding: [0, 0, 0, 0],
    alignment: { horizontal: 'start', vertical: 'start' },
  };
  return WebImportLayerTreeSchema.parse({
    root: {
      kind: 'frame',
      name: 'page',
      rect: { ...rect, height: 3000 },
      children: [
        {
          kind: 'frame',
          name: 'story',
          rect,
          interaction: {
            sourceKey: 100,
            scrollScene: {
              start: 0,
              activeEnd: 1000,
              end: 1500,
              top: 0,
              initialIndex: 0,
              states: [
                { sourceKey: 101, from: 0 },
                { sourceKey: 201, from: 1000 },
              ],
              controls: [],
            },
          },
          children: [101, 201].map((sourceKey, index) => ({
            kind: 'frame',
            name: `scene${index}`,
            rect,
            layout,
            flow,
            interaction: { sourceKey },
            children: [
              {
                kind: 'rect',
                name: `shared${index}`,
                rect: {
                  ...rect,
                  width: 100 + fraction,
                  height: 100 + fraction,
                },
                flow,
                interaction: { sourceKey: sourceKey + 1, originSourceKey: 999 },
              },
              {
                kind: 'rect',
                name: `other${index}`,
                rect: {
                  x: index ? 100 : 0,
                  y: mode === 'overlap' && index ? 50 : 400 + fraction,
                  width: 100 + fraction,
                  height: 100 + fraction,
                },
                flow: {
                  ...flow,
                  participation:
                    mode === 'absolute' && index ? 'absolute' : 'flow',
                },
                interaction: { sourceKey: sourceKey + 2, originSourceKey: 888 },
              },
            ],
          })),
        },
      ],
    },
  });
}

async function checkIdentity(
  mode: 'mixed' | 'overlap' | 'absolute',
  fraction = 0,
) {
  const ir = await convertWebLayersToSourceIR(sceneTree(mode, fraction));
  expect(validateSourceIR(ir)).toEqual({ ok: true });
  const nodes = ir.pages[0]!.nodes;
  const graph = createStandaloneSceneGraph();
  for (const node of nodes) graph.addNode(node, node.parentId);
  const components = createTestComponentIndex(graph);
  const instance = nodes.find((node) => node.name === 'story')!;
  let firstPath: ComponentLayerPath | undefined;
  for (const variant of nodes.filter(
    (node) => node.components.componentVariant,
  )) {
    graph.updateComponent(instance.id, 'instance', {
      ...instance.components.instance!,
      variantId: variant.id,
    });
    const tree = resolveInstanceTree({
      pageId: 'page',
      graph,
      components,
      instanceId: instance.id,
    });
    const logical = tree?.layers.find(
      (layer) =>
        layer.sourceNode.components.componentLayer?.id === 'source:999',
    );
    expect(logical).toBeDefined();
    firstPath ??= logical!.layerPath;
    expect(logical!.layerPath).toEqual(firstPath);
    expect(
      resolveSceneTarget({
        pageId: 'page',
        graph,
        components,
        target: {
          kind: 'instance-layer',
          instanceId: instance.id,
          layerPath: firstPath!,
        },
      }),
    ).toBeDefined();
  }
  // Transparent reservations preserve source world boxes, including CSS fractions.
  const byId = new Map(nodes.map((node) => [node.id, node]));
  for (const node of nodes.filter((node) =>
    ['source:999', 'source:888'].includes(
      node.components.componentLayer?.id ?? '',
    ),
  )) {
    let x = node.components.transform.x;
    let y = node.components.transform.y;
    let parent = byId.get(node.parentId!);
    while (parent && !parent.components.componentVariant) {
      x += parent.components.transform.x;
      y += parent.components.transform.y;
      parent = byId.get(parent.parentId!);
    }
    expect(x).toBe(node.name === 'other1' ? 100 : 0);
    expect(y).toBe(
      node.name.startsWith('shared')
        ? 0
        : mode === 'overlap' && node.name === 'other1'
          ? 50
          : 400 + fraction,
    );
    expect(node.components.transform.width).toBe(100 + fraction);
    expect(node.components.transform.height).toBe(100 + fraction);
  }
  expect(firstPath).toEqual(
    mode === 'mixed' ? ['spacing:source:999', 'source:999'] : ['source:999'],
  );
}

it.each(['mixed', 'overlap', 'absolute'] as const)(
  'keeps full layer paths stable across %s scene layouts',
  async (mode) => {
    await checkIdentity(mode);
  },
);

it('preserves source geometry and cross-variant targets for fractional CSS boxes', async () => {
  await fc.assert(
    fc.asyncProperty(fc.integer({ min: 1, max: 63 }), async (quantum) => {
      await checkIdentity('mixed', quantum / 64);
    }),
    { numRuns: 50 },
  );
});
