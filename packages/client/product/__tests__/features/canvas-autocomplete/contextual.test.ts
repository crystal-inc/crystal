import { afterEach, describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { solidFill } from '@repo/paint';
import { withSuggestionContext } from '@/features/canvas-autocomplete/contextEvidence';
import { uniformValue } from '@repo/shared';
import { parseTokenId } from '@repo/engine/tokens';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createCanvasContextIndex } from '@/features/canvas-autocomplete/contextIndex';
import { proposeContextualCandidates } from '@/features/canvas-autocomplete/contextualCandidates';
import { recordContextualCompletions } from '@/features/canvas-autocomplete/contextualRecording';
import { applyCanvasContinuation } from '@/features/canvas-autocomplete/applyContinuation';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const dispose of cleanups.splice(0).reverse()) await dispose();
});
async function setup(radius = 16) {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  cleanups.push(() => doc.destroy());
  const page = doc.getPages()[0]!;
  const node = (id: string, x: number, width: number, value: number) => ({
    ...createNode('rect', {
      transform: { x, y: 0, width, height: 120, rotation: 0 },
      cornerRadius: { cornerRadius: uniformValue(value) },
    }),
    id,
    name: `Metric ${id}`,
  });
  page.sceneGraph.addNode(node('a', 0, 160, radius));
  page.sceneGraph.addNode(node('b', 184, 200, radius));
  page.sceneGraph.addNode(node('target', 430, 120, 0));
  const index = createCanvasContextIndex(page);
  cleanups.push(index.dispose);
  const propose = (protectedProperties = new Set<string>()) =>
    proposeContextualCandidates({
      doc,
      page,
      entries: index.entries(),
      selectedId: 'target',
      history: [
        { kind: 'created', nodeId: 'target', name: 'New metric', changes: {} },
      ],
      protectedProperties,
      dismissed: new Set(),
    });
  return { doc, page, node, index, propose };
}

describe('contextual canvas completions', () => {
  it('keeps the radius token binding when applying an example', async () => {
    const { doc, page, propose } = await setup();
    doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
    const id = parseTokenId('card-radius');
    doc.tokenStore.setToken('tokens', id, {
      id,
      setId: 'tokens',
      path: 'radius.card',
      name: 'Card',
      type: 'borderRadius',
      value: { type: 'borderRadius', source: '16px' },
    });
    doc.tokenStore.setTokenSetStatus('tokens', 'enabled');
    page.sceneGraph.updateComponent('a', 'valueSources', {
      sources: { 'cornerRadius:all': { source: '{radius.card}' } },
    });
    const candidate = propose().find((c) => c.property === 'cornerRadius');
    if (!candidate) throw new Error('No token-backed proposal');
    expect(candidate.intents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'set-binding-source',
          source: { source: '{radius.card}' },
        }),
      ]),
    );
    expect(
      await applyCanvasContinuation({ doc, candidate, isCurrent: () => true }),
    ).toBe(true);
    expect(
      page.sceneGraph.getNode('target')?.components.valueSources?.sources[
        'cornerRadius:all'
      ]?.source,
    ).toBe('{radius.card}');
  });
  it('offers workspace radius and computed spacing for different-sized elements, and updates its index', async () => {
    const { page, propose } = await setup();
    expect(propose()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ property: 'cornerRadius', after: 16 }),
        expect.objectContaining({ property: 'x', after: 408 }),
      ]),
    );
    page.sceneGraph.updateComponent('a', 'cornerRadius', {
      cornerRadius: uniformValue(24),
    });
    page.sceneGraph.updateComponent('b', 'cornerRadius', {
      cornerRadius: uniformValue(24),
    });
    expect(
      propose()
        .filter((c) => c.property === 'cornerRadius')
        .map((c) => c.after),
    ).toEqual([24]);
    expect(
      propose(new Set(['target:cornerRadius'])).every(
        (c) => c.property !== 'cornerRadius',
      ),
    ).toBe(true);
  });

  it('transfers circular geometry rather than the radius of a smaller example', async () => {
    const { page, propose } = await setup(60);
    page.sceneGraph.updateComponent('a', 'transform', {
      width: 80,
      height: 80,
    });
    page.sceneGraph.updateComponent('a', 'cornerRadius', {
      cornerRadius: uniformValue(40),
    });
    expect(
      propose()
        .filter((c) => c.property === 'cornerRadius')
        .map((c) => c.after),
    ).toEqual([60]);
  });

  it('records creation without a preceding selection, settles it, applies and undoes one suggestion', async () => {
    const { doc, page, node } = await setup();
    let selected: string[] = [];
    let interacting = true;
    const recorder = recordContextualCompletions({
      doc,
      getPage: () => page,
      getSelectedIds: () => selected,
      isInteracting: () => interacting,
    });
    cleanups.push(recorder.dispose);
    await runWorkspaceAction(doc, 'Draw rectangle', (mutation) =>
      mutation.scene(page.id).addNode(node('new', 600, 150, 0)),
    );
    expect(recorder.getCandidates()).toEqual([]);
    selected = ['new'];
    interacting = false;
    expect(recorder.getHistory()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ nodeId: 'new', kind: 'created' }),
      ]),
    );
    recorder.refresh();
    const candidate = recorder
      .getCandidates()
      .find(
        (c) =>
          c.kind !== 'insert' &&
          c.property === 'cornerRadius' &&
          c.after === 16,
      );
    if (!candidate)
      throw new Error('No contextual radius candidate after creation');
    expect(
      await applyCanvasContinuation({ doc, candidate, isCurrent: () => true }),
    ).toBe(true);
    expect(
      page.sceneGraph.getNode('new')?.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(16));
    await doc.undo.undoAsync();
    expect(
      page.sceneGraph.getNode('new')?.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(0));
    expect(recorder.getCandidates()).toEqual([]);
  });

  it('preserves explicit zero and keeps a dismissed operation suppressed on the same target', async () => {
    const { doc, page } = await setup();
    const recorder = recordContextualCompletions({
      doc,
      getPage: () => page,
      getSelectedIds: () => ['target'],
      isInteracting: () => false,
    });
    cleanups.push(recorder.dispose);
    recorder.refresh(true);
    const radius = recorder
      .getCandidates()
      .find((c) => c.kind !== 'insert' && c.property === 'cornerRadius');
    if (!radius) throw new Error('Expected a radius choice');
    recorder.dismiss(radius);
    recorder.refresh(true);
    expect(
      recorder
        .getCandidates()
        .every(
          (c) =>
            c.kind === 'insert' ||
            c.property !== 'cornerRadius' ||
            !c.targetIds.includes('target'),
        ),
    ).toBe(true);
    await runWorkspaceAction(doc, 'Set radius', (mutation) =>
      mutation.scene(page.id).updateComponent('target', 'cornerRadius', {
        cornerRadius: uniformValue(16),
      }),
    );
    await runWorkspaceAction(doc, 'Keep square', (mutation) =>
      mutation.scene(page.id).updateComponent('target', 'cornerRadius', {
        cornerRadius: uniformValue(0),
      }),
    );
    recorder.refresh(true);
    expect(
      recorder
        .getCandidates()
        .every(
          (c) =>
            c.kind === 'insert' ||
            c.property !== 'cornerRadius' ||
            !c.targetIds.includes('target'),
        ),
    ).toBe(true);
  });
});

