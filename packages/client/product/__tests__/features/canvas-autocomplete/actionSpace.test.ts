import { afterEach, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { solidFill, type Effect } from '@repo/paint';
import { uniformValue } from '@repo/shared';
import { parseTokenId } from '@repo/engine/tokens';
import { LocalScene } from '@repo/engine/scene';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  buildCanvasActionSpace,
  type CanvasComposition,
} from '@/features/canvas-autocomplete/actionSpace';
import { createCanvasContextIndex } from '@/features/canvas-autocomplete/contextIndex';
import type { CanvasActivity } from '@/features/canvas-autocomplete/contextualCandidates';
import { applyCanvasContinuations } from '@/features/canvas-autocomplete/applyContinuation';
import { createInsertionPreview } from '@/features/canvas-autocomplete/insertionPreview';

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
  const build = (
    selectedIds = ['target'],
    protectedProperties = new Set<string>(),
    history: readonly CanvasActivity[] = [],
  ) =>
    buildCanvasActionSpace({
      doc,
      page,
      entries: index.entries(),
      selectedIds,
      invoked: true,
      history,
      protectedProperties,
      dismissed: new Set(),
    });
  return { doc, page, build };
}
function choose(
  space: CanvasComposition,
  operation: string,
  description: string,
  targetId = 'target',
) {
  const question = space.questions.find(
    (q) => q.operation === operation && q.targetId === targetId,
  );
  const option = question?.options.find((o) =>
    o.description.includes(description),
  );
  if (!question || !option)
    throw new Error(`Missing ${operation}: ${description}`);
  return {
    questionId: question.id,
    optionId: option.id,
    probability: 0.9,
    suitability: 0.9,
    confidence: 0.9,
    noneProbability: 0.1,
  };
}

it('preserves every shadow in exact verification evidence and the accepted style', async () => {
  const { page, build } = await setup();
  const shadow: Effect = {
    type: 'dropShadow',
    visible: true,
    color: { r: 0, g: 0, b: 0, a: 0.15 },
    offset: { x: 0, y: 4 },
    radius: 12,
    spread: 0,
  };
  page.sceneGraph.addNode({ ...createNode('rect'), id: 'target' });
  page.sceneGraph.addNode({
    ...createNode('rect', {
      effects: {
        effects: [
          shadow,
          shadow,
          {
            ...shadow,
            radius: 100,
            spread: 50,
            color: { r: 1, g: 0, b: 0, a: 1 },
          },
        ],
      },
    }),
    id: 'source',
    name: 'Three shadows',
  });
  const space = build()!;
  const choice = choose(space, 'style:effects', 'Three shadows');
  const option = space.questions
    .find((q) => q.id === choice.questionId)!
    .options.find((o) => o.id === choice.optionId)!;
  expect(option.description).not.toContain('"radius":100');
  const candidate = space.compile([choice])[0]!;
  if (candidate.kind !== 'style') throw new Error('Expected style');
  const exact = JSON.parse(option.exactChange!);
  expect(exact.after).toEqual(JSON.parse(candidate.after));
  expect(JSON.stringify(exact.after)).toContain('"radius":100');
  expect(exact.intents).toEqual(candidate.intents);
});

it('omits an insertion whose complete subtree cannot fit the evidence bound', async () => {
  const { page, build } = await setup();
  page.sceneGraph.addNode({ ...createNode('rect'), id: 'target' });
  page.sceneGraph.addNode({
    ...createNode('rect'),
    id: 'oversized',
    name: 'x'.repeat(33_000),
  });
  const space = build()!;
  const offered = space.questions
    .filter((q) => q.operation.startsWith('insert'))
    .flatMap((q) => q.options);
  expect(
    offered.some((option) => option.description.includes('[oversized]')),
  ).toBe(false);
  expect(space.questions.some((q) => q.operation === 'cornerRadius')).toBe(
    true,
  );
});

