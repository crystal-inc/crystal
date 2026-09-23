import { afterEach, expect, it } from 'vitest';
import {
  buildTextDocFragment,
  createNode,
  readPlainText,
  scanTextStyles,
} from '@repo/engine/nodes';
import {
  createDefaultStroke,
  solidFill,
  NEUTRAL_IMAGE_ADJUSTMENTS,
  type Effect,
} from '@repo/paint';
import { LocalScene } from '@repo/engine/scene';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createCanvasContextIndex } from '@/features/canvas-autocomplete/contextIndex';
import { proposeSelectionSuggestions } from '@/features/canvas-autocomplete/selectionCandidates';
import { recordContextualCompletions } from '@/features/canvas-autocomplete/contextualRecording';
import { applyCanvasContinuations } from '@/features/canvas-autocomplete/applyContinuation';
import { createInsertionPreview } from '@/features/canvas-autocomplete/insertionPreview';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';

const shadow: Effect = {
  type: 'dropShadow',
  visible: true,
  color: { r: 0, g: 0, b: 0, a: 0.25 },
  offset: { x: 0, y: 4 },
  radius: 12,
  spread: 0,
};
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
  const propose = (selectedId: string) =>
    proposeSelectionSuggestions({
      doc,
      page,
      entries: index.entries(),
      selectedIds: [selectedId],
      invoked: true,
      history: [],
      protectedProperties: new Set(),
      dismissed: new Set(),
    });
  return { doc, page, propose };
}

it.each(['frame', 'group'] as const)(
  'previews and applies effects on a populated %s without changing its children',
  async (type) => {
    const { doc, page, propose } = await setup();
    page.sceneGraph.addNode({
      ...createNode(type, { effects: { effects: [shadow] } }),
      id: 'reference',
      name: 'Card reference',
    });
    page.sceneGraph.addNode({
      ...createNode(type, {
        transform: { x: 400, y: 0, width: 300, height: 240, rotation: 0 },
      }),
      id: 'target',
      name: 'Card target',
    });
    page.sceneGraph.addNode({ ...createNode('text'), id: 'content' }, 'target');
    const candidate = propose('target').find(
      (c) =>
        c.kind === 'style' &&
        c.property === 'style:effects' &&
        c.targetIds[0] === 'target',
    );
    if (!candidate) throw new Error('Missing container effect');
    const local = new LocalScene(page.sceneGraph);
    const preview = createInsertionPreview(() => local);
    preview.sync(candidate);
    expect(preview.isAvailable()).toBe(true);
    expect(
      local.getEffectiveNode('target')?.components.effects?.effects[0],
    ).toMatchObject(shadow);
    expect(
      page.sceneGraph.getNode('target')?.components.effects?.effects,
    ).toEqual([]);
    preview.clear();
    expect(local.isEmpty()).toBe(true);
    expect(
      await applyCanvasContinuations({
        doc,
        candidates: [candidate],
        isCurrent: () => true,
      }),
    ).toBe(true);
    expect(
      page.sceneGraph.getNode('target')?.components.effects?.effects[0],
    ).toMatchObject(shadow);
    expect(page.sceneGraph.getNode('content')?.parentId).toBe('target');
    await doc.undo.undoAsync();
    expect(
      page.sceneGraph.getNode('target')?.components.effects?.effects,
    ).toEqual([]);
  },
);

it('combines fills, strokes and effects on a non-primitive as one undoable change', async () => {
  const { doc, page, propose } = await setup();
  page.sceneGraph.addNode({
    ...createNode('frame', {
      effects: { effects: [shadow] },
      fills: { fills: [solidFill({ r: 0.2, g: 0.4, b: 0.8, a: 1 })] },
      strokes: { strokes: [createDefaultStroke()] },
    }),
    id: 'reference',
  });
  page.sceneGraph.addNode({ ...createNode('frame'), id: 'target' });
  page.sceneGraph.addNode({ ...createNode('path'), id: 'icon' }, 'target');
  const candidates = propose('target').filter(
    (c) =>
      c.kind === 'style' &&
      ['style:effects', 'style:fills', 'style:strokes'].includes(c.property) &&
      c.targetIds[0] === 'target',
  );
  expect(candidates).toHaveLength(3);
  const original = page.sceneGraph.getNode('target')!.components.fills;
  expect(
    await applyCanvasContinuations({ doc, candidates, isCurrent: () => true }),
  ).toBe(true);
  expect(
    page.sceneGraph.getNode('target')?.components.strokes?.strokes,
  ).toHaveLength(1);
  expect(
    page.sceneGraph.getNode('target')?.components.effects?.effects,
  ).toHaveLength(1);
  await doc.undo.undoAsync();
  expect(page.sceneGraph.getNode('target')?.components.fills).toEqual(original);
  expect(
    page.sceneGraph.getNode('target')?.components.strokes?.strokes,
  ).toEqual([]);
});

