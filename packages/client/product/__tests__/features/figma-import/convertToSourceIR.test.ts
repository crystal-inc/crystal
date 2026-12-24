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
  it('emits ordered pages, shares image bytes and reports skipped layers across canvases', () => {
    const zip = zipImages();
    const read = vi.spyOn(zip, 'get');
    const ir = convertFigmaTreeToSourceIR(
      [
        canvas('Page A', [
          treeNode('FRAME', 'Parent', { size: { x: 200, y: 200 } }, [
            treeNode('RECTANGLE', 'Child'),
          ]),
          imageRect('Hero A'),
        ]),
        canvas('Page B', [
          treeNode('RECTANGLE', 'Box'),
          imageRect('Hero B'),
          treeNode('CONNECTOR', 'Arrow'),
        ]),
      ],
      [],
      zip,
      new Map(),
    );

    expect(read).toHaveBeenCalledTimes(1);
    expect(ir.pages.map((page) => page.meta.name)).toEqual([
      'Page A',
      'Page B',
    ]);
    const [pageA, pageB] = ir.pages;
    const parentIndex = pageA!.nodes.findIndex(
      (node) => node.name === 'Parent',
    );
    const childIndex = pageA!.nodes.findIndex((node) => node.name === 'Child');
    expect(parentIndex).toBeGreaterThanOrEqual(0);
    expect(childIndex).toBeGreaterThan(parentIndex);
    expect(pageA!.nodes[childIndex]!.parentId).toBe(
      pageA!.nodes[parentIndex]!.id,
    );
    expect(pageB!.nodes.map((node) => node.name)).toContain('Box');

    const hash = computeImageHash(PNG_BYTES);
    expect(ir.assets.size).toBe(1);
    expect(ir.assets.get(hash)).toEqual(PNG_BYTES);
    for (const [page, name] of [
      [pageA!, 'Hero A'],
      [pageB!, 'Hero B'],
    ] as const) {
      const imageNode = page.nodes.find((node) => node.name === name)!;
      expect(imageNode.type, name).toBe('image');
      expect(imageNode.components.image?.src, name).toBe(hash);
      expect([...page.imageNodeAssets], name).toEqual([[imageNode.id, hash]]);
    }

    expect(ir.warnings).toEqual([
      {
        feature: 'Layer type',
        reason: expect.stringMatching(/Arrow.*CONNECTOR/),
      },
    ]);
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
  const ir = convertFigmaTreeToSourceIR(
    [canvas('Paint', [text])],
    [],
    zipImages(),
    new Map(),
  );
  const imported = ir.pages[0]!.nodes[0]!;
  const hash = computeImageHash(PNG_BYTES);
  expect(imported.type).toBe('text');
  expect(imported.components.fills?.fills).toMatchObject([
    { paint: { type: 'image', imageHash: hash } },
  ]);
  expect(ir.assets.get(hash)).toEqual(PNG_BYTES);
  expect(validateSourceIR(ir)).toEqual({ ok: true });
  expect(
    textFragmentToPmJson(imported.components.text!.doc).content[0]!.content![0]!
      .text,
  ).toBe('Photo');
});