it('offers distant dissimilar references beyond the legacy shortlist and compiles independent families', async () => {
  const { doc, page, build } = await setup();
  page.sceneGraph.addNode({
    ...createNode('rect'),
    id: 'target',
    name: 'Button',
  });
  for (let i = 0; i < 20; i++)
    page.sceneGraph.addNode({
      ...createNode('rect'),
      id: `peer${i}`,
      name: 'Button',
    });
  page.sceneGraph.addNode({
    ...createNode('frame', {
      fills: { fills: [solidFill({ r: 0.8, g: 0.1, b: 0.2, a: 1 })] },
      appearance: { opacity: 0.37 },
    }),
    id: 'remote',
    name: 'Unrelated navigation',
  });
  const revision = doc.getRevision();
  const space = build()!;
  const candidates = space.compile([
    choose(space, 'style:fills', 'Unrelated navigation'),
    choose(space, 'opacity', 'Unrelated navigation'),
  ]);
  expect(candidates).toHaveLength(2);
  expect(candidates.every((c) => c.evidenceIds.includes('remote'))).toBe(true);
  expect(doc.getRevision()).toBe(revision);
  expect(
    await applyCanvasContinuations({ doc, candidates, isCurrent: () => true }),
  ).toBe(true);
  expect(page.sceneGraph.getNode('target')!.components.appearance.opacity).toBe(
    0.37,
  );
  await doc.undo.undoAsync();
  expect(page.sceneGraph.getNode('target')!.components.appearance.opacity).toBe(
    1,
  );
});

it('describes local convention alternatives and children without removing different references', async () => {
  const { page, build } = await setup();
  const graph = page.sceneGraph;
  graph.addNode({ ...createNode('frame'), id: 'section', name: 'Checkout' });
  for (const [id, radius] of [
    ['target', 0],
    ['card', 16],
    ['button', 8],
  ] as const) {
    graph.addNode(
      {
        ...createNode('frame', {
          cornerRadius: { cornerRadius: uniformValue(radius) },
        }),
        id,
        name: id,
      },
      'section',
    );
  }
  graph.addNode(
    { ...createNode('text'), id: 'label', name: 'Total' },
    'target',
  );
  graph.addNode({
    ...createNode('frame', {
      cornerRadius: { cornerRadius: uniformValue(24) },
    }),
    id: 'other',
    name: 'Different section reference',
  });
  const space = build()!;
  const context = JSON.parse(space.context);
  const local = context.conventions.scopes.find(
    (scope: { parentId: string }) => scope.parentId === 'section',
  );
  const radius = local.values.find(
    (entry: { property: string }) => entry.property === 'radius',
  );
  expect(
    radius.alternatives.map((entry: { value: number }) => entry.value),
  ).toEqual([0, 16, 8]);
  expect(context.targets[0].childSummary[0]).toMatchObject({
    id: 'label',
    name: 'Total',
  });
  expect(
    choose(space, 'cornerRadius', 'Different section reference'),
  ).toBeDefined();
});

it('compiles only known non-abstaining choices and rejects stale initial responses', async () => {
  const { page, build } = await setup();
  page.sceneGraph.addNode({ ...createNode('rect'), id: 'target' });
  const space = build()!;
  const choice = choose(space, 'cornerRadius', 'circular');
  expect(
    space.compile([
      { ...choice, optionId: 'unknown' },
      { ...choice, optionId: 'none' },
      { ...choice, suitability: 0.5 },
    ]),
  ).toEqual([]);
  expect(space.compile([{ ...choice, probability: 0.1 }])).toEqual([]);
  // Direct Choice has no independently evaluated Noul score.
  const { suitability: _legacyScore, ...directChoice } = choice;
  expect(space.compile([directChoice])).toHaveLength(1);
  expect(space.compile([{ ...directChoice, probability: 0.1 }])).toEqual([]);
  expect(space.compile([{ ...directChoice, optionId: 'none' }])).toEqual([]);
  expect(space.compile([{ ...choice, suitability: Number.NaN }])).toEqual([]);
  page.sceneGraph.addNode({ ...createNode('rect'), id: 'later' });
  expect(space.compile([choice])).toEqual([]);
});

