import { afterEach, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { diff } from '../../src/diff/diff';
import {
  holdsOnlyPages,
  rebaseOntoFreshDocument,
} from '../../src/diff/rebaseOntoFreshDocument';
import { emptyDocument } from '../../src/model/document';
import { parse } from '../../src/text/parse';
import { fromWorkspace } from '../../src/scene/fromWorkspace';
import { print } from '../../src/text/print';

const docs: WorkspaceDoc[] = [];
afterEach(async () => {
  await Promise.all(docs.splice(0).map((doc) => doc.destroy()));
});

it("a new workspace's document holds only pages, so the rebase equals diffing against it", async () => {
  const source = await WorkspaceTesting.open({ workspaceId: 'rebase-source' });
  const doc = await WorkspaceTesting.open({ workspaceId: 'rebase-fresh' });
  docs.push(source, doc);
  source.addPage('Notes');
  await source.atomic('seed', () => {
    const graph = source.getPages()[0]!.sceneGraph;
    const frame = { ...createTestNode('frame'), id: 'card', name: 'Card' };
    graph.addNode(frame, null);
    graph.addNode(
      { ...createTestNode('rect'), id: 'swatch', parentId: 'card' },
      'card',
    );
  });
  const parsed = parse(print(fromWorkspace(source)), { mode: 'strict' });
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
  const fresh = fromWorkspace(doc);
  expect(fresh.pages.length).toBeGreaterThan(0);
  expect(
    rebaseOntoFreshDocument(diff(emptyDocument(), parsed.doc), fresh),
  ).toStrictEqual(diff(fresh, parsed.doc));
});

it('refuses a document holding more than pages', () => {
  expect(holdsOnlyPages(emptyDocument())).toBe(true);
  expect(holdsOnlyPages({ ...emptyDocument(), baseFontSize: 12 })).toBe(false);
  expect(() =>
    rebaseOntoFreshDocument([], { ...emptyDocument(), baseFontSize: 12 }),
  ).toThrow(/more than pages/);
});
