import { describe, expect, it, vi } from 'vitest';
import {
  MAX_NODE_NAME_LENGTH,
  createNode,
  type BaseNode,
} from '@repo/engine/nodes';
import { SOURCE_IMPORT_LIMITS, type SourceImportIR } from '@repo/engine/import';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  finalizeSourceImport,
  SourceImportValidationError,
} from '../../src/import/finalizeSourceImport';

const BYTES = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4]);
const HASH = 'deadbeefcafef00d';

function imageNode(id: string): BaseNode {
  const node = createNode('image', {
    transform: { x: 0, y: 0, width: 120, height: 90, rotation: 0 },
    image: { src: 'data:image/png;base64,AAAA', fit: 'fill' },
  });
  node.id = id;
  node.name = 'Hero';
  node.parentId = null;
  return node;
}

/** A valid one-page IR: a single image node whose asset resolves in `assets`. */
function validIR(
  nodeIds: readonly string[] = ['img-1'],
  hash = HASH,
): SourceImportIR {
  const nodes = nodeIds.map(imageNode);
  return {
    pages: [
      {
        meta: { name: 'Imported' },
        nodes,
        rootIds: nodeIds,
        imageNodeAssets: new Map(nodeIds.map((id) => [id, hash])),
      },
    ],
    assets: new Map([[hash, BYTES]]),
    warnings: [],
  };
}