it('rebases unchanged operations after another acceptance but drops changed references and locked targets', async () => {
  const { page, build } = await setup();
  page.sceneGraph.addNode({ ...createNode('rect'), id: 'target' });
  page.sceneGraph.addNode({
    ...createNode('ellipse', { appearance: { opacity: 0.4 } }),
    id: 'reference',
    name: 'Reference',
  });
  const space = build()!;
  const candidates = space.compile([choose(space, 'opacity', 'Reference')]);
  expect(candidates).toHaveLength(1);
  page.sceneGraph.addNode({ ...createNode('rect'), id: 'other' });
  expect(space.rebase(candidates)).toHaveLength(1);
  page.sceneGraph.updateComponent('reference', 'appearance', { opacity: 0.8 });
  expect(space.rebase(candidates)).toEqual([]);
  const fresh = build()!;
  const pending = fresh.compile([choose(fresh, 'opacity', 'Reference')]);
  page.sceneGraph.updateComponent('target', 'appearance', { locked: true });
  expect(fresh.rebase(pending)).toEqual([]);
});

it('clones an unrelated populated subtree without a repetition prerequisite, previews it and undoes once', async () => {
  const { doc, page, build } = await setup();
  page.sceneGraph.addNode({
    ...createNode('frame', {
      transform: { x: 0, y: 0, width: 500, height: 500, rotation: 0 },
    }),
    id: 'target',
  });
  page.sceneGraph.addNode({
    ...createNode('frame', {
      transform: { x: 800, y: 0, width: 100, height: 100, rotation: 0 },
    }),
    id: 'source',
    name: 'Unique template',
  });
  page.sceneGraph.addNode({ ...createNode('text'), id: 'label' }, 'source');
  const space = build()!;
  const inside = space.questions.find(
    (q) => q.targetId === 'target' && q.operation === 'insert:inside',
  );
  const beside = space.questions.find(
    (q) => q.targetId === 'target' && q.operation === 'insert:beside',
  );
  expect(
    inside?.options.every((o) =>
      o.description.includes('a nested child in parent'),
    ),
  ).toBe(true);
  expect(
    beside?.options.every((o) =>
      o.description.includes('a sibling of the target in the page root'),
    ),
  ).toBe(true);
  expect(
    beside?.options.some((o) => o.description.includes('Unique template')),
  ).toBe(true);
  const candidates = space.compile([
    choose(space, 'insert:inside', 'Unique template · inside'),
  ]);
  expect(candidates).toHaveLength(1);
  const candidate = candidates[0]!;
  if (candidate.kind !== 'insert') throw new Error('Missing insertion');
  expect(candidate.nodes).toHaveLength(2);
  const local = new LocalScene(page.sceneGraph);
  const preview = createInsertionPreview(() => local);
  preview.sync(candidate);
  expect(local.size().ghosts).toBe(2);
  expect(page.sceneGraph.getChildIds('target')).toEqual([]);
  preview.clear();
  expect(space.rebase(candidates)).toHaveLength(1);
  expect(
    await applyCanvasContinuations({ doc, candidates, isCurrent: () => true }),
  ).toBe(true);
  expect(page.sceneGraph.getDescendants('target')).toHaveLength(2);
  await doc.undo.undoAsync();
  expect(page.sceneGraph.getChildIds('target')).toEqual([]);
});

