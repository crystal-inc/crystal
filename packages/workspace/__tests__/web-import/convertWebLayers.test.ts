import { uniformValue, perCornerValue } from '@repo/shared';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import type { WebImportLayerTree } from '@repo/api-contracts';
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

describe('convertWebLayers', () => {
  it('threads the injected font resolver into captured text', async () => {
    const { nodes } = await convertWebLayers(sampleTree, {
      resolveFontFamily: () => 'Lora',
    });
    const text = byName(nodes, 'Greeting').components.text;
    expect(text).toBeDefined();
    expect(JSON.stringify(textFragmentToPmJson(text!.doc))).toContain(
      '"value":"Lora"',
    );
  });

  it('returns the root id as the only top-level node', async () => {
    const { nodes, rootIds } = await convertWebLayers(sampleTree);
    expect(rootIds).toHaveLength(1);
    const root = nodes.find((n) => n.id === rootIds[0]);
    expect(root?.parentId).toBeNull();
    expect(root?.type).toBe('frame');
  });

  it('maps each kind to the correct engine node type', async () => {
    const { nodes } = await convertWebLayers(sampleTree);
    expect(byName(nodes, 'Root frame').type).toBe('frame');
    expect(byName(nodes, 'Greeting').type).toBe('text');
    expect(byName(nodes, 'Hero photo').type).toBe('image');
  });

  it('emits parents before children', async () => {
    const { nodes } = await convertWebLayers(sampleTree);
    const rootIdx = nodes.findIndex((n) => n.name === 'Root frame');
    const textIdx = nodes.findIndex((n) => n.name === 'Greeting');
    const imageIdx = nodes.findIndex((n) => n.name === 'Hero photo');
    expect(rootIdx).toBeLessThan(textIdx);
    expect(rootIdx).toBeLessThan(imageIdx);
  });

  it('sets parentId on children to the frame id', async () => {
    const { nodes, rootIds } = await convertWebLayers(sampleTree);
    expect(byName(nodes, 'Greeting').parentId).toBe(rootIds[0]);
    expect(byName(nodes, 'Hero photo').parentId).toBe(rootIds[0]);
  });

  it('carries the white solid fill on the frame', async () => {
    const { nodes } = await convertWebLayers(sampleTree);
    const fills = byName(nodes, 'Root frame').components.fills?.fills ?? [];
    expect(fills).toHaveLength(1);
    expect(fills[0]!.paint).toEqual({
      type: 'solid',
      color: { r: 1, g: 1, b: 1, a: 1 },
    });
  });

  it('resolves the image asset src onto the image node', async () => {
    const { nodes } = await convertWebLayers(sampleTree);
    expect(byName(nodes, 'Hero photo').components.image?.src).toBe(
      SAMPLE_ASSET_DATA_URL,
    );
  });

  it('carries a text component with the captured characters on the text node', async () => {
    const { nodes } = await convertWebLayers(sampleTree);
    const text = byName(nodes, 'Greeting').components.text;
    expect(text).toBeDefined();
    const doc = text!.doc;
    expect(doc).toBeInstanceOf(Y.XmlFragment);
    // Round-trip the fragment to plain text to verify the run survived.
    expect(doc.toString()).toContain('Hello world');
  });

  it('applies transform, opacity and corner radius from the layer node', async () => {
    const { nodes } = await convertWebLayers(sampleTree);
    const image = byName(nodes, 'Hero photo');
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

  it('warns and falls back to a placeholder for an inline <svg> layer with empty markup', async () => {
    const svgTree: WebImportLayerTree = {
      root: {
        kind: 'svg',
        name: 'Empty',
        rect: { x: 0, y: 0, width: 24, height: 24 },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        svg: '   ',
      },
      assets: [],
    };
    const { nodes, rootIds, warnings } = await convertWebLayers(svgTree);
    const root = nodes.find((n) => n.id === rootIds[0]);
    expect(root?.type).toBe('path');
    expect(warnings.map((w) => w.reason)).toContain(
      'SVG content empty for "Empty"',
    );
  });

  it('decodes an <img src="*.svg"> element into vectors instead of a (broken) image node', async () => {
    const tree: WebImportLayerTree = {
      root: {
        kind: 'image',
        name: 'Icon',
        rect: { x: 0, y: 0, width: 32, height: 32 },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        assetId: 'svg-asset',
      },
      assets: [{ id: 'svg-asset', dataUrl: SAMPLE_SVG_DATA_URL }],
    };
    const { nodes, rootIds } = await convertWebLayers(tree);
    const root = nodes.find((n) => n.id === rootIds[0]);
    // SVG imports as editable vector content rather than a raster image node.
    expect(root?.type).toBe('frame');
    expect(root?.components.image).toBeUndefined();
    const child = nodes.find((n) => n.parentId === root?.id);
    expect(child?.type).toBe('path');
  });

  it('decodes a base64 image/svg+xml background fill into vectors', async () => {
    const base64 = Buffer.from(SAMPLE_SVG_MARKUP, 'utf8').toString('base64');
    const tree: WebImportLayerTree = {
      root: {
        kind: 'rect',
        name: 'Bg',
        rect: { x: 0, y: 0, width: 64, height: 64 },
        opacity: 1,
        fills: [{ type: 'image', assetId: 'svg-bg' }],
        cornerRadius: 0,
      },
      assets: [
        { id: 'svg-bg', dataUrl: `data:image/svg+xml;base64,${base64}` },
      ],
    };
    const { nodes, rootIds } = await convertWebLayers(tree);
    const root = nodes.find((n) => n.id === rootIds[0]);
    expect(root?.type).toBe('frame');
    expect(nodes.find((n) => n.parentId === root?.id)?.type).toBe('path');
  });

  it('applies strokes, effects and per-corner radius onto the engine node', async () => {
    const tree: WebImportLayerTree = {
      root: {
        kind: 'rect',
        name: 'Card',
        rect: { x: 0, y: 0, width: 50, height: 50 },
        opacity: 1,
        fills: [],
        strokes: [{ color: { r: 0, g: 0.6, b: 0, a: 1 }, weight: 3 }],
        effects: [
          {
            type: 'drop-shadow',
            color: { r: 0, g: 0, b: 0, a: 0.4 },
            offset: { x: 0, y: 4 },
            blur: 12,
            spread: 0,
          },
        ],
        cornerRadius: [8, 16, 24, 32],
      },
      assets: [],
    };
    const { nodes, rootIds } = await convertWebLayers(tree);
    const root = nodes.find((n) => n.id === rootIds[0]);
    expect(root?.components.strokes?.strokes[0]).toMatchObject({
      paint: { type: 'solid', color: { r: 0, g: 0.6, b: 0, a: 1 } },
      weight: uniformValue(3),
      position: 'inside',
    });
    expect(root?.components.effects?.effects[0]).toMatchObject({
      type: 'dropShadow',
      radius: 12,
      offset: { x: 0, y: 4 },
    });
    expect(root?.components.cornerRadius?.cornerRadius).toEqual(
      perCornerValue({
        topLeft: 8,
        topRight: 16,
        bottomRight: 24,
        bottomLeft: 32,
      }),
    );
  });

  it('adds no stroke/effect entries to a node with no border or shadow', async () => {
    const { nodes } = await convertWebLayers(sampleTree);
    const frame = byName(nodes, 'Root frame');
    expect(frame.components.strokes?.strokes ?? []).toEqual([]);
    expect(frame.components.effects?.effects ?? []).toEqual([]);
  });

  it('sets frame clipContent from the captured clipsContent (overflow ≠ visible)', async () => {
    const tree: WebImportLayerTree = {
      root: {
        kind: 'frame',
        name: 'Clipper',
        rect: { x: 0, y: 0, width: 200, height: 200 },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        clipsContent: true,
        children: [
          {
            kind: 'frame',
            name: 'Open',
            rect: { x: 0, y: 0, width: 100, height: 100 },
            opacity: 1,
            fills: [],
            cornerRadius: 0,
            clipsContent: false,
            children: [],
          },
        ],
      },
      assets: [],
    };
    const { nodes } = await convertWebLayers(tree);
    expect(byName(nodes, 'Clipper').components.children?.clipContent).toBe(
      true,
    );
    expect(byName(nodes, 'Open').components.children?.clipContent).toBe(false);
  });

  it('defaults clipContent to false when clipsContent is absent', async () => {
    const { nodes, rootIds } = await convertWebLayers(sampleTree);
    const root = nodes.find((n) => n.id === rootIds[0]);
    expect(root?.components.children?.clipContent).toBe(false);
  });

  it('emits no warnings for the clean fixture tree', async () => {
    const { warnings } = await convertWebLayers(sampleTree);
    expect(warnings).toEqual([]);
  });

  it('promotes a rect with an image fill to an image node carrying the resolved src', async () => {
    const tree: WebImportLayerTree = {
      root: {
        kind: 'rect',
        name: 'Background',
        rect: { x: 0, y: 0, width: 100, height: 100 },
        opacity: 1,
        fills: [{ type: 'image', assetId: SAMPLE_ASSET_ID }],
        cornerRadius: 0,
      },
      assets: [{ id: SAMPLE_ASSET_ID, dataUrl: SAMPLE_ASSET_DATA_URL }],
    };
    const { nodes, rootIds, warnings } = await convertWebLayers(tree);
    const root = nodes.find((n) => n.id === rootIds[0]);
    expect(root?.type).toBe('image');
    expect(root?.components.image?.src).toBe(SAMPLE_ASSET_DATA_URL);
    expect(root?.components.image?.fit).toBe('cover');
    expect(warnings).toEqual([]);
  });

  it('keeps a frame with an image fill AND children as a frame, preserving its children', async () => {
    const tree: WebImportLayerTree = {
      root: {
        kind: 'frame',
        name: 'Hero section',
        rect: { x: 0, y: 0, width: 400, height: 300 },
        opacity: 1,
        fills: [{ type: 'image', assetId: SAMPLE_ASSET_ID }],
        cornerRadius: 0,
        children: [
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
    const { nodes, rootIds } = await convertWebLayers(tree);
    const root = nodes.find((n) => n.id === rootIds[0]);
    // Container kept as a frame so the children survive (mirrors the existing
    // import converters — no rect/image-with-children model in the engine).
    expect(root?.type).toBe('frame');
    const child = byName(nodes, 'Caption');
    expect(child.type).toBe('text');
    expect(child.parentId).toBe(rootIds[0]);
  });

  it('preserves a frame background image as a content-addressed fill', async () => {
    const tree: WebImportLayerTree = {
      root: {
        kind: 'frame',
        name: 'Hero section',
        rect: { x: 0, y: 0, width: 400, height: 300 },
        opacity: 1,
        fills: [{ type: 'image', assetId: SAMPLE_ASSET_ID }],
        cornerRadius: 0,
        children: [],
      },
      assets: [{ id: SAMPLE_ASSET_ID, dataUrl: SAMPLE_ASSET_DATA_URL }],
    };
    const { nodes, warnings, assets } = await convertWebLayers(tree);
    expect(nodes[0]?.components.fills?.fills[0]?.paint.type).toBe('image');
    expect(assets.size).toBe(1);
    expect(warnings).toEqual([]);
  });

  it('keeps a text node with a background image as text (never a malformed image+text node)', async () => {
    const tree: WebImportLayerTree = {
      root: {
        kind: 'text',
        name: 'Hero heading',
        rect: { x: 0, y: 0, width: 200, height: 40 },
        opacity: 1,
        fills: [{ type: 'image', assetId: SAMPLE_ASSET_ID }],
        cornerRadius: 0,
        text: {
          characters: 'Hello world',
          fontSize: 32,
          fontFamily: 'Inter',
          color: { r: 0, g: 0, b: 0, a: 1 },
        },
      },
      assets: [{ id: SAMPLE_ASSET_ID, dataUrl: SAMPLE_ASSET_DATA_URL }],
    };
    const { nodes, rootIds, warnings } = await convertWebLayers(tree);
    const root = nodes.find((n) => n.id === rootIds[0]);
    // A CSS background-image must NOT promote a text layer to an `image` node:
    // that would leave the node carrying BOTH an image and a text component.
    expect(root?.type).toBe('text');
    expect(root?.components.text).toBeDefined();
    expect(root?.components.image).toBeUndefined();
    expect(root?.components.fills?.fills[0]?.paint.type).toBe('image');
    expect(warnings).toEqual([]);
  });

  it('preserves an ellipse image fill and its shape', async () => {
    const tree: WebImportLayerTree = {
      root: {
        kind: 'ellipse',
        name: 'Avatar',
        rect: { x: 0, y: 0, width: 80, height: 80 },
        opacity: 1,
        fills: [{ type: 'image', assetId: SAMPLE_ASSET_ID }],
        cornerRadius: 0,
      },
      assets: [{ id: SAMPLE_ASSET_ID, dataUrl: SAMPLE_ASSET_DATA_URL }],
    };
    const { nodes, rootIds, warnings } = await convertWebLayers(tree);
    const root = nodes.find((n) => n.id === rootIds[0]);
    expect(root?.type).toBe('ellipse');
    expect(root?.components.fills?.fills[0]?.paint.type).toBe('image');
    expect(warnings).toEqual([]);
  });

  it('warns and skips the src when an image node references a missing asset', async () => {
    const tree: WebImportLayerTree = {
      root: {
        kind: 'image',
        name: 'Broken photo',
        rect: { x: 0, y: 0, width: 100, height: 100 },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        assetId: 'missing-asset',
      },
      assets: [],
    };
    const { nodes, rootIds, warnings } = await convertWebLayers(tree);
    const root = nodes.find((n) => n.id === rootIds[0]);
    expect(root?.type).toBe('image');
    expect(root?.components.image?.src).toBeFalsy();
    expect(warnings.map((w) => w.reason)).toContain(
      'Image asset missing for "Broken photo"',
    );
  });

  it('warns and skips the src when an image-fill node references a missing asset', async () => {
    const tree: WebImportLayerTree = {
      root: {
        kind: 'rect',
        name: 'Broken background',
        rect: { x: 0, y: 0, width: 100, height: 100 },
        opacity: 1,
        fills: [{ type: 'image', assetId: 'missing-asset' }],
        cornerRadius: 0,
      },
      assets: [],
    };
    const { nodes, rootIds, warnings } = await convertWebLayers(tree);
    const root = nodes.find((n) => n.id === rootIds[0]);
    expect(root?.components.image?.src).toBeFalsy();
    expect(warnings.map((w) => w.reason)).toContain(
      'Image asset missing for "Broken background"',
    );
  });

  it('reports a truncated inline <svg> child as a typed warning and keeps its siblings', async () => {
    // A cut-mid-attribute SVG (the capture-truncation case) makes the engine's
    // parseSvg reject cleanly. The import must NOT abort: the SVG is reported with
    // a truncation-naming reason and every sibling still converts.
    const truncatedSvg =
      '<svg width="24" height="24" viewBox="0 0 24 24"><path d="M0 0 L2';
    const tree: WebImportLayerTree = {
      root: {
        kind: 'frame',
        name: 'Root',
        rect: { x: 0, y: 0, width: 200, height: 200 },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        children: [
          {
            kind: 'svg',
            name: 'Broken logo',
            rect: { x: 0, y: 0, width: 24, height: 24 },
            opacity: 1,
            fills: [],
            cornerRadius: 0,
            svg: truncatedSvg,
          },
          {
            kind: 'rect',
            name: 'Sibling',
            rect: { x: 0, y: 40, width: 50, height: 20 },
            opacity: 1,
            fills: [],
            cornerRadius: 0,
          },
        ],
      },
      assets: [],
    };

    const { nodes, warnings } = await convertWebLayers(tree);

    // The good sibling survived; no crash.
    expect(nodes.find((n) => n.name === 'Sibling')).toBeDefined();
    // A typed diagnostic names the truncation and the offending layer.
    expect(
      warnings.some(
        (w) =>
          w.feature === 'asset' &&
          /truncated/i.test(w.reason) &&
          w.reason.includes('Broken logo'),
      ),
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

  it('skips a single child that fails to convert and keeps its siblings (per-node resilience)', async () => {
    // A malformed text node (no `characters`) makes `convertText` throw — a stand-in for
    // ANY single-node conversion failure (in the wild: an SVG the engine importer
    // chokes on). The import must NOT abort: the failing child's subtree is dropped
    // with a warning, and every sibling still converts.
    const tree = {
      root: {
        kind: 'frame',
        name: 'Root',
        rect: { x: 0, y: 0, width: 200, height: 200 },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        children: [
          {
            kind: 'text',
            name: 'Bad',
            rect: { x: 0, y: 0, width: 50, height: 20 },
            opacity: 1,
            fills: [],
            cornerRadius: 0,
            // `characters` intentionally omitted: an invalid captured text payload.
            text: { fontSize: 12, fontFamily: 'Inter' },
          },
          {
            kind: 'rect',
            name: 'Good',
            rect: { x: 0, y: 30, width: 50, height: 20 },
            opacity: 1,
            fills: [],
            cornerRadius: 0,
          },
        ],
      },
      assets: [],
    } as unknown as WebImportLayerTree;

    const { nodes, warnings } = await convertWebLayers(tree);

    // The good sibling survived; the bad child was dropped — not silently, not fatally.
    expect(nodes.find((n) => n.name === 'Good')).toBeDefined();
    expect(nodes.find((n) => n.name === 'Bad')).toBeUndefined();
    expect(warnings.some((w) => w.reason.startsWith('Skipped "Bad"'))).toBe(
      true,
    );
  });
});
