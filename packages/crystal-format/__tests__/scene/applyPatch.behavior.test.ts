import { afterEach, describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { diff } from '../../src/diff/diff';
import { withNode } from '../../src/model/document';
import type { CrystalDocument, CrystalNode } from '../../src/model/types';
import { applyPatch } from '../../src/scene/applyPatch';
import { fromWorkspace } from '../../src/scene/fromWorkspace';

let doc: WorkspaceDoc;
afterEach(async () => {
  await doc?.destroy();
});

const node = (
  id: string,
  pageId: string,
  parentId: string | null,
  type: CrystalNode['type'] = 'rect',
  extra: Record<string, unknown> = {},
): CrystalNode => ({
  id,
  type,
  pageId,
  parentId,
  attrs: { name: id, x: 0, y: 0, w: 10, h: 10, ...extra },
  text: null,
});

async function open(
  id: string,
): Promise<{ page: string; model: CrystalDocument }> {
  doc = await WorkspaceTesting.open({ workspaceId: id });
  const page = doc.getPages()[0]!.id;
  return { page, model: fromWorkspace(doc) };
}

describe('applyPatch with behavior', () => {
  it('writes, updates and removes behavior in the workspace through applyPatch', async () => {
    const { page, model } = await open('ap-behavior-1');
    const entry = {
      id: 'e',
      kind: 'press',
      title: 'Tap',
      enabled: true,
      js: '(el)=>{}',
    };
    const withBehavior = withNode(
      model,
      node('r', page, null, 'rect', { behavior: [entry] }),
    );
    expect(
      (await applyPatch(doc, diff(model, withBehavior), { label: 't' }))
        .rejected,
    ).toEqual([]);
    const graph = doc.getPage(page)!.sceneGraph;
    expect(graph.getNode('r')?.components.behavior).toEqual({
      entries: [entry],
    });
    const edited = withNode(
      fromWorkspace(doc),
      node('r', page, null, 'rect', {
        behavior: [{ ...entry, enabled: false }],
      }),
    );
    expect(
      (await applyPatch(doc, diff(fromWorkspace(doc), edited), { label: 't' }))
        .rejected,
    ).toEqual([]);
    expect(graph.getNode('r')?.components.behavior?.entries[0]?.enabled).toBe(
      false,
    );
    const cleared = withNode(fromWorkspace(doc), node('r', page, null));
    expect(
      (await applyPatch(doc, diff(fromWorkspace(doc), cleared), { label: 't' }))
        .rejected,
    ).toEqual([]);
    expect(graph.getNode('r')?.components.behavior).toBeUndefined();
  });

  it('normalizes behavior={[]} to absent: an add creates no component and a set removes it', async () => {
    const { page } = await open('ap-behavior-empty');
    const added = await applyPatch(
      doc,
      [
        {
          op: 'add',
          node: node('r', page, null, 'rect', { behavior: [] }),
          index: 0,
        },
      ],
      { label: 't' },
    );
    expect(added.rejected).toEqual([]);
    const graph = doc.getPage(page)!.sceneGraph;
    expect(graph.getNode('r')?.components.behavior).toBeUndefined();
    expect(fromWorkspace(doc).nodes.get('r')?.attrs).not.toHaveProperty(
      'behavior',
    );

    const entry = { id: 'e', kind: 'hover', title: 'Lift', enabled: true };
    await applyPatch(
      doc,
      [{ op: 'set', id: 'r', attrs: { behavior: [entry] }, unset: [] }],
      { label: 't' },
    );
    expect(graph.getNode('r')?.components.behavior).toEqual({
      entries: [entry],
    });
    const cleared = await applyPatch(
      doc,
      [{ op: 'set', id: 'r', attrs: { behavior: [] }, unset: [] }],
      { label: 't' },
    );
    expect(cleared.rejected).toEqual([]);
    expect(graph.getNode('r')?.components.behavior).toBeUndefined();
  });

  it('rejects behavior on a slice as invalid attrs', async () => {
    const { page, model } = await open('ap-behavior-2');
    const target = withNode(
      model,
      node('s', page, null, 'slice', {
        behavior: [{ id: 'e', kind: 'hover', title: '', enabled: true }],
      }),
    );
    const result = await applyPatch(doc, diff(model, target), { label: 't' });
    expect(result.rejected.map((r) => r.reason)).toEqual(['invalid-attrs']);
  });
});
