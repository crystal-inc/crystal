import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import type { WebImportLayerTree } from '@repo/api-contracts';
import type { BaseNode } from '@repo/engine/nodes';
import { convertWebLayers } from '@/features/web-import/convert/convertWebLayers';
import { SAMPLE_ASSET_DATA_URL, sampleTree } from './fixtures/sampleTree';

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

  it('maps an svg root to a path node (best-effort v1)', () => {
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
    const { nodes, rootIds } = convertWebLayers(svgTree);
    expect(rootIds).toHaveLength(1);
    const root = nodes.find((n) => n.id === rootIds[0]);
    expect(root?.type).toBe('path');
    expect(root?.components.path).toBeDefined();
  });
});
