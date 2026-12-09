import { uniformValue, perCornerValue } from '@repo/shared';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import type {
  WebImportLayerNode,
  WebImportLayerTree,
} from '@repo/api-contracts';
import { textFragmentToPmJson, type BaseNode } from '@repo/engine/nodes';
import { convertWebLayers } from '../../src/web-import/convertWebLayers';
import {
  SAMPLE_ASSET_DATA_URL,
  SAMPLE_ASSET_ID,
  sampleTree,
} from '../../src/web-import/testing';

function byName(nodes: BaseNode[], name: string): BaseNode {
  const node = nodes.find((n) => n.name === name);
  if (!node) throw new Error(`node not found: ${name}`);
  return node;
}

/** A tiny SVG (rect + path) as URL-encoded and base64 data URLs, for the svg-as-image cases. */
const SAMPLE_SVG_MARKUP =
  '<svg width="24" height="24" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M0 0 L24 24"/></svg>';
const SAMPLE_SVG_DATA_URL = `data:image/svg+xml,${encodeURIComponent(SAMPLE_SVG_MARKUP)}`;

function fixtureTree(
  children: WebImportLayerNode[],
  assets: WebImportLayerTree['assets'] = [],
): WebImportLayerTree {
  return {
    root: {
      kind: 'frame',
      name: 'Root',
      rect: { x: 0, y: 0, width: 400, height: 300 },
      opacity: 1,
      fills: [],
      cornerRadius: 0,
      children,
    },
    assets,
  };
}