it('never nests a copy of the target inside itself, but still offers it beside itself', async () => {
  const { page, build } = await setup();
  page.sceneGraph.addNode({
    ...createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    }),
    id: 'target',
    name: 'Row',
  });
  page.sceneGraph.addNode(
    {
      ...createNode('rect', {
        // Off (0, 0) so a nested copy — which lands at the parent's origin —
        // is not rejected as an exact duplicate of the existing child.
        transform: { x: 50, y: 50, width: 40, height: 40, rotation: 0 },
      }),
      id: 'child',
      name: 'Child',
    },
    'target',
  );
  const space = build()!;
  const inside = space.questions.find(
    (q) => q.targetId === 'target' && q.operation === 'insert:inside',
  );
  expect(
    inside?.options.every(
      (o) => !JSON.parse(o.exactChange!).referenceIds.includes('target'),
    ),
  ).toBe(true);
  const beside = space.questions.find(
    (q) => q.targetId === 'target' && q.operation === 'insert:beside',
  );
  expect(beside).toBeDefined();
  expect(JSON.parse(beside!.options[0]!.exactChange!).referenceIds).toContain(
    'target',
  );
});

it('covers selected descendants, protects explicit edits and reports technical truncation within the byte budget', async () => {
  const { page, build } = await setup();
  page.sceneGraph.addNode({ ...createNode('frame'), id: 'target' });
  for (let i = 0; i < 200; i++)
    page.sceneGraph.addNode(
      {
        ...createNode('rect', { appearance: { opacity: (i + 1) / 201 } }),
        id: `child${i}`,
        name: '🟢'.repeat(100),
      },
      'target',
    );
  const space = build(['target'], new Set(['child0:opacity']))!;
  expect(space.questions.some((q) => q.targetId.startsWith('child'))).toBe(
    true,
  );
  expect(
    space.questions.some(
      (q) => q.targetId === 'child0' && q.operation === 'opacity',
    ),
  ).toBe(false);
  expect(space.questions.length).toBeLessThanOrEqual(64);
  expect(space.questions.every((q) => q.options.length <= 96)).toBe(true);
  expect(space.context.length).toBeLessThanOrEqual(40000);
  expect(
    new TextEncoder().encode(
      JSON.stringify({
        context: space.context,
        composition: { questions: space.questions },
      }),
    ).length,
  ).toBeLessThanOrEqual(60 * 1024);
  expect(JSON.parse(space.context).omitted.targets).toBeGreaterThan(0);
});

it('reads locked reference styles but never edits locked targets and describes current target state', async () => {
  const { page, build } = await setup();
  page.sceneGraph.addNode({
    ...createNode('rect', { appearance: { opacity: 0.8 } }),
    id: 'target',
    name: 'Current',
  });
  page.sceneGraph.addNode({
    ...createNode('frame', { appearance: { opacity: 0.3, locked: true } }),
    id: 'reference',
    name: 'Locked library',
  });
  const space = build()!;
  expect(
    space.compile([choose(space, 'opacity', 'Locked library')]),
  ).toHaveLength(1);
  expect(JSON.parse(space.context).targets[0]).toMatchObject({
    id: 'target',
    current: { opacity: 0.8 },
    geometry: { width: expect.any(Number) },
    styles: expect.any(Object),
  });
  expect(build(['reference'])).toBeNull();
});

