import { afterEach, expect, it, vi } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { createCompactNodePageLookup, type WorkspaceDoc } from '../../src';
import { WorkspaceTesting } from '../../src/testing';

let doc: WorkspaceDoc;
afterEach(async () => {
  await doc?.destroy();
});

it('adapts the live compact owner throughout a subtree move and deletion without opening other pages', async () => {
  doc = await WorkspaceTesting.open({
    workspaceId: 'compact-ownership',
    backend: 'compact',
  });
  const first = doc.getPages()[0]!;
  const second = doc.getPage(doc.addPage('Second'))!;
  first.sceneGraph.addNode({ ...createTestNode('frame'), id: 'frame' }, null);
  first.sceneGraph.addNode({ ...createTestNode('rect'), id: 'child' }, 'frame');
  const compact = doc.compactDocument!;
  const owners = createCompactNodePageLookup(compact);
  const getPages = vi.spyOn(doc, 'getPages');
  expect(owners('child')).toEqual([first.id]);
  await doc.atomic('Transfer', () => {
    second.sceneGraph.transferSubtreeFrom(first.sceneGraph, 'frame', null, 0);
    expect(owners('child')).toEqual([second.id]);
    second.sceneGraph.removeNode('frame');
    expect(owners('child')).toEqual([]);
  });
  expect(owners('child')).toEqual([]);
  expect(getPages).not.toHaveBeenCalled();
});
