import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import type { ProgramDefinition } from '@repo/paint';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { applyPatch } from '../../src/scene/applyPatch';
import {
  fromWorkspace,
  fromWorkspaceRenderScope,
} from '../../src/scene/fromWorkspace';
import type { CrystalNode } from '../../src/model/types';

let doc: WorkspaceDoc;
afterEach(async () => {
  await doc?.destroy();
});

const rect = (
  id: string,
  pageId: string,
  parentId: string | null,
  type: 'rect' | 'frame' = 'rect',
): CrystalNode => ({
  id,
  type,
  pageId,
  parentId,
  attrs: { name: id, x: 0, y: 0, w: 10, h: 10 },
  text: null,
});

describe('node page lookup consumers', () => {
  it('projects a render scope with work proportional to the scope, not the page count', async () => {
    doc = await WorkspaceTesting.open({
      workspaceId: 'scope-work',
      backend: 'yjs',
    });
    const pageIds = [doc.getPages()[0]!.id];
    for (let i = 1; i < 100; i++) pageIds.push(doc.addPage(`P${i}`));
    await doc.atomic('seed', () => {
      for (const [i, pageId] of pageIds.entries())
        doc
          .getPage(pageId)!
          .sceneGraph.addNode({ ...createTestNode('rect'), id: `n${i}` }, null);
    });
    fromWorkspaceRenderScope(doc, { rootIds: ['n0'] }); // builds the index once
    const reads = doc
      .getPages()
      .map((page) => vi.spyOn(page.sceneGraph, 'getNode'));
    const scoped = fromWorkspaceRenderScope(doc, { rootIds: ['n99'] });
    expect(scoped.nodes.get('n99')?.pageId).toBe(pageIds[99]);
    expect(
      reads.reduce((sum, read) => sum + read.mock.calls.length, 0),
    ).toBeLessThanOrEqual(2);
  });

  it('locates an insertion made by its caller in the same unpublished Yjs batch', async () => {
    doc = await WorkspaceTesting.open({
      workspaceId: 'outer-batch',
      backend: 'yjs',
    });
    const graph = doc.getPages()[0]!.sceneGraph;
    expect(doc.createNodePageLookup()('new')).toEqual([]);
    const result = await doc.atomic('Add and position', () => {
      let positioning!: ReturnType<typeof applyPatch>;
      graph.batchUpdate(() => {
        graph.addNode({ ...createTestNode('rect'), id: 'new' }, null);
        positioning = applyPatch(
          doc,
          [{ op: 'set', id: 'new', attrs: { x: 37 }, unset: [] }],
          { label: 'Position' },
        );
      });
      return positioning;
    });
    expect(result.rejected).toEqual([]);
    expect(graph.getNode('new')?.components.transform.x).toBe(37);
  });

  it('locates nodes this patch placed earlier, across pages, inside its transaction', async () => {
    doc = await WorkspaceTesting.open({
      workspaceId: 'locate-overlay',
      backend: 'yjs',
    });
    const a = doc.getPages()[0]!.id;
    const b = doc.addPage('B');
    const result = await applyPatch(
      doc,
      [
        { op: 'add', node: rect('frame', a, null, 'frame'), index: 0 },
        { op: 'add', node: rect('child', a, 'frame'), index: 0 },
        { op: 'set', id: 'child', attrs: { x: 5 }, unset: [] },
        { op: 'move', id: 'frame', pageId: b, parentId: null, index: 0 },
        { op: 'set', id: 'child', attrs: { y: 7 }, unset: [] },
        { op: 'add', node: rect('child', b, null), index: 0 },
      ],
      { label: 'Patch' },
    );
    expect(result.rejected.map((rejection) => rejection.reason)).toEqual([
      'id-collision',
    ]);
    const child = fromWorkspace(doc).nodes.get('child');
    expect([child?.pageId, child?.attrs.x, child?.attrs.y]).toEqual([b, 5, 7]);
    expect(doc.createNodePageLookup()('child')).toEqual([b]);
  });

  it('edits a settled descendant after transferring its ancestor in the same compact patch', async () => {
    doc = await WorkspaceTesting.open({
      workspaceId: 'compact-subtree-patch',
      backend: 'compact',
    });
    const source = doc.getPages()[0]!;
    const target = doc.getPage(doc.addPage('Target'))!;
    await applyPatch(
      doc,
      [
        { op: 'add', node: rect('frame', source.id, null, 'frame'), index: 0 },
        { op: 'add', node: rect('child', source.id, 'frame'), index: 0 },
      ],
      { label: 'Seed' },
    );
    const result = await applyPatch(
      doc,
      [
        {
          op: 'move',
          id: 'frame',
          pageId: target.id,
          parentId: null,
          index: 0,
        },
        { op: 'set', id: 'child', attrs: { name: 'Moved child' }, unset: [] },
      ],
      { label: 'Move and rename' },
    );
    expect(result.rejected).toEqual([]);
    expect(source.sceneGraph.getNode('child')).toBeUndefined();
    expect(target.sceneGraph.getNode('child')).toMatchObject({
      name: 'Moved child',
      parentId: 'frame',
    });
    doc.undo.undo();
    expect(source.sceneGraph.getNode('child')).toMatchObject({
      name: 'child',
      parentId: 'frame',
    });
    expect(target.sceneGraph.getNode('child')).toBeUndefined();
  });

  it('canonicalizes the program registry once per committed change', async () => {
    doc = await WorkspaceTesting.open({
      workspaceId: 'program-memo',
      backend: 'yjs',
    });
    const program = (name: string): ProgramDefinition => ({
      id: 'p',
      name,
      role: 'fill',
      source: 'half4 main(float2 p) { return half4(1); }',
      inputs: [],
    });
    doc.programs.upsert(program('A'));
    const list = vi.spyOn(doc.programs, 'list');
    expect(fromWorkspace(doc).programs?.get('p')?.name).toBe('A');
    fromWorkspace(doc);
    expect(list).toHaveBeenCalledTimes(1);
    doc.programs.upsert(program('B'));
    expect(fromWorkspace(doc).programs?.get('p')?.name).toBe('B');
    expect(list).toHaveBeenCalledTimes(2);
  });
});