it('offers transfer after one authored edit, without requiring matching starting values', async () => {
  const { doc, page } = await setup();
  const recorder = recordContextualCompletions({
    doc,
    getPage: () => page,
    getSelectedIds: () => ['a'],
    isInteracting: () => false,
  });
  cleanups.push(recorder.dispose);
  await runWorkspaceAction(doc, 'Round one card', (mutation) =>
    mutation
      .scene(page.id)
      .updateComponent('a', 'cornerRadius', { cornerRadius: uniformValue(24) }),
  );
  const candidates = recorder
    .getCandidates()
    .filter(
      (candidate) =>
        candidate.kind !== 'insert' &&
        candidate.property === 'cornerRadius' &&
        candidate.after === 24,
    );
  expect(
    candidates.some((candidate) => candidate.targetIds.includes('b')),
  ).toBe(true);
  expect(
    candidates.some((candidate) => candidate.targetIds.includes('target')),
  ).toBe(true);
  expect(
    candidates.every((candidate) => candidate.evidenceIds.includes('a')),
  ).toBe(true);
});

it('keeps useful operations when rich workspace styles exceed the evidence budget', async () => {
  const { doc, page, index, propose } = await setup();
  const base = propose()[0];
  if (!base) throw new Error('Missing seed candidate');
  const candidates = Array.from({ length: 12 }, (_, i) => {
    const id = `rich-${i}`;
    page.sceneGraph.addNode({
      ...createNode('frame', {
        fills: {
          fills: Array.from({ length: 12 }, () =>
            solidFill({ r: 0.2, g: 0.4, b: 0.8, a: 1 }),
          ),
        },
      }),
      id,
      name: 'Metric reference',
    });
    return { ...base, id: `candidate-${i}`, evidenceIds: [id] };
  });
  const bounded = withSuggestionContext(
    {
      doc,
      page,
      entries: index.entries(),
      selectedId: 'target',
      history: [],
      protectedProperties: new Set(),
      dismissed: new Set(),
      invoked: true,
    },
    candidates,
  );
  expect(bounded).toHaveLength(candidates.length);
  const context = bounded[0]!.context;
  expect(context.length).toBeLessThanOrEqual(12000);
  expect(new TextEncoder().encode(context).length).toBeLessThanOrEqual(18000);
  const parsed = JSON.parse(context);
  expect(parsed.candidates.map((c: { id: string }) => c.id)).toEqual(
    bounded.map((c) => c.id),
  );
  expect(
    parsed.references.some(
      (node: { styles: { omitted?: boolean } }) => node.styles.omitted,
    ),
  ).toBe(true);
});
