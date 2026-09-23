import { afterEach, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createCanvasContextIndex } from '@/features/canvas-autocomplete/contextIndex';
import { proposeInsertionCandidates } from '@/features/canvas-autocomplete/insertionCandidates';
import { createInsertionPreview } from '@/features/canvas-autocomplete/insertionPreview';
import {
  applyCanvasContinuation,
  applyCanvasContinuations,
} from '@/features/canvas-autocomplete/applyContinuation';
import { compatibleSuggestions } from '@/features/canvas-autocomplete/suggestionQueue';

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function setup() {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  cleanups.push(() => doc.destroy());
  const page = doc.getPages()[0]!;
  const index = createCanvasContextIndex(page);
  cleanups.push(index.dispose);
  const add = (
    id: string,
    type: 'frame' | 'rect' | 'text' | 'group',
    parentId: string | null,
    x: number,
    y: number,
    width: number,
    height: number,
  ) => {
    page.sceneGraph.addNode(
      {
        ...createNode(type, {
          transform: { x, y, width, height, rotation: 0 },
        }),
        id,
        name: id,
      },
      parentId,
    );
  };
  const propose = (selectedId: string) =>
    proposeInsertionCandidates({
      doc,
      page,
      entries: index.entries(),
      selectedId,
      invoked: true,
      history: [],
      protectedProperties: new Set(),
      dismissed: new Set(),
    });
  return { doc, page, add, propose, index };
}

it('extends a row inside a group whose bounds grow with its children', async () => {
  const { doc, page, add, propose } = await setup();
  add('group', 'group', null, 0, 0, 224, 100);
  add('first', 'rect', 'group', 0, 0, 100, 100);
  add('second', 'rect', 'group', 124, 0, 100, 100);
  const candidate = propose('second').find((c) => c.seriesAxis === 'x');
  expect(candidate).toBeDefined();
  if (!candidate) throw new Error('No group insertion');
  expect(candidate.nodes[0]?.parentId).toBe('group');
  expect(candidate.nodes[0]?.components.transform.x).toBe(248);
  expect(
    await applyCanvasContinuation({ doc, candidate, isCurrent: () => true }),
  ).toBe(true);
  expect(page.sceneGraph.getChildIds('group')).toHaveLength(3);
  await doc.undo.undoAsync();
  expect(page.sceneGraph.getChildIds('group')).toHaveLength(2);
});

it('duplicates a populated frame with nested groups and rotated vector content beyond the old primitive limit', async () => {
  const { doc, page, add, propose } = await setup();
  add('first', 'frame', null, 0, 0, 200, 200);
  add('second', 'frame', null, 224, 0, 200, 200);
  add('nested', 'group', 'second', 10, 10, 180, 180);
  for (let index = 0; index < 30; index++)
    page.sceneGraph.addNode(
      {
        ...createNode('path', {
          transform: {
            x: index * 4,
            y: 0,
            width: 10,
            height: 10,
            rotation: 30,
          },
        }),
        id: `icon-${index}`,
      },
      'nested',
    );
  const candidate = propose('second').find((c) => c.seriesAxis === 'x');
  expect(candidate?.nodes).toHaveLength(32);
  if (!candidate) throw new Error('Missing populated frame');
  expect(
    await applyCanvasContinuation({ doc, candidate, isCurrent: () => true }),
  ).toBe(true);
  expect(page.sceneGraph.getDescendants(candidate.nodes[0]!.id)).toHaveLength(
    31,
  );
  expect(
    candidate.nodes
      .filter((node) => node.type === 'path')
      .every((node) => node.components.transform.rotation === 30),
  ).toBe(true);
});

it('previews two missing children together and commits the exact batch as one Undo', async () => {
  const { doc, page, add, propose } = await setup();
  add('reference', 'frame', null, 0, 0, 300, 240);
  add('heading', 'text', 'reference', 16, 16, 268, 32);
  add('action', 'rect', 'reference', 16, 180, 268, 32);
  add('partial', 'frame', null, 350, 0, 300, 240);
  const candidates = propose('partial').filter(
    (candidate) => !candidate.seriesAxis,
  );
  expect(candidates).toHaveLength(2);
  expect(
    compatibleSuggestions([
      ...candidates,
      { ...candidates[0]!, id: 'overlapping-alternative' },
    ]),
  ).toHaveLength(2);
  const local = new LocalScene(page.sceneGraph);
  const preview = createInsertionPreview(() => local);
  preview.sync(candidates);
  expect(local.size().ghosts).toBe(2);
  expect(preview.isAvailable()).toBe(true);
  expect(page.sceneGraph.getChildIds('partial')).toHaveLength(0);
  preview.clear();
  expect(
    await applyCanvasContinuations({
      doc,
      candidates: [candidates[0]!, { ...candidates[1]!, revision: 'stale' }],
      isCurrent: () => true,
    }),
  ).toBe(false);
  expect(page.sceneGraph.getChildIds('partial')).toHaveLength(0);
  expect(
    await applyCanvasContinuations({ doc, candidates, isCurrent: () => true }),
  ).toBe(true);
  expect(page.sceneGraph.getChildIds('partial')).toHaveLength(2);
  await doc.undo.undoAsync();
  expect(page.sceneGraph.getChildIds('partial')).toHaveLength(0);
});

