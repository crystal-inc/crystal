import { afterEach, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createCanvasContextIndex } from '@/features/canvas-autocomplete/contextIndex';
import { buildCanvasActionSpace } from '@/features/canvas-autocomplete/actionSpace';
import { applyCanvasContinuations } from '@/features/canvas-autocomplete/applyContinuation';
import { compatibleSuggestions } from '@/features/canvas-autocomplete/suggestionQueue';

const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const stop of cleanup.splice(0).reverse()) await stop();
});
async function setup() {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  cleanup.push(() => doc.destroy());
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  const index = createCanvasContextIndex(page);
  cleanup.push(index.dispose);
  const build = (
    selection = ['target'],
    protectedProperties = new Set<string>(),
  ) =>
    buildCanvasActionSpace({
      doc,
      page,
      entries: index.entries(),
      selectedIds: selection,
      history: [],
      protectedProperties,
      dismissed: new Set(),
      invoked: true,
    })!;
  const choose = (
    space: ReturnType<typeof build>,
    operation: string,
    phrase: string,
    targetId = 'target',
  ) => {
    const question = space.questions.find(
      (q) => q.targetId === targetId && q.operation === operation,
    );
    const option = question?.options.find((o) =>
      o.description.includes(phrase),
    );
    if (!question || !option)
      throw new Error(`Missing ${operation}: ${phrase}`);
    return space.compile([
      {
        questionId: question.id,
        optionId: option.id,
        probability: 0.9,
        confidence: 0.9,
        noneProbability: 0.1,
        suitability: 0.9,
      },
    ]);
  };
  return { doc, page, graph, build, choose };
}

it('centers unequal widths, previews the correct position, applies and undoes it', async () => {
  const { doc, graph, build, choose } = await setup();
  graph.addNode({
    ...createNode('rect', {
      transform: { x: 20, y: 0, width: 120, height: 100 },
    }),
    id: 'image',
    name: 'Photo',
  });
  graph.addNode({
    ...createNode('text', {
      transform: { x: 0, y: 120, width: 80, height: 24 },
    }),
    id: 'target',
    name: 'Caption',
  });
  const candidates = choose(
    build(),
    'relate:x',
    'horizontal center to “Photo”',
  );
  expect(candidates).toHaveLength(1);
  expect(candidates[0]).toMatchObject({
    property: 'x',
    before: 0,
    after: 40,
    evidenceIds: ['image'],
    previewWorld: { tx: 40, ty: 120 },
  });
  expect(
    await applyCanvasContinuations({ doc, candidates, isCurrent: () => true }),
  ).toBe(true);
  expect(graph.getNode('target')!.components.transform.x).toBe(40);
  await doc.undo.undoAsync();
  expect(graph.getNode('target')!.components.transform.x).toBe(0);
});

it('offers observed gaps and parent insets, then drops a queued relation when its reference changes', async () => {
  const { graph, build, choose } = await setup();
  graph.addNode({
    ...createNode('frame', { transform: { width: 600, height: 300 } }),
    id: 'parent',
  });
  for (const [id, x, width] of [
    ['first', 16, 80],
    ['second', 116, 100],
    ['target', 400, 60],
  ] as const)
    graph.addNode(
      {
        ...createNode('rect', { transform: { x, y: 16, width, height: 40 } }),
        id,
        name: id,
      },
      'parent',
    );
  const space = build();
  const gap = choose(space, 'relate:x', 'preserving 20px gap');
  expect(gap[0]).toMatchObject({ after: 236 });
  // A sibling-edge alignment and a sibling-edge inset always compute the
  // identical target x (both anchor the target's edge to the reference's
  // edge within the shared parent), so consolidateOutcomes merges them into
  // one option; the align phrasing is the surviving lead here.
  const alignedEdge = choose(space, 'relate:x', 'Align horizontal end to “second”');
  expect(alignedEdge[0]).toMatchObject({ after: 156 });
  graph.updateComponent('second', 'transform', { width: 120 });
  expect(space.rebase(gap)).toEqual([]);
  expect(space.rebase(alignedEdge)).toEqual([]);
  expect(
    build(['target'], new Set(['target:x'])).questions.some(
      (q) => q.operation === 'relate:x',
    ),
  ).toBe(false);
});

it('keeps edits to a geometric reference out of the same acceptance batch', async () => {
  const { graph, build, choose } = await setup();
  graph.addNode({
    ...createNode('rect', { transform: { x: 20, width: 120 } }),
    id: 'image',
    name: 'Photo',
  });
  graph.addNode({
    ...createNode('text', { transform: { x: 0, width: 80 } }),
    id: 'target',
    name: 'Caption',
  });
  const space = build(['target', 'image']);
  const alignment = choose(space, 'relate:x', 'horizontal center to “Photo”');
  const resize = choose(space, 'width', 'Caption', 'image');
  expect(alignment).toHaveLength(1);
  expect(resize).toHaveLength(1);
  expect(compatibleSuggestions([...alignment, ...resize])).toEqual(alignment);
});

it('adds a caption over a background and never proposes the same content at that location again', async () => {
  const { doc, graph, build, choose } = await setup();
  for (const [id, x] of [
    ['target', 0],
    ['reference', 400],
  ] as const)
    graph.addNode({
      ...createNode('frame', { transform: { x, width: 300, height: 200 } }),
      id,
    });
  graph.addNode(
    {
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 300, height: 200 },
      }),
      id: 'background',
      name: 'Background',
    },
    'target',
  );
  graph.addNode(
    {
      ...createNode('text', {
        transform: { x: 16, y: 16, width: 120, height: 24 },
      }),
      id: 'caption',
      name: 'Caption',
    },
    'reference',
  );
  const space = build();
  const candidates = choose(
    space,
    'insert:inside',
    'Caption · source-position',
  );
  expect(candidates).toHaveLength(1);
  expect(candidates[0]?.description).toContain('Caption');
  expect(
    await applyCanvasContinuations({ doc, candidates, isCurrent: () => true }),
  ).toBe(true);
  expect(graph.getChildIds('target')).toEqual([
    'background',
    candidates[0]!.kind === 'insert' ? candidates[0]!.nodes[0]!.id : 'missing',
  ]);
  expect(space.rebase(candidates)).toEqual([]);
  expect(
    build()
      .questions.find(
        (q) => q.targetId === 'target' && q.operation === 'insert:inside',
      )
      ?.options.some((o) =>
        o.description.includes('Caption · source-position'),
      ) ?? false,
  ).toBe(false);
  await doc.undo.undoAsync();
  expect(graph.getChildIds('target')).toEqual(['background']);
});
