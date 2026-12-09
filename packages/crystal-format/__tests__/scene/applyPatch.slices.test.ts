import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { diff } from '../../src/diff/diff';
import { documentEquals, withNode } from '../../src/model/document';
import type { CrystalDocument } from '../../src/model/types';
import { applyPatch } from '../../src/scene/applyPatch';
import { fromWorkspace } from '../../src/scene/fromWorkspace';

let doc: WorkspaceDoc;
afterEach(async () => {
  await doc?.destroy();
});

/** Rows of rects under frames, on the workspace's first page. */
function rows(base: CrystalDocument, pageId: string): CrystalDocument {
  let target = base;
  for (let r = 0; r < 10; r += 1) {
    const rowId = `row-${r}`;
    target = withNode(target, {
      id: rowId,
      type: 'frame',
      pageId,
      parentId: null,
      attrs: { name: rowId, x: 0, y: r * 40, w: 400, h: 40 },
      text: null,
    });
    for (let c = 0; c < 10; c += 1) {
      const id = `cell-${r}-${c}`;
      target = withNode(target, {
        id,
        type: 'rect',
        pageId,
        parentId: rowId,
        attrs: { name: id, x: c * 40, y: 0, w: 30, h: 30 },
        text: null,
      });
    }
  }
  return target;
}

describe('applyPatch in slices', () => {
  it('yields between slices and still lands as one undo step', async () => {
    doc = await WorkspaceTesting.open({
      workspaceId: `ap-slices-${crypto.randomUUID()}`,
    });
    const base = fromWorkspace(doc);
    const target = rows(base, doc.getPages()[0]!.id);
    const yields = vi.fn(async () => {});
    const result = await applyPatch(doc, diff(base, target), {
      label: 'Import',
      slices: { budgetMs: 0, yield: yields },
    });
    expect(result.rejected).toEqual([]);
    expect(result.createdRootIds).toHaveLength(10);
    expect(fromWorkspace(doc).nodes.size).toBe(110);
    // One op per slice at a zero budget: a yield between each, and one before resolving.
    expect(yields.mock.calls.length).toBeGreaterThanOrEqual(110);
    expect(doc.undo.peekUndoLabel()).toBe('Import');
    await doc.undo.undoAsync();
    expect(documentEquals(fromWorkspace(doc), base)).toBe(true);
  });

  it('writes a run of adds as one transaction per slice', async () => {
    doc = await WorkspaceTesting.open({
      workspaceId: `ap-slices-${crypto.randomUUID()}`,
    });
    const base = fromWorkspace(doc);
    const graph = doc.getPages()[0]!.sceneGraph;
    const batches = vi.spyOn(graph, 'batchUpdate');
    await applyPatch(doc, diff(base, rows(base, doc.getPages()[0]!.id)), {
      label: 'Import',
    });
    expect(batches).toHaveBeenCalledTimes(1);
  });
});
