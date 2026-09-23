import { WorkspaceTesting } from '../../packages/workspace/src/testing';
import {
  buildTextDocFragment,
  createNode,
} from '../../packages/engine/src/nodes';
import { uniformValue } from '../../packages/shared/src';
import { createCanvasContextIndex } from '../../packages/client/product/src/features/canvas-autocomplete/contextIndex';
import { buildCanvasActionSpace } from '../../packages/client/product/src/features/canvas-autocomplete/actionSpace';
import { proposeSelectionSuggestions } from '../../packages/client/product/src/features/canvas-autocomplete/selectionCandidates';
import { CanvasAutocompleteRequestSchema } from '../../packages/server/api-contracts/src/canvas-autocomplete/contract';
import { compatibleSuggestions } from '../../packages/client/product/src/features/canvas-autocomplete/suggestionQueue';
import type { CanvasWorkflowContext } from '../../packages/client/product/src/features/canvas-autocomplete/activityMemory';
import { wireRecall, type ExpectedOutcome } from './metrics';

// Only disposable synthetic documents are sent. Default is offline; --live opts in.
const live = process.argv.includes('--live');
const assertSingleCall = process.argv.includes('--assert-single-call');
const named = process.argv.find((arg) => arg.startsWith('--case='))?.slice(7);
const scenarios = named ? named.split(',') : ['cards', 'template', 'ambiguous'];

// What a designer would plausibly want in each synthetic scene. `dense` alternates
// 12 / 16 radii among the metric cards, so either is an acceptable convention.
const EXPECTED: Record<string, readonly ExpectedOutcome[]> = {
  // For `metric-0` radius 12 is the only radius outcome available (its own 16
  // is filtered as unchanged), so `expectedOnWire` on `dense` measures whether
  // the question survives, not ranking; `cards` is the ranking check.
  dense: [{ targetId: 'metric-0', operation: 'cornerRadius', after: 12 }],
  cards: [{ targetId: 'target', operation: 'cornerRadius', after: 16 }],
};

