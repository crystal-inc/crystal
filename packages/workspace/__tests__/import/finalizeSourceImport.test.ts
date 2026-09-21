import { describe, expect, it, vi } from 'vitest';
import { createNode, type BaseNode } from '@repo/engine/nodes';
import type { SourceImportIR } from '@repo/engine/import';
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

function rectNode(id: string): BaseNode {
  const node = createNode('rect', {
    transform: { x: 0, y: 0, width: 120, height: 90, rotation: 0 },
  });
  node.id = id;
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
  it('stages the asset by hash + inserts the referencing node', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'finalize-valid' });
    const page = doc.getPages()[0]!;

    const result = await finalizeSourceImport(doc, validIR(), {
      label: 'Import',
    });

    expect(doc.getImage(HASH)).toEqual(BYTES);
    expect(page.sceneGraph.getNode('img-1')).toBeDefined();
    expect(result.rootIdsByPage.get(page.id)).toEqual(['img-1']);
    expect(result.warnings).toEqual([]);
  });

  it('inserts the whole forest as ONE undo step (single undo reverts every node)', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'finalize-undo' });
    const page = doc.getPages()[0]!;

    await finalizeSourceImport(doc, validIR(['img-1', 'img-2'], HASH), {
      label: 'Import',
    });
    expect(page.sceneGraph.getNode('img-1')).toBeDefined();
    expect(page.sceneGraph.getNode('img-2')).toBeDefined();

    // A SINGLE undo reverts the entire node insert (not one step per node).
    doc.undo.undo();

    expect(page.sceneGraph.getNode('img-1')).toBeUndefined();
    expect(page.sceneGraph.getNode('img-2')).toBeUndefined();
    // The staged image is content-addressed and NOT undo-scoped (the doc's
    // `yImages` registry is outside the UndoManager scope by design), so its
    // bytes survive the undo — a harmless dedup-forever orphan.
    expect(doc.getImage(HASH)).toEqual(BYTES);
  });

  it('commits every imported page as one undo step', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'finalize-multi-page-undo',
    });
    doc.undo.manager.captureTimeout = 0;
    const input: SourceImportIR = {
      pages: [
        {
          meta: { name: 'First' },
          nodes: [rectNode('first-node')],
          rootIds: ['first-node'],
          imageNodeAssets: new Map(),
        },
        {
          meta: { name: 'Second' },
          nodes: [rectNode('second-node')],
          rootIds: ['second-node'],
          imageNodeAssets: new Map(),
        },
      ],
      assets: new Map(),
      warnings: [],
    };

    await finalizeSourceImport(doc, input, { label: 'Import' });
    const [firstPage, secondPage] = doc.getPages();
    expect(doc.undo.undoStackLength).toBe(1);

    doc.undo.undo();

    expect(firstPage?.sceneGraph.getNode('first-node')).toBeUndefined();
    expect(secondPage?.sceneGraph.getNode('second-node')).toBeUndefined();
  });

  it('stages a shared asset hash exactly once for two referencing nodes (dedup)', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'finalize-dedup' });
    const page = doc.getPages()[0]!;

    const spy = vi.spyOn(doc, 'addImage');
    await finalizeSourceImport(doc, validIR(['img-1', 'img-2'], HASH), {
      label: 'Import',
    });

    expect(spy).toHaveBeenCalledTimes(1);
    expect(doc.getImage(HASH)).toEqual(BYTES);
    expect(page.sceneGraph.getNode('img-1')).toBeDefined();
    expect(page.sceneGraph.getNode('img-2')).toBeDefined();
  });

  it('skips staging an asset hash already present in the registry (dedup)', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'finalize-dedup-present',
    });

    const original = new Uint8Array([9, 9, 9]);
    doc.addImage(HASH, original);

    const spy = vi.spyOn(doc, 'addImage');
    await finalizeSourceImport(doc, validIR(['img-1'], HASH), {
      label: 'Import',
    });

    expect(spy).not.toHaveBeenCalled();
    // The pre-existing bytes are untouched — finalize never overwrote them.
    expect(doc.getImage(HASH)).toEqual(original);
  });

  it('rejects an invalid IR with a typed error and writes NOTHING', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'finalize-invalid',
    });
    const page = doc.getPages()[0]!;
    const nodesBefore = page.sceneGraph.getAllNodes().size;

    // Dangling root — `rootIds` names a node that isn't in the page.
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

  it('imports a page containing 10,000 elements', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'finalize-10k-elements',
    });
    const page = doc.getPages()[0]!;
    const template = rectNode('template');
    const nodes = Array.from({ length: 10_000 }, (_, index) => ({
      ...template,
      id: `node-${index}`,
    }));
    const input: SourceImportIR = {
      pages: [
        {
          meta: { name: 'Large page' },
          nodes,
          rootIds: nodes.map((node) => node.id),
          imageNodeAssets: new Map(),
        },
      ],
      assets: new Map(),
      warnings: [],
    };

    await finalizeSourceImport(doc, input, { label: 'Import' });

    expect(page.sceneGraph.getAllNodes().size).toBe(10_000);
    expect(page.sceneGraph.getNode('node-0')).toBeDefined();
    expect(page.sceneGraph.getNode('node-9999')).toBeDefined();
    expect(doc.undo.undoStackLength).toBe(1);

    doc.undo.undo();
    expect(page.sceneGraph.getAllNodes().size).toBe(0);

    doc.undo.redo();
    expect(page.sceneGraph.getAllNodes().size).toBe(10_000);
  }, 15_000);
});
