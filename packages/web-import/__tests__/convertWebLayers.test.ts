import { describe, expect, it } from 'vitest';
import type { WebImportLayerTree } from '@repo/api-contracts';
import { textFragmentToPmJson } from '@repo/engine/nodes';
import {
  convertWebLayers,
  type ConvertWebLayersOptions,
  WebImportHostError,
} from '../src/index';

const SVG_MARKUP =
  '<svg width="24" height="24" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M0 0 L24 24"/></svg>';

function deterministicId({
  layerPath,
  ordinal,
}: Parameters<ConvertWebLayersOptions['createNodeId']>[0]): string {
  return `node:${layerPath.length === 0 ? 'root' : layerPath.join('.')}:${ordinal}`;
}

describe('convertWebLayers package contract', () => {
  it('injects node ids and font resolution while reporting each source-to-native mapping', async () => {
    const tree: WebImportLayerTree = {
      root: {
        kind: 'frame',
        name: 'Page',
        rect: { x: 0, y: 0, width: 400, height: 300 },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        children: [
          {
            kind: 'text',
            name: 'Heading',
            rect: { x: 10, y: 20, width: 200, height: 40 },
            opacity: 1,
            fills: [],
            cornerRadius: 0,
            text: {
              characters: 'Hello',
              fontSize: 24,
              fontFamily: 'Authored Serif',
              color: { r: 0, g: 0, b: 0, a: 1 },
            },
          },
          {
            kind: 'svg',
            name: 'Logo',
            rect: { x: 250, y: 20, width: 48, height: 48 },
            opacity: 0.8,
            fills: [],
            cornerRadius: 0,
            svg: SVG_MARKUP,
          },
        ],
      },
      assets: [],
    };
    const materialized: Array<{ layerPath: readonly number[]; nativeNodeIds: readonly string[] }> = [];

    const result = await convertWebLayers(tree, {
      createNodeId: deterministicId,
      resolveFontFamily: (authoredFamily) => `resolved:${authoredFamily}`,
      onMaterialized: (entry) => materialized.push(entry),
    });

    expect(result.rootIds).toEqual(['node:root:0']);
    expect(result.nodes.map((node) => node.id)).toEqual([
      'node:root:0',
      'node:0:0',
      'node:1:0',
      'node:1:1',
    ]);
    expect(materialized).toEqual([
      { layerPath: [], nativeNodeIds: ['node:root:0'] },
      { layerPath: [0], nativeNodeIds: ['node:0:0'] },
      { layerPath: [1], nativeNodeIds: ['node:1:0', 'node:1:1'] },
    ]);

    const text = result.nodes.find((node) => node.name === 'Heading')?.components.text;
    expect(text).toBeDefined();
    const json = textFragmentToPmJson(text!.doc) as {
      content: Array<{ content?: Array<{ marks?: Array<{ type: string; attrs: { value: unknown } }> }> }>;
    };
    const fontFamilyMark = json.content[0]?.content?.[0]?.marks?.find(
      (mark) => mark.type === 'fontFamily',
    );
    expect(fontFamilyMark?.attrs.value).toBe('resolved:Authored Serif');
  });

  it('reports every native node when an SVG image asset expands one source layer to a vector subtree', async () => {
    const svgDataUrl = `data:image/svg+xml,${encodeURIComponent(SVG_MARKUP)}`;
    const tree: WebImportLayerTree = {
      root: {
        kind: 'image',
        name: 'Asset logo',
        rect: { x: 4, y: 8, width: 96, height: 96 },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        assetId: 'logo',
      },
      assets: [{ id: 'logo', dataUrl: svgDataUrl }],
    };
    const materialized: Array<{ layerPath: readonly number[]; nativeNodeIds: readonly string[] }> = [];

    const result = await convertWebLayers(tree, {
      createNodeId: deterministicId,
      resolveFontFamily: (family) => family,
      onMaterialized: (entry) => materialized.push(entry),
    });

    expect(result.nodes.length).toBeGreaterThan(1);
    expect(materialized).toEqual([
      { layerPath: [], nativeNodeIds: result.nodes.map((node) => node.id) },
    ]);
    expect(result.nodes[0]?.type).toBe('frame');
    expect(result.nodes[1]?.parentId).toBe(result.nodes[0]?.id);
  });

  it('skips only a malformed child and does not report it as materialized', async () => {
    const tree = {
      root: {
        kind: 'frame',
        name: 'Root',
        rect: { x: 0, y: 0, width: 100, height: 100 },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        children: [
          {
            kind: 'text',
            name: 'Bad',
            rect: { x: 0, y: 0, width: 20, height: 20 },
            opacity: 1,
            fills: [],
            cornerRadius: 0,
            text: { characters: 'x', fontSize: 12, fontFamily: 'Inter' },
          },
          {
            kind: 'rect',
            name: 'Good',
            rect: { x: 0, y: 30, width: 20, height: 20 },
            opacity: 1,
            fills: [],
            cornerRadius: 0,
          },
        ],
      },
      assets: [],
    } as unknown as WebImportLayerTree;
    const materializedPaths: number[][] = [];

    const result = await convertWebLayers(tree, {
      createNodeId: deterministicId,
      resolveFontFamily: (family) => family,
      onMaterialized: ({ layerPath }) => materializedPaths.push([...layerPath]),
    });

    expect(result.nodes.map((node) => node.name)).toEqual(['Root', 'Good']);
    expect(result.warnings.some((warning) => warning.startsWith('Skipped "Bad"'))).toBe(true);
    expect(materializedPaths).toEqual([[], [1]]);
  });

  it('propagates a nested duplicate id as a host invariant failure', async () => {
    const tree: WebImportLayerTree = {
      root: {
        kind: 'frame',
        name: 'Root',
        rect: { x: 0, y: 0, width: 100, height: 100 },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        children: [
          {
            kind: 'rect',
            name: 'Child',
            rect: { x: 0, y: 0, width: 20, height: 20 },
            opacity: 1,
            fills: [],
            cornerRadius: 0,
          },
        ],
      },
      assets: [],
    };

    await expect(
      convertWebLayers(tree, {
        createNodeId: () => 'duplicate',
        resolveFontFamily: (family) => family,
      }),
    ).rejects.toMatchObject({
      name: WebImportHostError.name,
      capability: 'createNodeId',
      message: expect.stringContaining('createNodeId returned duplicate id "duplicate"'),
    });
  });

  it('propagates a nested font resolver failure instead of skipping the source node', async () => {
    const resolverFailure = new Error('font registry unavailable');
    const tree: WebImportLayerTree = {
      root: {
        kind: 'frame',
        name: 'Root',
        rect: { x: 0, y: 0, width: 100, height: 100 },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        children: [
          {
            kind: 'text',
            name: 'Heading',
            rect: { x: 0, y: 0, width: 80, height: 20 },
            opacity: 1,
            fills: [],
            cornerRadius: 0,
            text: {
              characters: 'Hello',
              fontSize: 16,
              fontFamily: 'Authored Serif',
              color: { r: 0, g: 0, b: 0, a: 1 },
            },
          },
        ],
      },
      assets: [],
    };

    await expect(
      convertWebLayers(tree, {
        createNodeId: deterministicId,
        resolveFontFamily: () => {
          throw resolverFailure;
        },
      }),
    ).rejects.toMatchObject({
      name: WebImportHostError.name,
      capability: 'resolveFontFamily',
      cause: resolverFailure,
    });
  });

  it('propagates a nested materialization callback failure instead of reporting a skipped node', async () => {
    const callbackFailure = new Error('mapping sink unavailable');
    const tree: WebImportLayerTree = {
      root: {
        kind: 'frame',
        name: 'Root',
        rect: { x: 0, y: 0, width: 100, height: 100 },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        children: [
          {
            kind: 'rect',
            name: 'Child',
            rect: { x: 0, y: 0, width: 20, height: 20 },
            opacity: 1,
            fills: [],
            cornerRadius: 0,
          },
        ],
      },
      assets: [],
    };

    await expect(
      convertWebLayers(tree, {
        createNodeId: deterministicId,
        resolveFontFamily: (family) => family,
        onMaterialized: ({ layerPath }) => {
          if (layerPath.length > 0) throw callbackFailure;
        },
      }),
    ).rejects.toMatchObject({
      name: WebImportHostError.name,
      capability: 'onMaterialized',
      cause: callbackFailure,
    });
  });
});
