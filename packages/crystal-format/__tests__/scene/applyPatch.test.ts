import { afterEach, describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { diff } from '../../src/diff/diff';
import { childrenOf, documentEquals, emptyDocument, withNode } from '../../src/model/document';
import type { CrystalDocument, CrystalNode } from '../../src/model/types';
import { applyPatch } from '../../src/scene/applyPatch';
import { fromWorkspace } from '../../src/scene/fromWorkspace';
import { parse } from '../../src/text/parse';

let doc: WorkspaceDoc;
afterEach(async () => {
  await doc?.destroy();
});

const node = (id: string, pageId: string, parentId: string | null, type: CrystalNode['type'] = 'rect', extra: Record<string, unknown> = {}): CrystalNode => ({
  id,
  type,
  pageId,
  parentId,
  attrs: { name: id, x: 0, y: 0, w: 10, h: 10, ...extra },
  text: null,
});

async function open(id: string): Promise<{ page: string; model: CrystalDocument }> {
  doc = await WorkspaceTesting.open({ workspaceId: id });
  const page = doc.getPages()[0]!.id;
  return { page, model: fromWorkspace(doc) };
}

describe('applyPatch', () => {
  it('applies a diff so that fromWorkspace matches the target, including pages and tokens', async () => {
    const { model } = await open('ap-1');
    let target: CrystalDocument = {
      ...emptyDocument(),
      pages: [
        { id: 'home', name: 'Home' },
        { id: 'two', name: 'Two' },
      ],
      tokenSets: [{ id: 'core', name: 'Core', status: 'enabled', tokens: [{ path: 'color.brand', type: 'color', value: { type: 'color', source: '#5b6cff' } }] }],
    };
    target = withNode(target, node('f1', 'home', null, 'frame', { fill: '#0b1020' }));
    target = withNode(target, node('a', 'home', 'f1'));
    target = withNode(target, node('t', 'two', null, 'text'));
    target = {
      ...target,
      nodes: new Map(target.nodes).set('t', {
        ...target.nodes.get('t')!,
        text: parse('<Text id="t" x={0} y={0} w={1} h={1}>Hi <b>there</b></Text>', { mode: 'lenient', fragment: { pageId: 'two', parentId: null } }).doc.nodes.get('t')!.text,
      }),
    };
    const result = await applyPatch(doc, diff(model, target), { label: 'Import' });
    expect(result.rejected).toEqual([]);
    expect(documentEquals(fromWorkspace(doc), target)).toBe(true);
    expect(doc.undo.peekUndoLabel()).toBe('Import');
  });

  it('rejects an add the parent cannot accept, and every add beneath it, leaving the rest applied', async () => {
    const { page, model } = await open('ap-2');
    let target = withNode(model, node('frame', page, null, 'frame'));
    target = withNode(target, node('sec', page, 'frame', 'section'));
    target = withNode(target, node('inner', page, 'sec'));
    target = withNode(target, node('ok', page, null));
    const result = await applyPatch(doc, diff(model, target), { label: 'Add' });
    expect(result.rejected.map((r) => [r.id, r.reason])).toEqual([
      ['sec', 'cannot-accept-child'],
      ['inner', 'missing-parent'],
    ]);
    const after = fromWorkspace(doc);
    expect(childrenOf(after, `page:${page}`)).toEqual(['frame', 'ok']);
    expect(after.nodes.has('sec')).toBe(false);
  });

  it("enforces agent ownership per page root and extends it with roots the agent creates", async () => {
    const { page, model } = await open('ap-3');
    let seeded = withNode(model, node('user', page, null, 'frame'));
    seeded = withNode(seeded, node('mine', page, null, 'frame'));
    await applyPatch(doc, diff(model, seeded), { label: 'seed' });
    const base = fromWorkspace(doc);
    let target = withNode(base, node('u1', page, 'user')); // inside the user's frame → rejected
    target = withNode(target, node('m1', page, 'mine')); // inside the owned frame → ok
    target = withNode(target, node('new', page, null, 'frame')); // new root → ok, becomes owned
    target = withNode(target, node('n1', page, 'new')); // inside the new root → ok
    const result = await applyPatch(doc, diff(base, target), { label: 'agent', authority: { kind: 'agent', ownedRoots: new Set(['mine']) } });
    expect(result.rejected.map((r) => [r.id, r.reason])).toEqual([['u1', 'not-owned']]);
    expect(result.createdRootIds).toEqual(['new']);
    const after = fromWorkspace(doc);
    expect(after.nodes.has('u1')).toBe(false);
    expect(after.nodes.has('m1')).toBe(true);
    expect(childrenOf(after, 'node:new')).toEqual(['n1']);
  });

  it('clamps out-of-range indices and moves a subtree across pages', async () => {
    const { page, model } = await open('ap-4');
    let target: CrystalDocument = { ...model, pages: [...model.pages, { id: 'two', name: 'Two' }] };
    target = withNode(target, node('f', page, null, 'frame'));
    target = withNode(target, node('c', page, 'f'));
    await applyPatch(doc, diff(model, target), { label: 'seed' });
    const base = fromWorkspace(doc);
    const result = await applyPatch(
      doc,
      [
        { op: 'move', id: 'f', pageId: 'two', parentId: null, index: 42 },
        { op: 'reorder', pageId: 'two', parentId: 'f', order: ['ghost', 'c'] },
      ],
      { label: 'move' },
    );
    expect(result.rejected).toEqual([]);
    const after = fromWorkspace(doc);
    expect(childrenOf(after, `page:${page}`)).toEqual([]);
    expect(childrenOf(after, 'page:two')).toEqual(['f']);
    expect(after.nodes.get('c')).toMatchObject({ pageId: 'two', parentId: 'f' });
    expect(base.nodes.get('c')?.attrs).toEqual(after.nodes.get('c')?.attrs);
  });

  it('writes only the components whose attributes changed', async () => {
    const { page, model } = await open('ap-5');
    const seeded = withNode(model, node('r', page, null, 'rect', { fill: '#ff0000' }));
    await applyPatch(doc, diff(model, seeded), { label: 'seed' });
    const graph = doc.getPages()[0]!.sceneGraph;
    const before = graph.getNode('r')!;
    await applyPatch(doc, [{ op: 'set', id: 'r', attrs: { x: 5 }, unset: [] }], { label: 'nudge' });
    const after = graph.getNode('r')!;
    expect(after.components.transform.x).toBe(5);
    expect(after.components.fills).toBe(before.components.fills); // untouched slot keeps its reference (structural sharing)
  });

  it('rejects an add whose page does not exist, an add with a colliding id, and a set on a missing node', async () => {
    const { model } = await open('ap-6');
    const result = await applyPatch(
      doc,
      [
        { op: 'add', node: node('orphan', 'nope', null), index: 0 },
        { op: 'set', id: 'ghost', attrs: { x: 1 }, unset: [] },
      ],
      { label: 'bad' },
    );
    expect(result.rejected.map((r) => [r.id, r.reason])).toEqual([
      ['orphan', 'missing-page'],
      ['ghost', 'missing-node'],
    ]);
    expect(fromWorkspace(doc).nodes.has('orphan')).toBe(false);
    void model;
  });

  it('rejects an add whose id already exists and reports invalid attrs', async () => {
    const { page, model } = await open('ap-7');
    const seeded = withNode(model, node('dup', page, null));
    await applyPatch(doc, diff(model, seeded), { label: 'seed' });
    const result = await applyPatch(
      doc,
      [
        { op: 'add', node: node('dup', page, null), index: 0 },
        { op: 'set', id: 'dup', attrs: { w: -5 }, unset: [] },
      ],
      { label: 'bad' },
    );
    expect(result.rejected.map((r) => [r.id, r.reason])).toEqual([
      ['dup', 'id-collision'],
      ['dup', 'invalid-attrs'],
    ]);
  });

  it('rejects a page removal by an agent, and reports an unknown page rename', async () => {
    const { page } = await open('ap-8');
    const result = await applyPatch(doc, [{ op: 'page', action: 'remove', id: page }], { label: 'agent removes page', authority: { kind: 'agent', ownedRoots: new Set() } });
    expect(result.rejected.map((r) => [r.id, r.reason])).toEqual([[page, 'not-allowed']]);
    expect(doc.getPage(page)).toBeDefined();

    const result2 = await applyPatch(doc, [{ op: 'page', action: 'rename', id: 'nope', name: 'X' }], { label: 'rename missing' });
    expect(result2.rejected.map((r) => [r.id, r.reason])).toEqual([['nope', 'missing-page']]);
  });

  it('reports an engine error adding a token set whose name conflicts with an existing one', async () => {
    const { model } = await open('ap-9');
    void model;
    doc.tokenStore.addSet({ id: 'core', name: 'Core', tokens: {} });
    const result = await applyPatch(doc, [{ op: 'tokenSet', action: 'add', set: { id: 'other', name: 'Core', status: 'enabled', tokens: [] }, index: 0 }], { label: 'dup name' });
    expect(result.rejected).toHaveLength(1);
    expect(result.rejected[0]!.reason).toBe('engine-error');
  });

  it('reorders token sets, and reports an engine error for an incomplete permutation', async () => {
    const { model } = await open('ap-10');
    void model;
    doc.tokenStore.addSet({ id: 'a', name: 'A', tokens: {} });
    doc.tokenStore.addSet({ id: 'b', name: 'B', tokens: {} });
    const result = await applyPatch(doc, [{ op: 'tokenSet', action: 'reorder', order: ['b', 'a'] }], { label: 'reorder' });
    expect(result.rejected).toEqual([]);
    expect(doc.tokenStore.getSetOrder()).toEqual(['b', 'a']);

    const bad = await applyPatch(doc, [{ op: 'tokenSet', action: 'reorder', order: ['b'] }], { label: 'bad reorder' });
    expect(bad.rejected).toHaveLength(1);
    expect(bad.rejected[0]!.reason).toBe('engine-error');
  });
});