describe('convertWebLayers', () => {
  it('preserves the captured scene and uses the injected resolver when requested', async () => {
    const { nodes, rootIds, warnings } = await convertWebLayers(sampleTree);
    const root = byName(nodes, 'Root frame');
    const text = byName(nodes, 'Greeting');
    const image = byName(nodes, 'Hero photo');

    expect(rootIds).toEqual([root.id]);
    expect(root.parentId).toBeNull();
    expect(root.type).toBe('frame');
    expect(root.components.transform).toMatchObject({
      x: 0,
      y: 0,
      width: 400,
      height: 300,
      rotation: 0,
    });
    expect(root.components.children?.clipContent).toBe(false);
    expect(root.components.fills?.fills).toEqual([
      {
        paint: { type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } },
        opacity: 1,
        visible: true,
      },
    ]);
    expect(root.components.strokes?.strokes ?? []).toEqual([]);
    expect(root.components.effects?.effects ?? []).toEqual([]);

    expect(nodes.indexOf(root)).toBeLessThan(nodes.indexOf(text));
    expect(nodes.indexOf(root)).toBeLessThan(nodes.indexOf(image));
    expect(text).toMatchObject({ type: 'text', parentId: root.id });
    expect(text.components.fills?.fills ?? []).toEqual([]);
    const doc = text.components.text?.doc;
    expect(doc).toBeInstanceOf(Y.XmlFragment);
    expect(doc?.toString()).toContain('Hello world');

    expect(image).toMatchObject({ type: 'image', parentId: root.id });
    expect(image.components.image?.src).toBe(SAMPLE_ASSET_DATA_URL);
    expect(image.components.transform).toMatchObject({
      x: 16,
      y: 80,
      width: 200,
      height: 150,
      rotation: 0,
    });
    expect(image.components.cornerRadius?.cornerRadius).toEqual(
      uniformValue(8),
    );
    expect(image.components.appearance.opacity).toBe(1);
    expect(warnings).toEqual([]);

    const resolved = await convertWebLayers(sampleTree, {
      resolveFontFamily: () => 'Lora',
    });
    const textWithResolvedFont = byName(resolved.nodes, 'Greeting').components
      .text;
    expect(textWithResolvedFont).toBeDefined();
    expect(
      JSON.stringify(textFragmentToPmJson(textWithResolvedFont!.doc)),
    ).toContain('"value":"Lora"');
  });

  it('decodes an inline <svg> layer into an editable vector subtree at the captured rect', async () => {
    const svgTree: WebImportLayerTree = {
      root: {
        kind: 'svg',
        name: 'Logo',
        rect: { x: 10, y: 20, width: 48, height: 48 },
        opacity: 0.5,
        fills: [],
        cornerRadius: 0,
        svg: SAMPLE_SVG_MARKUP,
      },
      assets: [],
    };
    const { nodes, rootIds, warnings } = await convertWebLayers(svgTree);
    expect(rootIds).toHaveLength(1);
    const root = nodes.find((n) => n.id === rootIds[0]);
    // The SVG importer produces a frame root holding the vector geometry...
    expect(root?.type).toBe('frame');
    expect(root?.name).toBe('Logo');
    // ...placed + sized at the captured on-page rect (the 24×24 viewBox scaled to 48×48)...
    expect(root?.components.transform).toMatchObject({
      x: 10,
      y: 20,
      width: 48,
      height: 48,
    });
    expect(root?.components.appearance.opacity).toBe(0.5);
    // ...with the path child parented under it.
    const child = nodes.find((n) => n.parentId === root?.id);
    expect(child?.type).toBe('path');
    expect(child?.components.path?.subPaths.length).toBeGreaterThan(0);
    expect(warnings).toEqual([]);
  });

  it('decodes both SVG asset routes while an empty inline SVG remains a named placeholder', async () => {
    const base64 = Buffer.from(SAMPLE_SVG_MARKUP, 'utf8').toString('base64');
    const { nodes, rootIds, warnings } = await convertWebLayers(
      fixtureTree(
        [
          {
            kind: 'svg',
            name: 'Empty',
            rect: { x: 0, y: 0, width: 24, height: 24 },
            opacity: 1,
            fills: [],
            cornerRadius: 0,
            svg: '   ',
          },
          {
            kind: 'image',
            name: 'Icon',
            rect: { x: 32, y: 0, width: 32, height: 32 },
            opacity: 1,
            fills: [],
            cornerRadius: 0,
            assetId: 'svg-asset',
          },
          {
            kind: 'rect',
            name: 'Bg',
            rect: { x: 96, y: 0, width: 64, height: 64 },
            opacity: 1,
            fills: [{ type: 'image', assetId: 'svg-bg' }],
            cornerRadius: 0,
          },
        ],
        [
          { id: 'svg-asset', dataUrl: SAMPLE_SVG_DATA_URL },
          { id: 'svg-bg', dataUrl: `data:image/svg+xml;base64,${base64}` },
        ],
      ),
    );
    expect(byName(nodes, 'Empty')).toMatchObject({
      type: 'path',
      parentId: rootIds[0],
    });
    expect(warnings.map(({ reason }) => reason)).toContain(
      'SVG content empty for "Empty"',
    );
    for (const name of ['Icon', 'Bg']) {
      const converted = byName(nodes, name);
      expect(converted, name).toMatchObject({
        type: 'frame',
        parentId: rootIds[0],
      });
      expect(converted.components.image, name).toBeUndefined();
      expect(
        nodes.find(({ parentId }) => parentId === converted.id)?.type,
        name,
      ).toBe('path');
    }
  });

  it('applies the captured card styling while dropping an unresolved image paint', async () => {
    const tree: WebImportLayerTree = {
      root: {
        kind: 'rect',
        name: 'Card',
        rect: { x: 0, y: 0, width: 50, height: 50 },
        opacity: 1,
        fills: [
          { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
          { type: 'image', assetId: 'missing-asset', scaleMode: 'fit' },
        ],
        strokes: [{ color: { r: 0, g: 0.6, b: 0, a: 1 }, weight: 3 }],
        effects: [
          {
            type: 'drop-shadow',
            color: { r: 0, g: 0, b: 0, a: 0.4 },
            offset: { x: 0, y: 4 },
            blur: 12,
            spread: 2,
          },
          {
            type: 'inner-shadow',
            color: { r: 1, g: 0, b: 0, a: 1 },
            offset: { x: 1, y: 1 },
            blur: 3,
            spread: 0,
          },
        ],
        cornerRadius: [8, 16, 24, 32],
      },
      assets: [],
    };
    const { nodes, rootIds, warnings } = await convertWebLayers(tree);
    const root = nodes.find((n) => n.id === rootIds[0]);
    expect(root?.type).toBe('rect');
    expect(root?.components.fills?.fills).toEqual([
      {
        paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
        opacity: 1,
        visible: true,
      },
    ]);
    expect(root?.components.strokes?.strokes).toEqual([
      {
        paint: { type: 'solid', color: { r: 0, g: 0.6, b: 0, a: 1 } },
        weight: uniformValue(3),
        opacity: 1,
        position: 'inside',
        visible: true,
        blendMode: 'normal',
      },
    ]);
    expect(root?.components.effects?.effects).toEqual([
      {
        type: 'dropShadow',
        visible: true,
        color: { r: 0, g: 0, b: 0, a: 0.4 },
        offset: { x: 0, y: 4 },
        radius: 12,
        spread: 2,
      },
      {
        type: 'innerShadow',
        visible: true,
        color: { r: 1, g: 0, b: 0, a: 1 },
        offset: { x: 1, y: 1 },
        radius: 3,
        spread: 0,
      },
    ]);
    expect(root?.components.cornerRadius?.cornerRadius).toEqual(
      perCornerValue({
        topLeft: 8,
        topRight: 16,
        bottomRight: 24,
        bottomLeft: 32,
      }),
    );
    expect(warnings).toEqual([
      {
        nodeId: rootIds[0],
        feature: 'asset',
        reason: 'Background image asset missing for "Card"',
      },
    ]);
  });

  it('preserves image paints and the clipping policy of frames with and without children', async () => {
    const tree: WebImportLayerTree = {
      root: {
        kind: 'frame',
        name: 'Hero section',
        clipsContent: true,
        rect: { x: 0, y: 0, width: 400, height: 300 },
        opacity: 1,
        fills: [{ type: 'image', assetId: SAMPLE_ASSET_ID }],
        cornerRadius: 0,
        children: [
          {
            kind: 'frame',
            name: 'Image panel',
            clipsContent: false,
            rect: { x: 16, y: 80, width: 200, height: 100 },
            opacity: 1,
            fills: [{ type: 'image', assetId: SAMPLE_ASSET_ID }],
            cornerRadius: 0,
            children: [],
          },
          {
            kind: 'text',
            name: 'Caption',
            rect: { x: 16, y: 16, width: 200, height: 40 },
            opacity: 1,
            fills: [],
            cornerRadius: 0,
            text: {
              characters: 'Caption text',
              fontSize: 18,
              fontFamily: 'Inter',
              color: { r: 0, g: 0, b: 0, a: 1 },
            },
          },
        ],
      },
      assets: [{ id: SAMPLE_ASSET_ID, dataUrl: SAMPLE_ASSET_DATA_URL }],
    };
    const { nodes, rootIds, warnings, assets } = await convertWebLayers(tree);
    const root = nodes.find((n) => n.id === rootIds[0]);
    // Container kept as a frame so the children survive (mirrors the existing
    // import converters — no rect/image-with-children model in the engine).
    expect(root?.type).toBe('frame');
    expect(root?.components.children?.clipContent).toBe(true);
    expect(root?.components.fills?.fills[0]?.paint.type).toBe('image');
    expect(assets.size).toBe(1);
    expect(warnings).toEqual([]);
    const child = byName(nodes, 'Caption');
    expect(child.type).toBe('text');
    expect(child.parentId).toBe(rootIds[0]);
    const panel = byName(nodes, 'Image panel');
    expect(panel).toMatchObject({ type: 'frame', parentId: rootIds[0] });
    expect(panel.components.fills?.fills[0]?.paint.type).toBe('image');
    expect(panel.components.children?.clipContent).toBe(false);
  });

  it('keeps image, image-fill, and text asset capabilities distinct even after a missing asset', async () => {
    const box = {
      rect: { x: 0, y: 0, width: 100, height: 100 },
      opacity: 1,
      cornerRadius: 0,
    };
    const { nodes, rootIds, warnings } = await convertWebLayers(
      fixtureTree(
        [
          {
            ...box,
            kind: 'image',
            name: 'Broken photo',
            fills: [],
            assetId: 'missing-asset',
          },
          {
            ...box,
            kind: 'rect',
            name: 'Broken background',
            fills: [{ type: 'image', assetId: 'missing-asset' }],
          },
          {
            ...box,
            kind: 'rect',
            name: 'Background',
            fills: [{ type: 'image', assetId: SAMPLE_ASSET_ID }],
          },
          {
            ...box,
            kind: 'text',
            name: 'Hero heading',
            rect: { x: 128, y: 0, width: 200, height: 40 },
            fills: [{ type: 'image', assetId: SAMPLE_ASSET_ID }],
            text: {
              characters: 'Hello world',
              fontSize: 32,
              fontFamily: 'Inter',
              color: { r: 0, g: 0, b: 0, a: 1 },
            },
          },
        ],
        [{ id: SAMPLE_ASSET_ID, dataUrl: SAMPLE_ASSET_DATA_URL }],
      ),
    );
    const brokenPhoto = byName(nodes, 'Broken photo');
    const brokenBackground = byName(nodes, 'Broken background');
    const goodBackground = byName(nodes, 'Background');
    const title = byName(nodes, 'Hero heading');

    expect(brokenPhoto).toMatchObject({ type: 'image', parentId: rootIds[0] });
    expect(brokenPhoto.components.image?.src).toBeFalsy();
    expect(brokenBackground.components.image?.src).toBeFalsy();
    expect(goodBackground).toMatchObject({
      type: 'image',
      parentId: rootIds[0],
    });
    expect(goodBackground.components.image).toMatchObject({
      src: SAMPLE_ASSET_DATA_URL,
      fit: 'cover',
    });
    expect(title).toMatchObject({ type: 'text', parentId: rootIds[0] });
    expect(title.components.text).toBeDefined();
    expect(title.components.image).toBeUndefined();
    expect(title.components.fills?.fills[0]?.paint.type).toBe('image');
    expect(warnings.map(({ reason }) => reason)).toEqual([
      'Image asset missing for "Broken photo"',
      'Image asset missing for "Broken background"',
    ]);
  });

  it('reports independent malformed siblings without discarding the surviving child', async () => {
    const box = {
      rect: { x: 0, y: 0, width: 24, height: 24 },
      opacity: 1,
      fills: [],
      cornerRadius: 0,
    };
    const malformedText = {
      ...box,
      kind: 'text',
      name: 'Bad',
      text: { fontSize: 12, fontFamily: 'Inter' },
    } as unknown as WebImportLayerNode;
    const { nodes, rootIds, warnings } = await convertWebLayers(
      fixtureTree([
        {
          ...box,
          kind: 'svg',
          name: 'Broken logo',
          svg: '<svg width="24" height="24" viewBox="0 0 24 24"><path d="M0 0 L2',
        },
        malformedText,
        {
          ...box,
          kind: 'rect',
          name: 'Good',
          rect: { x: 0, y: 40, width: 50, height: 20 },
        },
      ]),
    );
    expect(byName(nodes, 'Good').parentId).toBe(rootIds[0]);
    expect(nodes.find(({ name }) => name === 'Bad')).toBeUndefined();
    expect(
      warnings.some(
        ({ feature, reason }) =>
          feature === 'asset' &&
          /truncated/i.test(reason) &&
          reason.includes('Broken logo'),
      ),
    ).toBe(true);
    expect(
      warnings.some(({ reason }) => reason.startsWith('Skipped "Bad"')),
    ).toBe(true);
  });

  it('reports a truncated inline <svg> at the ROOT without crashing the import', async () => {
    const truncatedSvg =
      '<svg width="48" height="48" viewBox="0 0 48 48"><path d="M0 0 L4';
    const tree: WebImportLayerTree = {
      root: {
        kind: 'svg',
        name: 'Root logo',
        rect: { x: 0, y: 0, width: 48, height: 48 },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        svg: truncatedSvg,
      },
      assets: [],
    };

    // The whole import previously threw here (no try/catch around the root SVG).
    const { warnings } = await convertWebLayers(tree);
    expect(
      warnings.some(
        (w) => w.feature === 'asset' && /truncated/i.test(w.reason),
      ),
    ).toBe(true);
  });
});