it('previews a whole next card without changing the doc, commits the same tree and undoes once', async () => {
  const { doc, page, add, propose } = await setup();
  add('first', 'frame', null, 0, 0, 160, 100);
  add('second', 'frame', null, 184, 0, 200, 100);
  add('label', 'text', 'second', 16, 16, 100, 20);
  const candidate = propose('second').find(
    (c) => c.label === 'Add next column item',
  );
  if (!candidate) throw new Error('Missing insertion');
  expect(candidate.nodes).toHaveLength(2);
  expect(candidate.nodes[0]!.components.transform.x).toBe(408);
  expect(candidate.nodes[1]!.parentId).toBe(candidate.nodes[0]!.id);
  const local = new LocalScene(page.sceneGraph);
  const preview = createInsertionPreview(() => local);
  const revision = doc.getRevision();
  preview.sync(candidate);
  expect(preview.isAvailable()).toBe(true);
  expect(local.size().ghosts).toBe(2);
  expect(
    local.getEffectiveNode(candidate.nodes[0]!.id)?.components.appearance
      .opacity,
  ).toBe(0.45);
  expect(page.sceneGraph.getNode(candidate.nodes[0]!.id)).toBeUndefined();
  expect(doc.getRevision()).toBe(revision);
  preview.clear();
  expect(local.isEmpty()).toBe(true);
  expect(
    await applyCanvasContinuation({ doc, candidate, isCurrent: () => true }),
  ).toBe(true);
  expect(page.sceneGraph.getNode(candidate.nodes[1]!.id)?.parentId).toBe(
    candidate.nodes[0]!.id,
  );
  expect(
    page.sceneGraph.getNode(candidate.nodes[0]!.id)?.components.appearance
      .opacity,
  ).toBe(1);
  doc.undo.undo();
  expect(candidate.nodes.every((n) => !page.sceneGraph.getNode(n.id))).toBe(
    true,
  );
  expect(page.sceneGraph.getNode('second')).toBeDefined();
  expect(
    await applyCanvasContinuation({ doc, candidate, isCurrent: () => true }),
  ).toBe(false);
});

it('fills a partial card using a different-size reference and avoids occupied space', async () => {
  const { add, propose } = await setup();
  add('reference', 'frame', null, 0, 0, 300, 240);
  add('heading', 'text', 'reference', 16, 16, 268, 32);
  add('action', 'rect', 'reference', 16, 180, 268, 32);
  add('partial', 'frame', null, 350, 0, 400, 260);
  add('new-heading', 'text', 'partial', 16, 16, 368, 32);
  const candidate = propose('partial').find((c) => c.label === 'Add “action”');
  expect(candidate?.nodes[0]?.components.transform).toMatchObject({
    x: 16,
    y: 200,
    width: 368,
    height: 32,
  });
  add('occupied', 'rect', 'partial', 16, 200, 368, 32);
  expect(
    propose('partial').find((c) => c.label === 'Add “action”'),
  ).toBeUndefined();
});

it('uses spacing elsewhere in the workspace after creating just one item', async () => {
  const { doc, page, add, index } = await setup();
  add('existing-section', 'frame', null, 0, 0, 500, 200);
  add('first', 'rect', 'existing-section', 0, 0, 100, 80);
  add('second', 'rect', 'existing-section', 124, 0, 140, 80);
  add('new-section', 'frame', null, 600, 0, 500, 200);
  add('only-item', 'rect', 'new-section', 0, 0, 160, 80);
  const candidates = proposeInsertionCandidates({
    doc,
    page,
    entries: index.entries(),
    selectedId: 'only-item',
    history: [
      {
        kind: 'created',
        nodeId: 'only-item',
        name: 'Gallery tile',
        changes: {},
      },
    ],
    protectedProperties: new Set(),
    dismissed: new Set(),
  });
  expect(
    candidates.some(
      (candidate) =>
        candidate.seriesAxis === 'x' &&
        candidate.nodes[0]?.components.transform.x === 184,
    ),
  ).toBe(true);
});

it('offers content from a related frame on another screen even when the new frame is empty', async () => {
  const { add, propose } = await setup();
  add('screen-a', 'frame', null, 0, 0, 500, 400);
  add('screen-b', 'frame', null, 600, 0, 500, 400);
  add('card-a', 'frame', 'screen-a', 20, 20, 300, 200);
  add('title', 'text', 'card-a', 16, 16, 268, 32);
  add('card-b', 'frame', 'screen-b', 20, 20, 360, 240);
  const addition = propose('card-b').find(
    (candidate) => candidate.label === 'Add “title”',
  );
  expect(addition?.nodes[0]?.parentId).toBe('card-b');
  expect(addition?.evidenceIds).toContain('card-a');
});
