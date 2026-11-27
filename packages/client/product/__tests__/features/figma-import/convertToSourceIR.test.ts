import { validateSourceIR } from '@repo/engine/import';
import { textFragmentToPmJson } from '@repo/engine/nodes';
import { describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { finalizeSourceImport } from '@repo/workspace/operations';
import { convertFigmaTreeToSourceIR } from '@/features/figma-import/convertToSourceIR';
import { computeImageHash } from '@repo/shared';
import {
  canonicalizeFlexState,
  createAuthoredFlexState,
  resolveFlexLayout,
} from '@repo/engine/layout';
import {
  createDefaultGeometryStages,
  projectSceneGeometry,
  type GeometryProjectionEnvironment,
} from '@repo/renderer/geometry-projection';
import type { FigmaTreeNode } from '@/features/figma-import/buildTree';
import { buildTree } from '@/features/figma-import/buildTree';
import { parseFigFile } from '@/features/figma-import/parseFigFile';
import { treeNode } from './_fixtures';
import { currentLayoutFigFile } from './_currentLayoutFigFile';

/**
 * The raw bytes an image PAINT resolves to (via `zipImages`). Starts with the
 * PNG magic so the converter's `detectMime` tags it `image/png`.
 */
const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3,
]);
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
const zipImages = (): Map<string, Uint8Array> =>
  new Map([[IMG_HASH_HEX, PNG_BYTES]]);

const geometryEnvironment: GeometryProjectionEnvironment = {
  createMeasureContext: () => ({
    font: '',
    measureText: (text) => ({ width: text.length * 10 }),
  }),
  resolveFontCoverageFallback: (runs) => [...runs],
  segmentGraphemes: (text) => Array.from(text, (_, index) => index),
  resolveAutoLayoutBaseline: () => undefined,
  compareCodeUnits: (left, right) => (left < right ? -1 : left > right ? 1 : 0),
  createStages: createDefaultGeometryStages,
};