it('keeps token-backed radius edits as bindings and drops a queued binding when the token changes', async () => {
  const { doc, page, build } = await setup();
  const tokenId = parseTokenId('card-radius');
  doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
  doc.tokenStore.setToken('tokens', tokenId, {
    id: tokenId,
    setId: 'tokens',
    path: 'radius.card',
    name: 'Card',
    type: 'borderRadius',
    value: { type: 'borderRadius', source: '16px' },
  });
  doc.tokenStore.setTokenSetStatus('tokens', 'enabled');
  page.sceneGraph.addNode({ ...createNode('rect'), id: 'target' });
  page.sceneGraph.addNode({
    ...createNode('frame', {
      cornerRadius: { cornerRadius: { kind: 'uniform', value: 16 } },
      valueSources: {
        sources: { 'cornerRadius:all': { source: '{radius.card}' } },
      },
    }),
    id: 'reference',
    name: 'Token card',
  });
  const space = build()!;
  const candidates = space.compile([
    choose(space, 'cornerRadius', 'Token card'),
  ]);
  expect(candidates).toHaveLength(1);
  const candidate = candidates[0]!;
  if (candidate.kind === 'insert') throw new Error('Unexpected insertion');
  expect(candidate.intents).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: 'set-binding-source',
        source: { source: '{radius.card}' },
      }),
    ]),
  );
  doc.tokenStore.setToken('tokens', tokenId, {
    id: tokenId,
    setId: 'tokens',
    path: 'radius.card',
    name: 'Card',
    type: 'borderRadius',
    value: { type: 'borderRadius', source: '24px' },
  });
  expect(space.rebase(candidates)).toEqual([]);
});

it('drops a descendant operation when the target leaves the selected subtree', async () => {
  const { page, build } = await setup();
  page.sceneGraph.addNode({ ...createNode('frame'), id: 'target' });
  page.sceneGraph.addNode({ ...createNode('rect'), id: 'child' }, 'target');
  page.sceneGraph.addNode({
    ...createNode('ellipse', { appearance: { opacity: 0.2 } }),
    id: 'reference',
    name: 'Reference',
  });
  const space = build()!;
  const candidates = space.compile([
    choose(space, 'opacity', 'Reference', 'child'),
  ]);
  expect(candidates).toHaveLength(1);
  page.sceneGraph.moveNode('child', null);
  expect(space.rebase(candidates)).toEqual([]);
});

it.each(['radius', 'radiusSource'] as const)(
  'offers a recipient for the recorder’s %s edit without editing protected peers',
  async (historyKey) => {
    const { page, build } = await setup();
    page.sceneGraph.addNode({
      ...createNode('rect', {
        cornerRadius: { cornerRadius: { kind: 'uniform', value: 16 } },
      }),
      id: 'source',
      name: 'Recently edited',
    });
    page.sceneGraph.addNode({
      ...createNode('frame'),
      id: 'peer',
      name: 'Different role and type',
    });
    page.sceneGraph.addNode({
      ...createNode('rect'),
      id: 'protected',
      name: 'Explicitly edited peer',
    });
    const space = build(
      ['source'],
      new Set(['source:cornerRadius', 'protected:cornerRadius']),
      [
        {
          kind: 'edited',
          nodeId: 'source',
          name: 'Recently edited',
          changes: {
            [historyKey]:
              historyKey === 'radius'
                ? { before: 0, after: 16 }
                : { before: '0px', after: '16px' },
          },
        },
      ],
    )!;
    const head = space.questions.find(
      (q) => q.operation === 'propagate:cornerRadius',
    );
    expect(
      head?.options.some((o) =>
        o.description.includes('Explicitly edited peer'),
      ),
    ).toBe(false);
    const candidates = space.compile([
      choose(
        space,
        'propagate:cornerRadius',
        'Different role and type',
        'source',
      ),
    ]);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      targetIds: ['peer'],
      evidenceIds: ['source'],
      property: 'cornerRadius',
      after: 16,
    });
  },
);

