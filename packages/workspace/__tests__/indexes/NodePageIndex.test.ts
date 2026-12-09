import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { createNode } from '@repo/engine/nodes';
import type { WorkspaceDoc } from '../../src/design-document/WorkspaceDoc';
import { WorkspaceTesting } from '../../src/testing';

const docs: WorkspaceDoc[] = [];
afterEach(async () => {
  await Promise.all(docs.splice(0).map((doc) => doc.destroy()));
});

async function open(backend: 'yjs' | 'compact' = 'yjs'): Promise<WorkspaceDoc> {
  const doc =
    backend === 'compact'
      ? await WorkspaceTesting.openCompact({
          workspaceId: `node-pages-${docs.length}`,
        })
      : await WorkspaceTesting.open({
          workspaceId: `node-pages-${docs.length}`,
          backend,
        });
  docs.push(doc);
  return doc;
}

function rect(id: string) {
  const node = createNode('rect', { transform: { width: 10, height: 10 } });
  node.id = id;
  return node;
}

async function add(
  doc: WorkspaceDoc,
  pageId: string,
  id: string,
  parentId?: string,
) {
  await doc.atomic('add', () =>
    doc.getPage(pageId)!.sceneGraph.addNode(rect(id), parentId),
  );
}

describe('NodePageIndex', () => {
  it('scans pages once, then answers from the index', async () => {
    const doc = await open();
    const pageIds = [doc.getPages()[0]!.id];
    for (let i = 1; i < 100; i++) pageIds.push(doc.addPage(`P${i}`));
    for (const [i, pageId] of pageIds.entries())
      await add(doc, pageId, `n${i}`);
    const scans = doc
      .getPages()
      .map((page) => vi.spyOn(page.sceneGraph, 'getAllNodes'));
    const lookup = doc.createNodePageLookup();
    for (const [i, pageId] of pageIds.entries())
      expect(lookup(`n${i}`)).toEqual([pageId]);
    expect(lookup('absent')).toEqual([]);
    expect(scans.reduce((sum, scan) => sum + scan.mock.calls.length, 0)).toBe(
      100,
    );
    await add(doc, pageIds[3]!, 'late');
    expect(doc.createNodePageLookup()('late')).toEqual([pageIds[3]]);
    expect(scans.reduce((sum, scan) => sum + scan.mock.calls.length, 0)).toBe(
      100,
    );
  });

  it('follows removal, cross-page moves, undo and redo', async () => {
    const doc = await open();
    const a = doc.getPages()[0]!.id;
    const b = doc.addPage('B');
    await add(doc, a, 'parent');
    await add(doc, a, 'child', 'parent');
    const lookup = doc.createNodePageLookup();
    expect(lookup('child')).toEqual([a]);
    await doc.atomic('move', () =>
      doc
        .getPage(b)!
        .sceneGraph.transferSubtreeFrom(
          doc.getPage(a)!.sceneGraph,
          'parent',
          null,
          0,
        ),
    );
    expect(lookup('parent')).toEqual([b]);
    expect(lookup('child')).toEqual([b]);
    doc.undo.undo();
    expect(lookup('child')).toEqual([a]);
    doc.undo.redo();
    expect(lookup('child')).toEqual([b]);
    await doc.atomic('remove', () =>
      doc.getPage(b)!.sceneGraph.removeNode('parent'),
    );
    expect(lookup('parent')).toEqual([]);
    expect(lookup('child')).toEqual([]);
  });

  it('indexes duplicated nodes and mounts added graphs until their pages are removed', async () => {
    const doc = await open();
    const a = doc.getPages()[0]!.id;
    await add(doc, a, 'n');
    const lookup = doc.createNodePageLookup();
    expect(lookup('n')).toEqual([a]);
    const copy = doc.duplicatePage(a);
    const copied = [...doc.getPage(copy)!.sceneGraph.getAllNodes().keys()];
    expect(copied).toHaveLength(1);
    expect(lookup(copied[0]!)).toEqual([copy]);
    doc.removePage(copy);
    expect(lookup(copied[0]!)).toEqual([]);
    expect(lookup('n')).toEqual([a]);

    const mounted = doc.addPage('Mounted');
    const graph = doc.getPage(mounted)!.sceneGraph;
    expect(doc.getPageBySceneGraph(graph)?.id).toBe(mounted);
    const pages = vi.spyOn(doc, 'getPages');
    try {
      expect(doc.getPageBySceneGraph(graph)?.id).toBe(mounted);
      expect(pages).not.toHaveBeenCalled();
    } finally {
      pages.mockRestore();
    }
    doc.removePage(mounted);
    expect(doc.getPageBySceneGraph(graph)).toBeUndefined();
  });

  it('answers repeated ids in page order', async () => {
    const doc = await open();
    const a = doc.getPages()[0]!.id;
    const b = doc.addPage('B');
    const lookup = doc.createNodePageLookup();
    expect(lookup('dup')).toEqual([]);
    await add(doc, b, 'dup');
    await add(doc, a, 'dup');
    expect(lookup('dup')).toEqual([a, b]);
    doc.reorderPages([b, a]);
    expect(lookup('dup')).toEqual([b, a]);
    await doc.atomic('remove', () =>
      doc.getPage(b)!.sceneGraph.removeNode('dup'),
    );
    expect(lookup('dup')).toEqual([a]);
  });

  it('orders duplicate owners by their live group placement inside a graph batch', async () => {
    const doc = await open();
    const root = doc.getPages()[0]!;
    const member = doc.addPage('Group member');
    const group = doc.addPageGroup('Group', 'blue', [member]);
    await add(doc, root.id, 'duplicate');
    await add(doc, member, 'duplicate');
    const lookup = doc.createNodePageLookup();
    expect(lookup('duplicate')).toEqual([root.id, member]);

    root.sceneGraph.batchUpdate(() => {
      root.sceneGraph.updateNode('duplicate', { name: 'Edited' });
      expect(lookup('duplicate')).toEqual([root.id, member]);
      doc.movePageGroup(group, { before: root.id });
      expect(lookup('duplicate')).toEqual([member, root.id]);
    });
    expect(lookup('duplicate')).toEqual([member, root.id]);
  });

  it('reads additions, removals and duplicate owners inside the current batch', async () => {
    const doc = await open();
    const a = doc.getPages()[0]!;
    const b = doc.getPage(doc.addPage('B'))!;
    await add(doc, b.id, 'duplicate');
    const lookup = doc.createNodePageLookup();
    expect(lookup('duplicate')).toEqual([b.id]);
    a.sceneGraph.batchUpdate(() => {
      a.sceneGraph.addNode(rect('duplicate'));
      expect(lookup('duplicate')).toEqual([a.id, b.id]);
      doc.reorderPages([b.id, a.id]);
      expect(lookup('duplicate')).toEqual([b.id, a.id]);
      b.sceneGraph.removeNode('duplicate');
      expect(lookup('duplicate')).toEqual([a.id]);
    });
    expect(lookup('duplicate')).toEqual([a.id]);
  });

  it('follows received updates', async () => {
    const local = await open();
    const seed = Y.encodeStateAsUpdate(local.ydoc);
    const remote = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'node-pages-remote' },
      seed,
    );
    docs.push(remote);
    const lookup = local.createNodePageLookup();
    expect(lookup('r')).toEqual([]);
    const pageId = remote.getPages()[0]!.id;
    const vector = Y.encodeStateVector(remote.ydoc);
    await add(remote, pageId, 'r');
    Y.applyUpdate(
      local.ydoc,
      Y.encodeStateAsUpdate(remote.ydoc, vector),
      Symbol('remote'),
    );
    expect(lookup('r')).toEqual([pageId]);
  });

  it('answers like the compact store for unique ids', async () => {
    for (const backend of ['yjs', 'compact'] as const) {
      const doc = await open(backend);
      const a = doc.getPages()[0]!.id;
      const b = doc.addPage('B');
      await add(doc, a, 'x');
      await add(doc, b, 'y', undefined);
      await add(doc, b, 'z', 'y');
      const lookup = doc.createNodePageLookup();
      expect([lookup('x'), lookup('z'), lookup('absent')], backend).toEqual([
        [a],
        [b],
        [],
      ]);
      await doc.atomic('move', () =>
        doc
          .getPage(a)!
          .sceneGraph.transferSubtreeFrom(
            doc.getPage(b)!.sceneGraph,
            'y',
            null,
            0,
          ),
      );
      expect(lookup('z'), backend).toEqual([a]);
      await doc.atomic('remove subtree', () => {
        doc.getPage(a)!.sceneGraph.removeNode('y');
        expect(lookup('z'), backend).toEqual([]);
      });
      expect(lookup('y'), backend).toEqual([]);
      doc.removePage(a);
      expect(lookup('x'), backend).toEqual([]);
    }
  });
});