describe('convertFigmaTreeToSourceIR', () => {
  it('produces one IR page per figma canvas, named after the canvas', () => {
    const ir = convertFigmaTreeToSourceIR(
      [
        canvas('Page A', [imageRect('Hero')]),
        canvas('Page B', [treeNode('RECTANGLE', 'Box')]),
      ],
      [],
      zipImages(),
      new Map(),
    );

    expect(ir.pages).toHaveLength(2);
    expect(ir.pages[0]!.meta.name).toBe('Page A');
    expect(ir.pages[1]!.meta.name).toBe('Page B');
  });

  it('stages each image node bytes content-addressed + records the hash ref', () => {
    const ir = convertFigmaTreeToSourceIR(
      [canvas('Page', [imageRect('Hero')])],
      [],
      zipImages(),
      new Map(),
    );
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
    expect(imageNode!.components.image?.src).toMatch(
      /^data:image\/png;base64,/,
    );
  });

  it('emits each page nodes parents-first (IR invariant)', () => {
    const ir = convertFigmaTreeToSourceIR(
      [
        canvas('Page', [
          treeNode('FRAME', 'Parent', { size: { x: 200, y: 200 } }, [
            treeNode('RECTANGLE', 'Child'),
          ]),
        ]),
      ],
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
  it('[AL-E2E-IMPORT-001] parses current .fig wrap fields through commit and geometry projection', async () => {
    const parsed = await parseFigFile(currentLayoutFigFile());
    const parsedFrame = parsed.nodeChanges.find(
      (node) => node.name === 'Wrapped frame',
    );
    expect(parsedFrame).toMatchObject({
      borderStrokeWeightsIndependent: true,
      borderTopWeight: 2,
      borderRightWeight: 4,
      borderBottomWeight: 6,
      borderLeftWeight: 8,
    });
    const root = buildTree(parsed.nodeChanges);
    const canvases = root.children.filter((node) => node.type === 'CANVAS');
    const ir = convertFigmaTreeToSourceIR(
      canvases,
      parsed.blobs,
      parsed.zipImages,
      new Map(),
    );
    const frame = ir.pages[0]!.nodes.find(
      (node) => node.name === 'Wrapped frame',
    )!;
    const children = ir.pages[0]!.nodes.filter(
      (node) => node.parentId === frame.id,
    );

    expect(frame.components.children?.flexLayout).toMatchObject({
      direction: 'horizontal',
      wrap: true,
      alignment: { horizontal: 'start', vertical: 'baseline' },
      distribution: { mode: 'between', gap: 10 },
      counterAxis: { mode: 'auto', gap: 12 },
      padding: { top: 6, right: 6, bottom: 6, left: 6 },
      stacking: 'first-on-top',
      strokesIncludedInLayout: true,
    });
    expect(ir.warnings).toEqual([]);
    expect(children[0]?.components.layoutChild?.bounds).toEqual({
      horizontal: { min: 12, max: 60 },
      vertical: { min: 3, max: 40 },
    });

    const doc = await WorkspaceTesting.open({
      workspaceId: 'figma-current-binary-wrap-fixture',
    });
    await finalizeSourceImport(doc, ir, { label: 'Import Figma file' });
    const graph = doc.getPages()[0]!.sceneGraph;
    expect(graph.getNode(frame.id)?.components.children?.flexLayout).toEqual(
      frame.components.children?.flexLayout,
    );
    expect(
      projectSceneGeometry(graph, {
        environment: geometryEnvironment,
        allowedNodeIds: [frame.id, ...children.map((child) => child.id)],
        maxPasses: 8,
      }).patches,
    ).toEqual([]);
  });

  it('keeps a current-like fixture authored, resolved, reported, and rendered identically after commit', async () => {
    const first = treeNode('RECTANGLE', 'First', {
      size: { x: 20, y: 20 },
      transform: { m00: 1, m01: 0, m02: 20, m10: 0, m11: 1, m12: 0 },
    });
    const second = treeNode('RECTANGLE', 'Second', {
      size: { x: 20, y: 20 },
      transform: { m00: 1, m01: 0, m02: 60, m10: 0, m11: 1, m12: 0 },
    });
    const frame = treeNode(
      'FRAME',
      'Current Evenly',
      {
        size: { x: 100, y: 20 },
        transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
        stackMode: 'HORIZONTAL',
        stackPrimaryAlignItems: 'SPACE_EVENLY',
        stackPrimarySizing: 'FIXED',
        stackCounterSizing: 'FIXED',
      },
      [first, second],
    );
    const ir = convertFigmaTreeToSourceIR(
      [canvas('Current', [frame])],
      [],
      new Map(),
      new Map(),
    );
    const importedFrame = ir.pages[0]!.nodes.find(
      (node) => node.name === 'Current Evenly',
    )!;
    const children = ir.pages[0]!.nodes.filter(
      (node) => node.parentId === importedFrame.id,
    );

    expect(importedFrame.components.children?.flexLayout).toMatchObject({
      direction: 'horizontal',
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
      distribution: { mode: 'evenly', gap: 0 },
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
    });
    expect(ir.warnings).toEqual([]);

    const authored = createAuthoredFlexState(importedFrame, children, {
      surface: 'fig-current',
      revision: 'stackPrimaryAlignItems',
    })!;
    const resolved = resolveFlexLayout(canonicalizeFlexState(authored).state);
    expect(resolved.items.get(children[0]!.id)).toMatchObject({
      x: 20,
      width: 20,
    });
    expect(resolved.items.get(children[1]!.id)).toMatchObject({
      x: 60,
      width: 20,
    });

    const doc = await WorkspaceTesting.open({
      workspaceId: 'figma-current-layout-fixture',
    });
    await finalizeSourceImport(doc, ir, { label: 'Import Figma file' });
    const graph = doc.getPages()[0]!.sceneGraph;
    expect(
      graph.getNode(importedFrame.id)?.components.children?.flexLayout,
    ).toEqual(importedFrame.components.children?.flexLayout);
    expect(
      projectSceneGeometry(graph, {
        environment: geometryEnvironment,
        allowedNodeIds: [
          importedFrame.id,
          ...children.map((child) => child.id),
        ],
        maxPasses: 8,
      }).patches,
    ).toEqual([]);
  });

  it('finalizes a multi-canvas IR into N doc pages with the image staged by hash', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'figma-finalize-multi',
    });
    const ir = convertFigmaTreeToSourceIR(
      [
        canvas('Home', [imageRect('Hero')]),
        canvas('About', [treeNode('RECTANGLE', 'Box')]),
      ],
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
    const doc = await WorkspaceTesting.open({
      workspaceId: 'figma-finalize-dedup',
    });
    const ir = convertFigmaTreeToSourceIR(
      [canvas('A', [imageRect('Hero A')]), canvas('B', [imageRect('Hero B')])],
      [],
      zipImages(),
      new Map(),
    );

    const expectedHash = computeImageHash(PNG_BYTES);
    const spy = vi.spyOn(doc, 'stageBinaryResourcesForAtomic');
    await finalizeSourceImport(doc, ir, { label: 'Import Figma file' });

    // Two identical images collapse to a single yImages registry entry.
    expect(spy).toHaveBeenCalledExactlyOnceWith({
      fonts: [],
      images: [{ id: expectedHash, bytes: PNG_BYTES }],
    });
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


it('stages text image Fills as shared assets and preserves editable text', () => {
  const text = treeNode('TEXT', 'Image text', {
    size: { x: 100, y: 30 },
    textData: { characters: 'Photo' },
    fillPaints: [{ type: 'IMAGE', image: { hash: IMG_HASH_BYTES } }],
  });
  const ir = convertFigmaTreeToSourceIR([canvas('Paint', [text])], [], zipImages(), new Map());
  const imported = ir.pages[0]!.nodes[0]!;
  const hash = computeImageHash(PNG_BYTES);
  expect(imported.type).toBe('text');
  expect(imported.components.fills?.fills).toMatchObject([{ paint: { type: 'image', imageHash: hash } }]);
  expect(ir.assets.get(hash)).toEqual(PNG_BYTES);
  expect(validateSourceIR(ir)).toEqual({ ok: true });
  expect(textFragmentToPmJson(imported.components.text!.doc).content[0]!.content![0]!.text).toBe('Photo');
});
