import { afterEach, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createCanvasContextIndex } from '@/features/canvas-autocomplete/contextIndex';
import {
  relevantReferences,
  TOP_REFERENCES,
} from '@/features/canvas-autocomplete/catalogue/referenceRelevance';
import type { ActionSpaceInput } from '@/features/canvas-autocomplete/actionSpaceTypes';

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const stop of cleanups.splice(0).reverse()) await stop();
});
async function setup() {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  cleanups.push(() => doc.destroy());
  const page = doc.getPages()[0]!;
  const index = createCanvasContextIndex(page);
  cleanups.push(index.dispose);
  const run = (targetId: string) => {
    const input: ActionSpaceInput = {
      doc, page, entries: index.entries(), selectedIds: [targetId],
      invoked: true, history: [], protectedProperties: new Set(), dismissed: new Set(),
    };
    return relevantReferences(input, targetId, [...page.sceneGraph.getAllNodes().values()]);
  };
  return { page, run };
}

it('keeps the target’s siblings and parent on a page far larger than the limit', async () => {
  const { page, run } = await setup();
  for (let i = 0; i < 300; i++)
    page.sceneGraph.addNode({ ...createNode('rect'), id: `noise${i}`, name: `Shape ${i}` });
  page.sceneGraph.addNode({ ...createNode('frame'), id: 'list', name: 'Feature list' });
  for (let i = 0; i < 4; i++)
    page.sceneGraph.addNode({ ...createNode('rect'), id: `card${i}`, name: 'Card' }, 'list');
  page.sceneGraph.addNode({ ...createNode('rect'), id: 'target', name: 'Card' }, 'list');
  const result = run('target');
  const ids = result.nodes.map((n) => n.id);
  expect(ids).toHaveLength(TOP_REFERENCES);
  expect(ids.slice(0, 4).sort()).toEqual(['card0', 'card1', 'card2', 'card3']);
  expect(ids).toContain('list');
  expect(ids).not.toContain('target');
  expect(result.insertionSources[0]!.id).toBe('target');
  expect(result.standing('target')).toEqual({ rank: 0, sibling: false });
  expect(result.standing('card0')).toEqual({ rank: ids.indexOf('card0'), sibling: true });
  expect(result.standing('list')!.sibling).toBe(false);
  expect(result.standing('noise299')).toBeUndefined();
});

it('adds the children of the closest containers as insertion sources', async () => {
  const { page, run } = await setup();
  // Ties break by id.localeCompare — sort after 'rowA' so it still ranks in
  // the top 24 despite the noise, and its child cannot rank in on its own.
  for (let i = 0; i < 30; i++)
    page.sceneGraph.addNode({ ...createNode('frame'), id: `zz-noise${i}`, name: 'Contact row' });
  page.sceneGraph.addNode({ ...createNode('frame'), id: 'rowA', name: 'Contact row' });
  page.sceneGraph.addNode({ ...createNode('text'), id: 'rowA-name', name: 'Name' }, 'rowA');
  page.sceneGraph.addNode({ ...createNode('frame'), id: 'target', name: 'Contact row' });
  const result = run('target');
  expect(result.nodes.map((n) => n.id)).toContain('rowA');
  expect(result.nodes.map((n) => n.id)).not.toContain('rowA-name');
  expect(result.insertionSources.map((n) => n.id)).toContain('rowA-name');
  // rowA sits at the page root beside 'target', so it is itself a sibling —
  // which makes the assertion below meaningful: its child inherits rowA's
  // rank but must NOT inherit that sibling status, since a nephew of the
  // target is not a sibling of it.
  const rowAStanding = result.standing('rowA')!;
  expect(rowAStanding.sibling).toBe(true);
  expect(result.standing('rowA-name')).toEqual({
    rank: rowAStanding.rank,
    sibling: false,
  });
});