async function run(scenario: string) {
  if (
    !['cards', 'template', 'ambiguous', 'feedback', 'dense'].includes(scenario)
  )
    throw new Error('Unknown synthetic case');
  const doc = await WorkspaceTesting.open({
    workspaceId: `synthetic-composition-${scenario}`,
  });
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  const frame = (
    id: string,
    name: string,
    x: number,
    y: number,
    width: number,
    height: number,
    radius = 0,
    shadow = false,
  ) => {
    graph.addNode({
      ...createNode('frame', {
        transform: { x, y, width, height, rotation: 0 },
        cornerRadius: { cornerRadius: uniformValue(radius) },
        ...(shadow
          ? {
              effects: {
                effects: [
                  {
                    type: 'dropShadow' as const,
                    visible: true,
                    color: { r: 0, g: 0, b: 0, a: 0.15 },
                    offset: { x: 0, y: 4 },
                    radius: 12,
                    spread: 0,
                  },
                ],
              },
            }
          : {}),
      }),
      id,
      name,
    });
  };
  const text = (
    id: string,
    parent: string,
    content: string,
    x: number,
    y: number,
  ) => {
    const node = createNode('text', {
      transform: { x, y, width: 160, height: 24, rotation: 0 },
    });
    node.id = id;
    node.name = content;
    node.components.text!.doc = buildTextDocFragment([
      { runs: [{ text: content }] },
    ]);
    graph.addNode(node, parent);
  };
  if (scenario === 'dense') {
    frame('target', 'Dashboard', 0, 0, 1200, 1400);
    for (let i = 0; i < 40; i++) {
      const id = `metric-${i}`;
      graph.addNode(
        {
          ...createNode('frame', {
            transform: {
              x: 16 + (i % 5) * 232,
              y: 16 + Math.floor(i / 5) * 164,
              width: 200 + (i % 3) * 4,
              height: 140,
            },
            cornerRadius: { cornerRadius: uniformValue(i % 2 ? 12 : 16) },
          }),
          id,
          name: `Metric ${i + 1}`,
        },
        'target',
      );
      text(`${id}-label`, id, `Value ${i + 1}`, 16, 16);
    }
  } else if (scenario === 'cards' || scenario === 'feedback') {
    for (const [id, name, x, width] of [
      ['orders', 'Orders metric card', 0, 220],
      ['visitors', 'Visitors metric card', 250, 180],
    ] as const) {
      frame(
        id,
        name,
        x,
        0,
        width,
        140,
        16,
        scenario !== 'feedback' || id !== 'visitors',
      );
      text(`${id}-label`, id, name.split(' ')[0]!, 16, 16);
    }
    frame('button', 'Create report button', 0, 230, 180, 40, 8);
    text('button-label', 'button', 'Create report', 10, 8);
    frame('target', 'Revenue metric card', 460, 0, 240, 160);
    text('target-label', 'target', 'Revenue', 16, 16);
  } else if (scenario === 'template') {
    frame('reference', 'Contact row example', 0, 0, 300, 88, 12);
    frame('target', 'New contact row', 0, 120, 320, 88, 12);
    for (const parent of ['reference', 'target'])
      graph.addNode(
        {
          ...createNode('ellipse', {
            transform: { x: 16, y: 20, width: 48, height: 48, rotation: 0 },
          }),
          id: `${parent}-avatar`,
          name: 'Profile avatar',
        },
        parent,
      );
    text('name', 'reference', 'Morgan Chen', 80, 16);
    text('email', 'reference', 'morgan@example.test', 80, 46);
  } else
    graph.addNode({
      ...createNode('rect'),
      id: 'target',
      name: 'Rectangle 93',
    });
  const index = createCanvasContextIndex(page);
  try {
    const workflow: CanvasWorkflowContext = {
      pageId: page.id,
      omittedActions: 0,
      omittedFeedback: 0,
      recentActions: [
        {
          order: 1,
          label: 'Create frame',
          selectedIds: ['target'],
          changes: [
            {
              kind: 'created',
              nodeId: 'target',
              name: graph.getNode('target')!.name,
              changes: {},
            },
          ],
        },
        ...(scenario === 'template'
          ? [
              {
                order: 2,
                label: 'Add avatar',
                selectedIds: ['target'],
                changes: [
                  {
                    kind: 'created' as const,
                    nodeId: 'target-avatar',
                    name: 'Profile avatar',
                    changes: {},
                  },
                ],
              },
            ]
          : []),
      ],
      feedback:
        scenario === 'feedback'
          ? [
              {
                order: 0,
                kind: 'corrected',
                suggestions: [
                  {
                    id: 'earlier-shadow',
                    label: 'Match shadow',
                    targetIds: ['visitors'],
                    property: 'style:effects',
                  },
                ],
                corrections: [
                  {
                    nodeId: 'visitors',
                    property: 'style:effects',
                    before: [
                      {
                        type: 'dropShadow',
                        radius: 12,
                        offset: { x: 0, y: 4 },
                      },
                    ],
                    after: [],
                  },
                ],
              },
            ]
          : [],
    };
    const input = {
      doc,
      page,
      entries: index.entries(),
      selectedIds: ['target'],
      history: [
        {
          kind: 'created' as const,
          nodeId: 'target',
          name: graph.getNode('target')!.name,
          changes: {},
        },
      ],
      protectedProperties: new Set<string>(),
      dismissed: new Set<string>(),
      invoked: false,
      workflow,
    };
    const legacy = proposeSelectionSuggestions(input);
    const constructionStarted = performance.now();
    const composition = buildCanvasActionSpace(input);
    const constructionMs = Math.round(performance.now() - constructionStarted);
    if (!composition) {
      console.log(
        JSON.stringify({
          scenario,
          composition: null,
          legacyCandidates: legacy.length,
        }),
      );
      return;
    }
    const request = CanvasAutocompleteRequestSchema.parse({
      workspaceId: doc.id,
      requestId: crypto.randomUUID(),
      contextual: true,
      candidates: [],
      context: composition.context,
      composition: { questions: composition.questions },
    });
    const report: Record<string, unknown> = {
      scenario,
      constructionMs,
      legacyCandidates: legacy.map((c) => ({
        id: c.id,
        operation: c.kind === 'insert' ? 'insert' : c.property,
        sources: c.evidenceIds,
      })),
      questionHeads: composition.questions.length,
      referenceOptions: composition.questions.reduce(
        (sum, q) => sum + q.options.length,
        0,
      ),
      requestBytes: new TextEncoder().encode(JSON.stringify(request)).length,
      contextBudget: JSON.parse(composition.context).omitted,
    };
    if (process.argv.includes('--evidence-stats')) {
      report.evidenceFamilies = composition.questions.map((q) => ({
        operation: q.operation,
        targetId: q.targetId,
        options: q.options.length,
        descriptionChars: q.options.reduce(
          (n, o) => n + o.description.length,
          0,
        ),
        exactChars: q.options.reduce(
          (n, o) => n + (o.exactChange?.length ?? 0),
          0,
        ),
      }));
      const componentSizes = new Map<
        string,
        { count: number; bytes: number; unique: Set<string> }
      >();
      for (const question of composition.questions)
        for (const option of question.options) {
          if (!option.exactChange) continue;
          const change = JSON.parse(option.exactChange);
          for (const node of change.after?.nodes ?? [])
            for (const [name, component] of Object.entries(
              node.components ?? {},
            )) {
              const encoded = JSON.stringify(component);
              const stats = componentSizes.get(name) ?? {
                count: 0,
                bytes: 0,
                unique: new Set<string>(),
              };
              stats.count++;
              stats.bytes += encoded.length;
              stats.unique.add(encoded);
              componentSizes.set(name, stats);
            }
        }
      report.evidenceStats = Object.fromEntries(
        [...componentSizes].map(([name, stats]) => [
          name,
          {
            count: stats.count,
            bytes: stats.bytes,
            unique: stats.unique.size,
            uniqueBytes: [...stats.unique].reduce(
              (sum, value) => sum + value.length,
              0,
            ),
          },
        ]),
      );
      report.expectedOnWire = (EXPECTED[scenario] ?? []).map((expected) => ({
        ...expected,
        ...wireRecall(composition.questions, expected),
      }));
    }
    let singleCallSucceeded = false;
    if (live) {
      const key = process.env.TYPESAFE_API_KEY;
      if (!key) throw new Error('TYPESAFE_API_KEY is not configured');
      const { createJevCanvasAutocompleteSelector } =
        await import('../../apps/server/src/features/canvas-autocomplete/adapters/outbound/jev-canvas-autocomplete-selector.adapter');
      let providerCalls = 0;
      const providerStages: unknown[] = [];
      const providerShapes: unknown[] = [];
      const selector = createJevCanvasAutocompleteSelector({
        fetchImpl: async (url, init) => {
          providerCalls++;
          const sent = JSON.parse(String(init?.body));
          const started = performance.now();
          const response = await fetch(url, init);
          if (!response.ok)
            providerStages.push({
              elapsedMs: Math.round(performance.now() - started),
              status: response.status,
              requestBytes: new TextEncoder().encode(String(init?.body)).length,
              questions: Object.keys(sent.questions).length,
            });
          if (response.ok) {
            const body = await response.clone().json();
            providerStages.push({
              elapsedMs: Math.round(performance.now() - started),
              status: response.status,
              inputTokens: body.usage?.input_tokens,
              requestBytes: new TextEncoder().encode(String(init?.body)).length,
              questions: Object.keys(sent.questions).length,
              stateCharacters: JSON.stringify(sent.state).length,
              instructionCharacters: Object.values(
                sent.questions,
              ).reduce<number>(
                (sum, value) =>
                  sum +
                  String(
                    (value as { instructions?: string }).instructions ?? '',
                  ).length,
                0,
              ),
            });
            if (process.argv.includes('--diagnose')) {
              providerShapes.push({
                keys: Object.keys(body),
                answers: Object.entries(body.answers ?? {}).map(
                  ([id, answer]) => {
                    const value = answer as Record<string, unknown>;
                    const probabilities = Object.values(
                      value.probabilities ?? {},
                    ) as number[];
                    return {
                      id,
                      keys: Object.keys(value),
                      sum: probabilities.reduce((sum, p) => sum + p, 0),
                      count: probabilities.length,
                      selectedIsMax:
                        value.type === 'choice'
                          ? (value.probabilities as Record<string, number>)[
                              String(value.choice)
                            ] === Math.max(...probabilities)
                          : undefined,
                    };
                  },
                ),
              });
              report.providerShapes = providerShapes;
            }
          }
          return response;
        },
        secrets: {
          get: (name) => (name === 'TYPESAFE_API_KEY' ? key : undefined),
          require: () => key,
        },
      });
      const decision = await selector.select(
        request,
        new AbortController().signal,
      );
      report.decision = decision;
      report.providerCalls = providerCalls;
      report.providerStages = providerStages;
      singleCallSucceeded = providerCalls === 1 && decision.kind === 'composed';
      if (decision.kind === 'composed') {
        const compiled = composition.compile(
          [...decision.choices].sort(
            (a, b) =>
              (b.suitability ?? b.probability) -
                (a.suitability ?? a.probability) ||
              b.probability - a.probability,
          ),
        );
        const queue = compatibleSuggestions(compiled, (id) =>
          graph.getAncestors(id).map((n) => n.id),
        );
        report.compiled = compiled.length;
        report.visible = queue.map((c) => ({
          id: c.id,
          targetIds: c.targetIds,
          operation: c.kind === 'insert' ? 'insert' : c.property,
          after:
            c.kind === 'insert'
              ? c.nodes.map((n) => ({ name: n.name, type: n.type }))
              : c.after,
          sources: c.evidenceIds,
        }));
      }
    }
    console.log(JSON.stringify(report));
    if (assertSingleCall && !singleCallSucceeded)
      throw new Error('Expected one successful provider evaluation');
  } finally {
    index.dispose();
    await doc.destroy();
  }
}
async function main() {
  for (const scenario of scenarios) await run(scenario);
}
void main().catch(() => {
  console.error(
    'Synthetic composition check failed; no credentials or raw provider response logged.',
  );
  process.exitCode = 1;
});