it('reuses typography while preserving the target text in preview and commit', async () => {
  const { doc, page, propose } = await setup();
  for (const [id, size, text] of [
    ['reference', 24, 'Example title'],
    ['target', 16, 'Keep my words'],
  ] as const) {
    const node = createNode('text');
    node.id = id;
    node.components.text!.doc = buildTextDocFragment([
      {
        runs: [{ text, marks: [{ type: 'fontSize', attrs: { value: size } }] }],
      },
    ]);
    page.sceneGraph.addNode(node);
  }
  const candidate = propose('target').find(
    (c) => c.kind === 'style' && c.property === 'style:typography',
  );
  if (!candidate) throw new Error('Missing typography');
  const preview = createInsertionPreview(() => local);
  const local = new LocalScene(page.sceneGraph);
  preview.sync(candidate);
  expect(
    readPlainText(local.getEffectiveNode('target')!.components.text!.doc),
  ).toBe('Keep my words');
  preview.clear();
  expect(
    await applyCanvasContinuations({
      doc,
      candidates: [candidate],
      isCurrent: () => true,
    }),
  ).toBe(true);
  const target = page.sceneGraph.getNode('target')!;
  expect(readPlainText(target.components.text!.doc)).toBe('Keep my words');
  expect(
    scanTextStyles({ getAllNodes: () => new Map([[target.id, target]]) })[0]
      ?.size,
  ).toBe(24);
});

it('continues one authored effect edit and protects explicit target styles', async () => {
  const { doc, page } = await setup();
  for (const id of ['source', 'target'])
    page.sceneGraph.addNode({ ...createNode('group'), id, name: 'Card group' });
  const recorder = recordContextualCompletions({
    doc,
    getPage: () => page,
    getSelectedIds: () => ['source'],
    isInteracting: () => false,
  });
  cleanups.push(recorder.dispose);
  await runWorkspaceAction(doc, 'Add shadow', (mutation) =>
    mutation
      .scene(page.id)
      .replaceCollectionItems('source', 'effects', [shadow]),
  );
  const candidate = recorder
    .getCandidates()
    .find(
      (c) =>
        c.kind === 'style' &&
        c.property === 'style:effects' &&
        c.targetIds.includes('target'),
    );
  expect(
    recorder.getHistory().some((action) => action.changes['style:effects']),
  ).toBe(true);
  expect(candidate).toBeDefined();
  await runWorkspaceAction(doc, 'Choose target shadow', (mutation) =>
    mutation
      .scene(page.id)
      .replaceCollectionItems('target', 'effects', [{ ...shadow, radius: 8 }]),
  );
  recorder.refresh(true);
  expect(
    recorder
      .getCandidates()
      .every(
        (c) =>
          c.kind === 'insert' ||
          c.property !== 'style:effects' ||
          !c.targetIds.includes('target'),
      ),
  ).toBe(true);
});

it.each([false, true])(
  'transfers image adjustments with an implicit neutral %s reference',
  async (neutralReference) => {
    const { doc, page, propose } = await setup();
    const adjusted = { ...NEUTRAL_IMAGE_ADJUSTMENTS, exposure: 0.4 };
    for (const id of ['reference', 'target']) {
      const neutral = (id === 'reference') === neutralReference;
      page.sceneGraph.addNode({
        ...createNode('image', {
          image: {
            src: `${id}.png`,
            fit: 'cover',
            ...(neutral ? {} : { adjustments: adjusted }),
          },
        }),
        id,
      });
    }
    const candidate = propose('target').find(
      (c) => c.kind === 'style' && c.property === 'style:imageAdjustments',
    );
    if (!candidate) throw new Error('Missing image adjustments');
    const original = page.sceneGraph.getNode('target')!.components.image;
    const local = new LocalScene(page.sceneGraph);
    const preview = createInsertionPreview(() => local);
    preview.sync(candidate);
    const expected = neutralReference ? NEUTRAL_IMAGE_ADJUSTMENTS : adjusted;
    expect(local.getEffectiveNode('target')!.components.image).toMatchObject({
      src: 'target.png',
      adjustments: expected,
    });
    expect(page.sceneGraph.getNode('target')!.components.image).toEqual(
      original,
    );
    preview.clear();
    expect(
      await applyCanvasContinuations({
        doc,
        candidates: [candidate],
        isCurrent: () => true,
      }),
    ).toBe(true);
    expect(page.sceneGraph.getNode('target')!.components.image).toMatchObject({
      src: 'target.png',
      adjustments: expected,
    });
    await doc.undo.undoAsync();
    expect(page.sceneGraph.getNode('target')!.components.image).toEqual(
      original,
    );
  },
);
