import { afterEach, expect, it, vi } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { createWorkspaceNodePageLookup, type WorkspaceDoc } from '../../src';
import { WorkspaceTesting } from '../../src/testing';

let doc: WorkspaceDoc;
afterEach(async () => { await doc?.destroy(); });

it('uses the backing Compact index through an older hosted view', async () => {
  doc = await WorkspaceTesting.open({ workspaceId: 'legacy-compact-lookup', backend: 'compact' });
  const first = doc.getPages()[0]!;
  const second = doc.getPage(doc.addPage('Second'))!;
  first.sceneGraph.addNode({ ...createTestNode('rect'), id: 'target' }, null);
  const view = { document: doc.compactDocument!, getPage: (id: string) => doc.getPage(id), getPages: vi.fn(() => doc.getPages()) };
  const owners = createWorkspaceNodePageLookup(view, 'all');
  expect(owners('target')).toEqual([first.id]);
  await doc.atomic('Transfer', () => second.sceneGraph.transferSubtreeFrom(first.sceneGraph, 'target', null, 0));
  expect(owners('target')).toEqual([second.id]);
  expect(owners('absent')).toEqual([]);
  expect(view.getPages).not.toHaveBeenCalled();

  // Older factories could still return the last placement after deletion.
  vi.spyOn(view.document, 'createNodePageLookup').mockReturnValue(() => second.id);
  const oldPlacement = createWorkspaceNodePageLookup(view, 'first');
  expect(oldPlacement('absent')).toEqual([]);
  doc.removePage(second.id);
  expect(oldPlacement('target')).toEqual([]);
});

it('keeps the hosted view authoritative over which nodes are visible', async () => {
  doc = await WorkspaceTesting.open({ workspaceId: 'limited-view', backend: 'compact' });
  const first = doc.getPages()[0]!;
  const hidden = doc.getPage(doc.addPage('Excluded'))!;
  hidden.sceneGraph.addNode({ ...createTestNode('rect'), id: 'hidden' }, null);
  const view = {
    document: doc.compactDocument!,
    getPage: (id: string) => id === first.id ? first : undefined,
    getPages: () => [first],
  };
  expect(createWorkspaceNodePageLookup(view, 'all')('hidden')).toEqual([]);
});

it('reads the visible page when the backing document predates the index', async () => {
  doc = await WorkspaceTesting.open({ workspaceId: 'unindexed-compact-view', backend: 'compact' });
  const page = doc.getPages()[0]!;
  page.sceneGraph.addNode({ ...createTestNode('rect'), id: 'target' }, null);
  const view = { document: doc.compactDocument!, getPages: vi.fn(() => [page]) };
  Object.defineProperty(view.document, 'createNodePageLookup', { value: undefined });
  expect(createWorkspaceNodePageLookup(view, 'first')('target')).toEqual([page.id]);
  expect(view.getPages).toHaveBeenCalledOnce();
});

it('stops a graph-only edit at its first owner and checks every owner for projection', async () => {
  doc = await WorkspaceTesting.open({ workspaceId: 'graph-view-lookup', backend: 'yjs' });
  const first = doc.getPages()[0]!;
  const second = doc.getPage(doc.addPage('Second'))!;
  for (const page of [first, second]) page.sceneGraph.addNode({ ...createTestNode('rect'), id: 'duplicate' }, null);
  const laterRead = vi.spyOn(second.sceneGraph, 'getNode');
  const view = { getPages: () => doc.getPages() };
  expect(createWorkspaceNodePageLookup(view, 'first')('duplicate')).toEqual([first.id]);
  expect(laterRead).not.toHaveBeenCalled();
  expect(createWorkspaceNodePageLookup(view, 'all')('duplicate')).toEqual([first.id, second.id]);
  expect(laterRead).toHaveBeenCalledTimes(1);
});