async function denseDashboard() {
  const context = await setup();
  const { page } = context;
  page.sceneGraph.addNode({
    ...createNode('frame', { transform: { x: 0, y: 0, width: 1200, height: 1400 } }),
    id: 'board',
    name: 'Dashboard',
  });
  for (let i = 0; i < 40; i++) {
    page.sceneGraph.addNode(
      {
        ...createNode('frame', {
          transform: { x: 16 + (i % 5) * 232, y: 16 + Math.floor(i / 5) * 164, width: 200, height: 140 },
          cornerRadius: { cornerRadius: uniformValue(i % 4 === 0 ? 12 : 16) },
        }),
        id: `metric${i}`,
        name: `Metric ${i + 1}`,
      },
      'board',
    );
    page.sceneGraph.addNode(
      { ...createNode('rect', { transform: { x: 16, y: 16, width: 40, height: 40 } }), id: `metric${i}-icon`, name: 'Icon' },
      `metric${i}`,
    );
  }
  page.sceneGraph.addNode(
    {
      ...createNode('frame', {
        transform: { x: 16, y: 1340, width: 200, height: 140 },
        cornerRadius: { cornerRadius: uniformValue(0) },
      }),
      id: 'target',
      name: 'Metric 41',
    },
    'board',
  );
  page.sceneGraph.addNode(
    { ...createNode('rect', { transform: { x: 16, y: 16, width: 40, height: 40 } }), id: 'target-icon', name: 'Icon' },
    'target',
  );
  return context;
}

it('puts the sibling convention first for the selected element on a dense page', async () => {
  const { build } = await denseDashboard();
  const space = build(['target'])!;
  const radius = space.questions.find(
    (q) => q.targetId === 'target' && q.operation === 'cornerRadius',
  )!;
  expect(radius.options.length).toBeGreaterThanOrEqual(2);
  expect(radius.options.length).toBeLessThanOrEqual(8);
  expect(JSON.parse(radius.options[0]!.exactChange!).after).toBe(16);
  expect(radius.options[0]!.description).toContain('support: 30 siblings');
  const afters = radius.options.map((o) => JSON.parse(o.exactChange!).after);
  expect(afters).toContain(12);
  const limits = JSON.parse(space.context).limits;
  expect(limits.referencesPerTarget).toBe(24);
  expect(limits.references).toBe(64);
});

it('never offers the same outcome twice and asks about the selection before its descendants', async () => {
  const { build } = await denseDashboard();
  const space = build(['target'])!;
  for (const question of space.questions) {
    const afters = question.options.map((o) => JSON.stringify(JSON.parse(o.exactChange!).after));
    expect(new Set(afters).size).toBe(afters.length);
  }
  // An 'existing' gap always renders as its resolved number, never the raw
  // placement-request keyword.
  expect(
    space.questions.every((q) =>
      q.options.every((o) => !o.description.includes('existingpx')),
    ),
  ).toBe(true);
  const firstDescendant = space.questions.findIndex((q) => q.targetId !== 'target');
  const lastSelected = space.questions.map((q) => q.targetId).lastIndexOf('target');
  if (firstDescendant !== -1) expect(lastSelected).toBeLessThan(firstDescendant);
  expect(space.questions.some((q) => q.operation === 'x' || q.operation === 'y')).toBe(false);
});

it('skips unsupported questions after an authored edit but keeps them for an explicit request', async () => {
  const { doc, page } = await setup();
  page.sceneGraph.addNode({ ...createNode('rect'), id: 'target', name: 'Lonely' });
  const index = createCanvasContextIndex(page);
  cleanups.push(index.dispose);
  // Insertion is protected out: a lone rect still has itself as a "beside"
  // insertion source (rank 0, a series can continue from a single item; only
  // nesting a copy of the target INSIDE itself was removed), so `insert:beside`
  // would still count as well-supported and confound this test's actual
  // subject — that a head with no nearby backing (the corner-radius presets)
  // is dropped unless explicitly requested.
  const run = (invoked: boolean) =>
    buildCanvasActionSpace({
      doc, page, entries: index.entries(), selectedIds: ['target'], invoked,
      history: [],
      protectedProperties: new Set(['target:insert']),
      dismissed: new Set(),
    });
  expect(run(false)).toBeNull();
  const requested = run(true)!;
  expect(requested.questions.some((q) => q.operation === 'cornerRadius')).toBe(true);
  expect(JSON.parse(requested.context).omitted.unsupportedHeads).toBe(0);
  expect(JSON.parse(requested.context).deprioritized.unsupportedHeads).toBeGreaterThan(0);
});