describe('finalizeSourceImport', () => {
  it('rolls back earlier image batches on cancellation and allows a retry', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'cancel-images' });
    const ir = validIR();
    const assets = new Map(ir.assets);
    for (let i = 0; i < 64; i++)
      assets.set(i.toString(16).padStart(16, '0'), BYTES);
    const plan = { ...ir, assets };
    let staged = 0;
    try {
      await expect(
        finalizeSourceImport(doc, plan, {
          label: 'Import',
          slices: {
            budgetMs: 8,
            yield: async () => {
              staged = [...assets.keys()].filter((key) =>
                doc.hasImage(key),
              ).length;
              if (staged) throw new DOMException('Cancelled', 'AbortError');
            },
          },
        }),
      ).rejects.toMatchObject({
        rolledBack: true,
        cause: { name: 'AbortError' },
      });
      expect(staged).toBeGreaterThan(0);
      expect(staged).toBeLessThan(assets.size);
      expect([...assets.keys()].some((key) => doc.hasImage(key))).toBe(false);
      expect(doc.getPages()[0]!.sceneGraph.getNode('img-1')).toBeUndefined();
      await finalizeSourceImport(doc, plan, { label: 'Retry' });
      expect([...assets.keys()].every((key) => doc.hasImage(key))).toBe(true);
      doc.undo.undo();
      expect(doc.getPages()[0]!.sceneGraph.getNode('img-1')).toBeUndefined();
    } finally {
      await doc.destroy();
    }
  });

  it('stages one shared image asset and undoes both referencing nodes together', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'finalize-shared-asset',
    });
    const page = doc.getPages()[0]!;
    const stage = vi.spyOn(doc, 'stageBinaryResourcesForAtomic');
    try {
      const result = await finalizeSourceImport(
        doc,
        validIR(['img-1', 'img-2']),
        {
          label: 'Import',
        },
      );

      expect(stage).toHaveBeenCalledExactlyOnceWith({
        fonts: [],
        images: [{ id: HASH, bytes: BYTES }],
      });
      expect(doc.getImage(HASH)).toEqual(BYTES);
      expect(page.sceneGraph.getNode('img-1')?.components.image).toEqual({
        src: HASH,
        fit: 'fill',
      });
      expect(page.sceneGraph.getNode('img-2')?.components.image).toEqual({
        src: HASH,
        fit: 'fill',
      });
      expect(result.rootIdsByPage.get(page.id)).toEqual(['img-1', 'img-2']);
      expect(result.warnings).toEqual([]);

      doc.undo.undo();

      expect(page.sceneGraph.getNode('img-1')).toBeUndefined();
      expect(page.sceneGraph.getNode('img-2')).toBeUndefined();
      // The content-addressed asset is outside document undo.
      expect(doc.getImage(HASH)).toEqual(BYTES);
    } finally {
      stage.mockRestore();
      await doc.destroy();
    }
  });

  it('writes only into the pages it is given, adding pages for the rest', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'finalize-into' });
    const touched = doc.getPages()[0]!;
    const untouched = doc.getPage(doc.addPage('Blank'))!;
    doc.renamePage(touched.id, 'My work');

    const result = await finalizeSourceImport(
      doc,
      {
        ...validIR(['img-1']),
        pages: [
          { ...validIR(['img-1']).pages[0]!, meta: { name: 'One' } },
          { ...validIR(['img-2']).pages[0]!, meta: { name: 'Two' } },
        ],
      },
      { label: 'Import', intoPages: [untouched.id] },
    );

    expect(touched.name).toBe('My work');
    expect(touched.sceneGraph.getNode('img-1')).toBeUndefined();
    expect(untouched.sceneGraph.getNode('img-1')).toBeDefined();
    expect(untouched.name).toBe('One');
    const added = doc.getPages().find((page) => page.name === 'Two')!;
    expect(added.sceneGraph.getNode('img-2')).toBeDefined();
    expect([...result.rootIdsByPage.keys()]).toEqual([untouched.id, added.id]);
  });

  it('cuts an imported layer name to the limit and counts a warning', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'finalize-long-name',
    });
    const page = doc.getPages()[0]!;
    const ir = validIR(['img-1', 'img-2']);
    const nodes = ir.pages[0]!.nodes as BaseNode[];
    nodes[0]!.name = 'n'.repeat(MAX_NODE_NAME_LENGTH + 50);

    const result = await finalizeSourceImport(doc, ir, { label: 'Import' });

    expect(page.sceneGraph.getNode('img-1')?.name).toBe(
      'n'.repeat(MAX_NODE_NAME_LENGTH),
    );
    expect(page.sceneGraph.getNode('img-2')?.name).toBe('Hero');
    expect(result.warnings).toEqual([
      expect.objectContaining({ nodeId: 'img-1', feature: 'Layer name' }),
    ]);
    await doc.destroy();
  });

  it('skips staging an asset hash already present in the registry (dedup)', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'finalize-dedup-present',
    });

    const original = new Uint8Array([9, 9, 9]);
    doc.addImage(HASH, original);

    const spy = vi.spyOn(doc, 'stageBinaryResourcesForAtomic');
    await finalizeSourceImport(doc, validIR(['img-1'], HASH), {
      label: 'Import',
    });

    expect(spy).toHaveBeenCalledWith({ fonts: [], images: [] });
    // The pre-existing bytes are untouched: finalize never overwrote them.
    expect(doc.getImage(HASH)).toEqual(original);
  });

  it('rejects an invalid IR with a typed error and writes NOTHING', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'finalize-invalid',
    });
    const page = doc.getPages()[0]!;
    const nodesBefore = page.sceneGraph.getAllNodes().size;

    // Dangling root: `rootIds` names a node that isn't in the page.
    const invalid: SourceImportIR = {
      pages: [
        {
          meta: { name: 'Bad' },
          nodes: [imageNode('img-1')],
          rootIds: ['ghost-missing'],
          imageNodeAssets: new Map([['img-1', HASH]]),
        },
      ],
      assets: new Map([[HASH, BYTES]]),
      warnings: [],
    };

    await expect(
      finalizeSourceImport(doc, invalid, { label: 'Import' }),
    ).rejects.toBeInstanceOf(SourceImportValidationError);

    // Aborted before any write: no node added, no asset staged.
    expect(page.sceneGraph.getAllNodes().size).toBe(nodesBefore);
    expect(doc.getImage(HASH)).toBeNull();
  });

  it.each([
    {
      label: 'non-finite',
      mutate: (ir: SourceImportIR) => {
        ir.pages[0]!.nodes[0]!.components.transform.x = Number.NaN;
      },
      problem: 'invalid-node',
    },
    {
      label: 'oversized geometry',
      mutate: (ir: SourceImportIR) => {
        ir.pages[0]!.nodes[0]!.components.transform.width = 1_000_000_001;
      },
      problem: 'invalid-node',
    },
    {
      label: 'partial node',
      mutate: (ir: SourceImportIR) => {
        (
          ir.pages[0]!.nodes[0] as unknown as { components: unknown }
        ).components = {};
      },
      problem: 'invalid-node',
    },
  ])(
    'rejects $label input before any graph or asset write',
    async ({ label, mutate, problem }) => {
      const doc = await WorkspaceTesting.open({
        workspaceId: `finalize-${label}`,
      });
      const page = doc.getPages()[0]!;
      const nodesBefore = page.sceneGraph.getAllNodes().size;
      const ir = validIR();
      mutate(ir);

      await expect(
        finalizeSourceImport(doc, ir, { label: 'Import' }),
      ).rejects.toMatchObject({
        problems: [expect.objectContaining({ kind: problem })],
      });
      expect(page.sceneGraph.getAllNodes().size).toBe(nodesBefore);
      expect(doc.getImage(HASH)).toBeNull();
    },
  );

  it('rejects a page above the import node budget before any write', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'finalize-node-budget',
    });
    const page = doc.getPages()[0]!;
    const nodesBefore = page.sceneGraph.getAllNodes().size;
    const node = imageNode('same-runtime-node');
    const oversizedNodeCount = SOURCE_IMPORT_LIMITS.maxNodesPerPage + 1;
    const oversized: SourceImportIR = {
      pages: [
        {
          meta: { name: 'Too large' },
          nodes: Array.from({ length: oversizedNodeCount }, (_, index) => ({
            ...node,
            id: `node-${index}`,
          })),
          rootIds: [],
          imageNodeAssets: new Map(),
        },
      ],
      assets: new Map([[HASH, BYTES]]),
      warnings: [],
    };

    await expect(
      finalizeSourceImport(doc, oversized, { label: 'Import' }),
    ).rejects.toMatchObject({
      message: expect.stringContaining(
        `This file could not be imported. Page 1 has ${oversizedNodeCount.toLocaleString('en-US')} layers`,
      ),
      problems: [
        expect.objectContaining({ kind: 'resource-limit', resource: 'nodes' }),
      ],
    });
    expect(page.sceneGraph.getAllNodes().size).toBe(nodesBefore);
    expect(doc.getImage(HASH)).toBeNull();
  });
});

it('rolls back exact font and image resources when scene insertion fails', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'source-font-rollback',
  });
  const font = {
    id: 'import-font',
    family: 'Source Font',
    weight: 400,
    italic: false,
    bytes: new Uint8Array([1, 2, 3]),
  };
  const original = {
    ...font,
    family: 'Prior Font',
    bytes: new Uint8Array([9, 9]),
  };
  doc.addFont(original);
  const before = doc.getPages()[0]!.sceneGraph.getAllNodes().size;
  const rename = vi.spyOn(doc, 'renamePage').mockImplementation(() => {
    throw new Error('forced import failure');
  });
  try {
    await expect(
      finalizeSourceImport(
        doc,
        { ...validIR(), fonts: [font, { ...font, id: 'new-import-font' }] },
        { label: 'Import' },
      ),
    ).rejects.toThrow();
    expect(doc.getFont(font.id)).toEqual(original);
    expect(doc.getFont('new-import-font')).toBeNull();
    expect(doc.getImage(HASH)).toBeNull();
    expect(doc.getPages()[0]!.sceneGraph.getAllNodes().size).toBe(before);
  } finally {
    rename.mockRestore();
    doc.destroy();
  }
});
