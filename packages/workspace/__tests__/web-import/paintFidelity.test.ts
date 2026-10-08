import { describe, expect, it } from 'vitest';
import { WebImportLayerTreeSchema } from '@repo/api-contracts';
import { convertWebLayersToSourceIR } from '../../src/web-import/convertToSourceIR';
import {
  sampleTree,
  SAMPLE_ASSET_ID,
  SAMPLE_ASSET_DATA_URL,
} from '../../src/web-import/testing';
import { WorkspaceTesting } from '../../src/testing';
import { finalizeSourceImport } from '../../src/operations';

const gradient = {
  type: 'linear-gradient',
  angle: 0,
  stops: [
    { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
    { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
  ],
};

describe('web paint fidelity through source IR', () => {
  it('applies the same captured paints, blur and clipping to editable SVG roots', async () => {
    const tree = WebImportLayerTreeSchema.parse({
      root: {
        kind: 'svg',
        name: 'Styled icon',
        rect: { x: 0, y: 0, width: 80, height: 40 },
        svg: '<svg width="80" height="40"><rect width="80" height="40" fill="red"/></svg>',
        fills: [gradient],
        effects: [{ type: 'layer-blur', blur: 3 }],
        clipsContent: true,
      },
    });
    const ir = await convertWebLayersToSourceIR(tree);
    const root = ir.pages[0]!.nodes[0]!;
    expect(root.components.fills?.fills[0]?.paint.type).toBe('linear-gradient');
    expect(root.components.effects?.effects[0]).toMatchObject({
      type: 'blur',
      radius: 6,
    });
    expect(root.components.children?.clipContent).toBe(true);
  });

  it('reports unavailable source font substitution once per family', async () => {
    const text =
      sampleTree.root.kind === 'frame'
        ? sampleTree.root.children[0]!
        : sampleTree.root;
    if (text.kind !== 'text') throw new Error('Text fixture missing');
    const tree = {
      ...sampleTree,
      root: {
        ...sampleTree.root,
        kind: 'frame' as const,
        children: [
          { ...text, text: { ...text.text, fontFamily: 'Custom Site Font' } },
          { ...text, text: { ...text.text, fontFamily: 'Custom Site Font' } },
        ],
      },
    };
    const ir = await convertWebLayersToSourceIR(tree, {
      resolveFontFamily: () => 'Inter',
    });
    expect(ir.warnings.filter((w) => w.feature === 'Font')).toHaveLength(1);
    expect(ir.warnings[0]?.reason).toContain('Custom Site Font');
  });

  it('preserves layered background images and gradients on an editable frame and stages its bytes', async () => {
    const tree = WebImportLayerTreeSchema.parse({
      ...sampleTree,
      root: {
        ...sampleTree.root,
        fills: [
          { type: 'image', assetId: SAMPLE_ASSET_ID, scaleMode: 'fit' },
          gradient,
        ],
      },
    });
    const ir = await convertWebLayersToSourceIR(tree);
    const root = ir.pages[0]!.nodes[0]!;
    expect(root.type).toBe('frame');
    expect(root.components.fills?.fills).toHaveLength(2);
    expect(root.components.fills?.fills[0]?.paint).toMatchObject({
      type: 'image',
      scaleMode: 'fit',
    });
    expect(root.components.fills?.fills[1]?.paint).toMatchObject({
      type: 'linear-gradient',
      angle: 0,
    });
    expect(ir.assets.size).toBe(1);
    expect(ir.warnings).toEqual([]);
    const doc = await WorkspaceTesting.open({ workspaceId: 'paint-fidelity' });
    try {
      await finalizeSourceImport(doc, ir, { label: 'Import web page' });
      const paint = root.components.fills!.fills[0]!.paint;
      if (paint.type !== 'image') throw new Error('Expected image paint');
      expect(doc.getImage(paint.imageHash)?.byteLength).toBeGreaterThan(0);
    } finally {
      doc.destroy();
    }
  });

  it('keeps an ellipse background clipped to the ellipse instead of promoting it to a rectangle', async () => {
    const tree = WebImportLayerTreeSchema.parse({
      root: {
        kind: 'ellipse',
        name: 'Avatar',
        rect: { x: 0, y: 0, width: 80, height: 80 },
        fills: [{ type: 'image', assetId: SAMPLE_ASSET_ID }],
      },
      assets: [{ id: SAMPLE_ASSET_ID, dataUrl: SAMPLE_ASSET_DATA_URL }],
    });
    const ir = await convertWebLayersToSourceIR(tree);
    expect(ir.pages[0]!.nodes[0]!.type).toBe('ellipse');
    expect(ir.pages[0]!.nodes[0]!.components.fills?.fills[0]?.paint.type).toBe(
      'image',
    );
    expect(ir.warnings).toEqual([]);
  });

  it('preserves object-fit and rotation metadata', async () => {
    const tree = WebImportLayerTreeSchema.parse({
      root: {
        kind: 'image',
        name: 'Logo',
        rect: { x: 3, y: 7, width: 80, height: 40 },
        assetId: SAMPLE_ASSET_ID,
        imageFit: 'contain',
        rotation: 12,
      },
      assets: [{ id: SAMPLE_ASSET_ID, dataUrl: SAMPLE_ASSET_DATA_URL }],
    });
    const ir = await convertWebLayersToSourceIR(tree);
    const node = ir.pages[0]!.nodes[0]!;
    expect(node.components.image?.fit).toBe('contain');
    expect(node.components.transform?.rotation).toBe(12);
  });
});
