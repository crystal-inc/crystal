import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import type { WebImportLayerTree } from '@repo/api-contracts';
import type { BaseNode } from '@repo/engine/nodes';
import { convertWebLayers } from '@/features/web-import/convert/convertWebLayers';
import { SAMPLE_ASSET_DATA_URL, SAMPLE_ASSET_ID, sampleTree } from './fixtures/sampleTree';

function byName(nodes: BaseNode[], name: string): BaseNode {
  const node = nodes.find((n) => n.name === name);
  if (!node) throw new Error(`node not found: ${name}`);
  return node;
}

describe('convertWebLayers', () => {
  it('returns the root id as the only top-level node', () => {
    const { nodes, rootIds } = convertWebLayers(sampleTree);
    expect(rootIds).toHaveLength(1);
    const root = nodes.find((n) => n.id === rootIds[0]);
    expect(root?.parentId).toBeNull();
    expect(root?.type).toBe('frame');
  });

  it('maps each kind to the correct engine node type', () => {
    const { nodes } = convertWebLayers(sampleTree);
    expect(byName(nodes, 'Root frame').type).toBe('frame');
    expect(byName(nodes, 'Greeting').type).toBe('text');
    expect(byName(nodes, 'Hero photo').type).toBe('image');
  });

  it('emits parents before children', () => {
    const { nodes } = convertWebLayers(sampleTree);
    const rootIdx = nodes.findIndex((n) => n.name === 'Root frame');
    const textIdx = nodes.findIndex((n) => n.name === 'Greeting');
    const imageIdx = nodes.findIndex((n) => n.name === 'Hero photo');
    expect(rootIdx).toBeLessThan(textIdx);
    expect(rootIdx).toBeLessThan(imageIdx);
  });

  it('sets parentId on children to the frame id', () => {
    const { nodes, rootIds } = convertWebLayers(sampleTree);
    expect(byName(nodes, 'Greeting').parentId).toBe(rootIds[0]);
    expect(byName(nodes, 'Hero photo').parentId).toBe(rootIds[0]);
  });

  it('carries the white solid fill on the frame', () => {
    const { nodes } = convertWebLayers(sampleTree);
    const fills = byName(nodes, 'Root frame').components.fills?.fills ?? [];
    expect(fills).toHaveLength(1);
    expect(fills[0].paint).toEqual({ type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } });
  });

  it('resolves the image asset src onto the image node', () => {
    const { nodes } = convertWebLayers(sampleTree);
    expect(byName(nodes, 'Hero photo').components.image?.src).toBe(SAMPLE_ASSET_DATA_URL);
  });

  it('carries a text component with the captured characters on the text node', () => {
    const { nodes } = convertWebLayers(sampleTree);
    const text = byName(nodes, 'Greeting').components.text;
    expect(text).toBeDefined();
    const doc = text!.doc;
    expect(doc).toBeInstanceOf(Y.XmlFragment);
    // Round-trip the fragment to plain text to verify the run survived.
    expect(doc.toString()).toContain('Hello world');
  });

  it('applies transform, opacity and corner radius from the layer node', () => {
    const { nodes } = convertWebLayers(sampleTree);
    const image = byName(nodes, 'Hero photo');
    expect(image.components.transform).toMatchObject({ x: 16, y: 80, width: 200, height: 150, rotation: 0 });
    expect(image.components.cornerRadius?.cornerRadius).toBe(8);
    expect(image.components.appearance.opacity).toBe(1);
  });

  it('maps an svg root to a path node (best-effort v1) and warns about the loss', () => {
    const svgTree: WebImportLayerTree = {
      root: {
        kind: 'svg',
        name: 'Logo',
        rect: { x: 0, y: 0, width: 24, height: 24 },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        svg: '<svg></svg>',
      },
      assets: [],
    };
    const { nodes, rootIds, warnings } = convertWebLayers(svgTree);
    expect(rootIds).toHaveLength(1);
    const root = nodes.find((n) => n.id === rootIds[0]);
    expect(root?.type).toBe('path');
    expect(root?.components.path).toBeDefined();
    expect(warnings).toContain('SVG content not imported for "Logo"');
  });

  it('emits no warnings for the clean fixture tree', () => {
    const { warnings } = convertWebLayers(sampleTree);
    expect(warnings).toEqual([]);
  });

  it('promotes a rect with an image fill to an image node carrying the resolved src', () => {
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
    const { nodes, rootIds, warnings } = convertWebLayers(tree);
    const root = nodes.find((n) => n.id === rootIds[0]);
    expect(root?.type).toBe('image');
    expect(root?.components.image?.src).toBe(SAMPLE_ASSET_DATA_URL);
    expect(root?.components.image?.fit).toBe('cover');
    expect(warnings).toEqual([]);
  });

  it('keeps a frame with an image fill AND children as a frame, preserving its children', () => {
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
    const { nodes, rootIds } = convertWebLayers(tree);
    const root = nodes.find((n) => n.id === rootIds[0]);
    // Container kept as a frame so the children survive (mirrors the existing
    // import converters — no rect/image-with-children model in the engine).
    expect(root?.type).toBe('frame');
    const child = byName(nodes, 'Caption');
    expect(child.type).toBe('text');
    expect(child.parentId).toBe(rootIds[0]);
  });

  it('warns when a frame with an image fill drops its background image (children kept)', () => {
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
    const { warnings } = convertWebLayers(tree);
    expect(warnings).toContain('Background image not imported for "Hero section"');
  });

  it('keeps a text node with a background image as text (never a malformed image+text node)', () => {
    const tree: WebImportLayerTree = {
      root: {
        kind: 'text',
        name: 'Hero heading',
        rect: { x: 0, y: 0, width: 200, height: 40 },
        opacity: 1,
        fills: [{ type: 'image', assetId: SAMPLE_ASSET_ID }],
        cornerRadius: 0,
        text: { characters: 'Hello world', fontSize: 32, fontFamily: 'Inter', color: { r: 0, g: 0, b: 0, a: 1 } },
      },
      assets: [{ id: SAMPLE_ASSET_ID, dataUrl: SAMPLE_ASSET_DATA_URL }],
    };
    const { nodes, rootIds, warnings } = convertWebLayers(tree);
    const root = nodes.find((n) => n.id === rootIds[0]);
    // A CSS background-image must NOT promote a text layer to an `image` node:
    // that would leave the node carrying BOTH an image and a text component.
    expect(root?.type).toBe('text');
    expect(root?.components.text).toBeDefined();
    expect(root?.components.image).toBeUndefined();
    // The dropped background image is surfaced, not silent.
    expect(warnings).toContain('Background image not imported for "Hero heading"');
  });

  it('flattens an ellipse with a background image to a rectangular image node and warns about the lost shape', () => {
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
    const { nodes, rootIds, warnings } = convertWebLayers(tree);
    const root = nodes.find((n) => n.id === rootIds[0]);
    expect(root?.type).toBe('image');
    expect(root?.components.image?.src).toBe(SAMPLE_ASSET_DATA_URL);
    expect(warnings).toContain('Ellipse background image imported as a rectangle for "Avatar"');
  });

  it('warns and skips the src when an image node references a missing asset', () => {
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
    const { nodes, rootIds, warnings } = convertWebLayers(tree);
    const root = nodes.find((n) => n.id === rootIds[0]);
    expect(root?.type).toBe('image');
    expect(root?.components.image?.src).toBeFalsy();
    expect(warnings).toContain('Image asset missing for "Broken photo"');
  });

  it('warns and skips the src when an image-fill node references a missing asset', () => {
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
    const { nodes, rootIds, warnings } = convertWebLayers(tree);
    const root = nodes.find((n) => n.id === rootIds[0]);
    expect(root?.components.image?.src).toBeFalsy();
    expect(warnings).toContain('Image asset missing for "Broken background"');
  });
});
