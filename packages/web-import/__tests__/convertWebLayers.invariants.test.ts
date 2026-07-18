import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { WebImportLayerNode, WebImportLayerTree } from '@repo/api-contracts';
import {
  convertWebLayers,
  type ConvertWebLayersOptions,
} from '../src/index';

const rectArbitrary = fc.record({
  x: fc.integer({ min: -1_000, max: 1_000 }),
  y: fc.integer({ min: -1_000, max: 1_000 }),
  width: fc.integer({ min: 1, max: 1_000 }),
  height: fc.integer({ min: 1, max: 1_000 }),
});

const leafArbitrary: fc.Arbitrary<WebImportLayerNode> = fc.record({
  kind: fc.constantFrom<'rect' | 'ellipse'>('rect', 'ellipse'),
  name: fc.string({ maxLength: 24 }),
  rect: rectArbitrary,
  opacity: fc.integer({ min: 0, max: 100 }).map((value) => value / 100),
  fills: fc.constant([]),
  cornerRadius: fc.integer({ min: 0, max: 100 }),
});

const treeArbitrary: fc.Arbitrary<WebImportLayerTree> = fc
  .array(fc.array(leafArbitrary, { maxLength: 4 }), { maxLength: 4 })
  .map((groups) => ({
    root: {
      kind: 'frame' as const,
      name: 'Root',
      rect: { x: 0, y: 0, width: 1_000, height: 1_000 },
      opacity: 1,
      fills: [],
      cornerRadius: 0,
      children: groups.map((children, index) => ({
        kind: 'frame' as const,
        name: `Group ${index}`,
        rect: { x: index * 10, y: index * 10, width: 100, height: 100 },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        children,
      })),
    },
    assets: [],
  }));

function deterministicId({
  layerPath,
  ordinal,
}: Parameters<ConvertWebLayersOptions['createNodeId']>[0]): string {
  return `id:${layerPath.length === 0 ? 'root' : layerPath.join('.')}:${ordinal}`;
}

function options(
  materialized: Array<{ layerPath: readonly number[]; nativeNodeIds: readonly string[] }>,
): ConvertWebLayersOptions {
  return {
    createNodeId: deterministicId,
    resolveFontFamily: (family) => family,
    onMaterialized: (entry) => materialized.push(entry),
  };
}

function expectedLayerPaths(node: WebImportLayerNode, path: readonly number[] = []): number[][] {
  const paths = [[...path]];
  if (node.kind === 'frame') {
    node.children.forEach((child, index) => {
      paths.push(...expectedLayerPaths(child, [...path, index]));
    });
  }
  return paths;
}

describe('convertWebLayers invariants', () => {
  it('is deterministic, produces unique ids in parent-first order, and never mutates the input', async () => {
    await fc.assert(
      fc.asyncProperty(treeArbitrary, async (tree) => {
        const inputBefore = structuredClone(tree);
        const firstMappings: Array<{
          layerPath: readonly number[];
          nativeNodeIds: readonly string[];
        }> = [];
        const secondMappings: Array<{
          layerPath: readonly number[];
          nativeNodeIds: readonly string[];
        }> = [];

        const first = await convertWebLayers(tree, options(firstMappings));
        const second = await convertWebLayers(tree, options(secondMappings));

        expect(first).toEqual(second);
        expect(firstMappings).toEqual(secondMappings);
        expect(tree).toEqual(inputBefore);

        const ids = first.nodes.map((node) => node.id);
        expect(new Set(ids).size).toBe(ids.length);
        const indexes = new Map(ids.map((id, index) => [id, index]));
        for (const [index, node] of first.nodes.entries()) {
          if (node.parentId !== null) {
            expect(indexes.get(node.parentId)).toBeLessThan(index);
          }
        }

        expect(firstMappings.map(({ layerPath }) => [...layerPath])).toEqual(
          expectedLayerPaths(tree.root),
        );
        expect(firstMappings.flatMap(({ nativeNodeIds }) => nativeNodeIds)).toEqual(ids);
      }),
      { numRuns: 100 },
    );
  });

  it('keeps SVG one-to-many mappings deterministic for arbitrary placements', async () => {
    const placementArbitrary = fc.record({
      x: fc.integer({ min: -500, max: 500 }),
      y: fc.integer({ min: -500, max: 500 }),
      width: fc.integer({ min: 1, max: 500 }),
      height: fc.integer({ min: 1, max: 500 }),
      opacity: fc.integer({ min: 0, max: 100 }).map((value) => value / 100),
    });
    const svg =
      '<svg width="24" height="24" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M0 0 L24 24"/></svg>';

    await fc.assert(
      fc.asyncProperty(placementArbitrary, async ({ x, y, width, height, opacity }) => {
        const tree: WebImportLayerTree = {
          root: {
            kind: 'svg',
            name: 'Vector',
            rect: { x, y, width, height },
            opacity,
            fills: [],
            cornerRadius: 0,
            svg,
          },
          assets: [],
        };
        const mappings: Array<{
          layerPath: readonly number[];
          nativeNodeIds: readonly string[];
        }> = [];

        const result = await convertWebLayers(tree, options(mappings));

        expect(result.nodes.length).toBeGreaterThan(1);
        expect(mappings).toEqual([
          { layerPath: [], nativeNodeIds: result.nodes.map((node) => node.id) },
        ]);
        expect(result.nodes.map((node) => node.id)).toEqual(
          result.nodes.map((_, ordinal) => deterministicId({ layerPath: [], ordinal })),
        );
        expect(result.nodes[0]?.components.transform).toMatchObject({ x, y, width, height });
      }),
      { numRuns: 30 },
    );
  });
});
