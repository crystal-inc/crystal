import { describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { finalizeSourceImport } from '@repo/workspace/operations';
import { convertFigmaTreeToSourceIR } from '@/features/figma-import/convertToSourceIR';
import { computeImageHash } from '@/features/plugin-host/core/ports/imageHash';
import type { FigmaTreeNode } from '@/features/figma-import/buildTree';
import { treeNode } from './_fixtures';

/**
 * The raw bytes an image PAINT resolves to (via `zipImages`). Starts with the
 * PNG magic so the converter's `detectMime` tags it `image/png`.
 */
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
/** The figma image-paint content hash + its hex string (the zipImages key). */
const IMG_HASH_BYTES = new Uint8Array([1, 2, 3]);
const IMG_HASH_HEX = '010203';

/** A RECTANGLE with an image fill → converts to an engine `image` node. */
function imageRect(name: string): FigmaTreeNode {
  return treeNode('RECTANGLE', name, {
    size: { x: 100, y: 100 },
    fillPaints: [{ type: 'IMAGE', image: { hash: IMG_HASH_BYTES } }] as never,
  });
}
/** A CANVAS (figma page) wrapping some children. */
function canvas(name: string, children: FigmaTreeNode[]): FigmaTreeNode {
  return treeNode('CANVAS', name, {}, children);
}
/** The zip-image registry the image paint resolves against (hex hash → bytes). */
const zipImages = (): Map<string, Uint8Array> => new Map([[IMG_HASH_HEX, PNG_BYTES]]);

describe('convertFigmaTreeToSourceIR', () => {
  it('produces one IR page per figma canvas, named after the canvas', () => {
    const ir = convertFigmaTreeToSourceIR(
      [canvas('Page A', [imageRect('Hero')]), canvas('Page B', [treeNode('RECTANGLE', 'Box')])],
      [],
      zipImages(),
      new Map(),
    );

    expect(ir.pages).toHaveLength(2);
    expect(ir.pages[0]!.meta.name).toBe('Page A');
    expect(ir.pages[1]!.meta.name).toBe('Page B');
  });

  it('stages each image node bytes content-addressed + records the hash ref', () => {
    const ir = convertFigmaTreeToSourceIR([canvas('Page', [imageRect('Hero')])], [], zipImages(), new Map());
    const page = ir.pages[0]!;

    const imageNode = page.nodes.find((n) => n.type === 'image');
    expect(imageNode).toBeDefined();

    const expectedHash = computeImageHash(PNG_BYTES);
    // The bytes live once in the content-addressed asset store...
    expect(ir.assets.has(expectedHash)).toBe(true);
    expect(ir.assets.get(expectedHash)).toEqual(PNG_BYTES);
    // ...and the image NODE references them via imageNodeAssets.
    expect(page.imageNodeAssets.get(imageNode!.id)).toBe(expectedHash);
    // The data-URL stays on the node as the transitional render channel (decision b).
    expect(imageNode!.components.image?.src).toMatch(/^data:image\/png;base64,/);
  });

  it('emits each page nodes parents-first (IR invariant)', () => {
    const ir = convertFigmaTreeToSourceIR(
      [canvas('Page', [treeNode('FRAME', 'Parent', { size: { x: 200, y: 200 } }, [treeNode('RECTANGLE', 'Child')])])],
      [],
      new Map(),
      new Map(),
    );
    const nodes = ir.pages[0]!.nodes;
    const parentIdx = nodes.findIndex((n) => n.name === 'Parent');
    const childIdx = nodes.findIndex((n) => n.name === 'Child');
    expect(parentIdx).toBeGreaterThanOrEqual(0);
    expect(childIdx).toBeGreaterThan(parentIdx);
  });

  it('dedups byte-identical images across canvases to ONE asset entry', () => {
    const ir = convertFigmaTreeToSourceIR(
      [canvas('A', [imageRect('Hero A')]), canvas('B', [imageRect('Hero B')])],
      [],
      zipImages(),
      new Map(),
    );

    expect(ir.assets.size).toBe(1);
    const hashes = ir.pages.flatMap((p) => [...p.imageNodeAssets.values()]);
    expect(hashes).toHaveLength(2);
    expect(new Set(hashes).size).toBe(1);
  });

  it('carries figma import warnings onto ir.warnings (unified shape)', () => {
    // A CONNECTOR has no engine equivalent → a 'Layer type' warning.
    const ir = convertFigmaTreeToSourceIR(
      [canvas('Page', [treeNode('CONNECTOR', 'Arrow')])],
      [],
      new Map(),
      new Map(),
    );

    expect(ir.warnings.length).toBeGreaterThan(0);
    for (const w of ir.warnings) {
      expect(typeof w.feature).toBe('string');
      expect(w.feature.length).toBeGreaterThan(0);
      expect(typeof w.reason).toBe('string');
    }
    expect(ir.warnings.some((w) => w.feature === 'Layer type')).toBe(true);
  });
});

describe('figma import → finalizeSourceImport', () => {
  it('finalizes a multi-canvas IR into N doc pages with the image staged by hash', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'figma-finalize-multi' });
    const ir = convertFigmaTreeToSourceIR(
      [canvas('Home', [imageRect('Hero')]), canvas('About', [treeNode('RECTANGLE', 'Box')])],
      [],
      zipImages(),
      new Map(),
    );

    await finalizeSourceImport(doc, ir, { label: 'Import Figma file' });

    expect(doc.getPages()).toHaveLength(2);

    const expectedHash = computeImageHash(PNG_BYTES);
    expect(doc.getImage(expectedHash)).toEqual(PNG_BYTES);

    const imageNode = ir.pages[0]!.nodes.find((n) => n.type === 'image')!;
    expect(doc.getPages()[0]!.sceneGraph.getNode(imageNode.id)).toBeDefined();
  });

  it('stages two identical figma images as ONE registry entry (dedup) and inserts as ONE atomic', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'figma-finalize-dedup' });
    const ir = convertFigmaTreeToSourceIR(
      [canvas('A', [imageRect('Hero A')]), canvas('B', [imageRect('Hero B')])],
      [],
      zipImages(),
      new Map(),
    );

    const spy = vi.spyOn(doc, 'addImage');
    await finalizeSourceImport(doc, ir, { label: 'Import Figma file' });

    // Two identical images collapse to a single yImages registry entry.
    expect(spy).toHaveBeenCalledTimes(1);
    const expectedHash = computeImageHash(PNG_BYTES);
    expect(doc.getImage(expectedHash)).toEqual(PNG_BYTES);

    const imgA = ir.pages[0]!.nodes.find((n) => n.type === 'image')!;
    const imgB = ir.pages[1]!.nodes.find((n) => n.type === 'image')!;
    expect(doc.getPages()[0]!.sceneGraph.getNode(imgA.id)).toBeDefined();
    expect(doc.getPages()[1]!.sceneGraph.getNode(imgB.id)).toBeDefined();

    // A SINGLE undo reverts every inserted node across BOTH pages (one atomic).
    doc.undo.undo();
    expect(doc.getPages()[0]!.sceneGraph.getNode(imgA.id)).toBeUndefined();
    expect(doc.getPages()[1]!.sceneGraph.getNode(imgB.id)).toBeUndefined();
  });
});
