/**
 * Layers whose paints are alike share one plan, and get exactly what each
 * would get alone. Two identical documents take the same Token change; one
 * settles all its paint bindings together, the other every binding by itself.
 * Layers, diagnostics, results and the state after an undo must be equal, and
 * a preview of the change must show what committing it writes.
 */
import { describe, expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import { createTestNode } from '@repo/engine/testing';
import type { BaseNode, ValueSource } from '@repo/engine/nodes';
import { parseTokenId, type MaterializedToken } from '@repo/engine/tokens';
import { WorkspaceTesting } from '../../../src/testing';
import { WorkspaceActionRunner } from '../../../src/mutations/WorkspaceActionRunner';
import { planValueSourcePreviews } from '../../../src/operations/values/planValueSourcePreviews';
import {
  consumersForChangedPaths,
  propagateAllValueSources,
  propagateConsumerValueSources,
} from '../../../src/operations/values/propagateValueSources';

type Doc = Awaited<ReturnType<typeof WorkspaceTesting.open>>;

const color = fc.constantFrom('#000000', '#ffffff', '#c04020', '{paper}');
const source = fc.record({
  source: fc.constantFrom('{ink}', '{paper}', '{gone}', '#334455'),
  modifier: fc.option(
    fc.constant({ type: 'alpha', value: '0.4', space: 'srgb' } as const),
    { nil: undefined },
  ),
});
const paint = fc.record({
  opacity: fc.constantFrom(1, 0.5),
  bound: fc.option(source, { nil: undefined }),
  /** A gradient, whose last stop is what `bound` drives. */
  gradient: fc.boolean(),
  boundOpacity: fc.option(fc.constantFrom('{soft}', '0.3'), { nil: undefined }),
});
const look = fc.record({
  type: fc.constantFrom('rect' as const, 'ellipse' as const, 'text' as const),
  fills: fc.array(paint, { minLength: 1, maxLength: 2 }),
  strokes: fc.array(paint, { maxLength: 1 }),
  boundWidth: fc.boolean(),
});
const scenario = fc.record({
  looks: fc.array(look, { minLength: 1, maxLength: 3 }),
  layers: fc.array(
    fc.record({
      look: fc.nat(2),
      theme: fc.constantFrom(null, 'dark', 'own' as const),
      // Items of one look carry the same ids, or ids of their own.
      ownIds: fc.boolean(),
      width: fc.constantFrom(100, 40),
      // The fill that holds something else than its source gives.
      stale: fc.constantFrom(null, 0, 1),
    }),
    { minLength: 3, maxLength: 8 },
  ),
  change: fc.oneof(
    // Breaks the bindings that name it.
    fc.record({
      set: fc.constant('base'),
      path: fc.constantFrom('paper', 'soft'),
      value: fc.constant(null),
    }),
    // Repairs the bindings that name it.
    fc.record({
      set: fc.constant('base'),
      path: fc.constant('gone'),
      value: color,
    }),
    fc.record({
      set: fc.constantFrom('base', 'dark'),
      path: fc.constant('ink'),
      value: color,
    }),
    fc.record({
      set: fc.constant('base'),
      path: fc.constant('paper'),
      value: color.filter((value) => value !== '{paper}'),
    }),
    fc.record({
      set: fc.constant('base'),
      path: fc.constant('soft'),
      value: fc.constantFrom('0.2', '0.7', '1'),
    }),
  ),
});
type Scenario = typeof scenario extends fc.Arbitrary<infer T> ? T : never;

function token(set: string, path: string, value: string): MaterializedToken {
  const id = parseTokenId(`${set}-${path}`);
  const type = path === 'soft' ? ('opacity' as const) : ('color' as const);
  return {
    id,
    setId: set,
    path,
    name: path,
    type,
    value: { type, source: value },
  } as MaterializedToken;
}

const BLACK = { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } } as const;
const GRADIENT = {
  type: 'linear-gradient',
  angle: 90,
  stops: [
    { id: 'start', position: 0, color: { r: 1, g: 1, b: 1, a: 1 } },
    { id: 'end', position: 1, color: BLACK.color },
  ],
} as const;

function layer(
  id: string,
  look: Scenario['looks'][number],
  own: Scenario['layers'][number],
): BaseNode {
  const sources: Record<string, ValueSource> = {};
  const items = (collection: 'fill' | 'stroke', paints: typeof look.fills) =>
    paints.map(({ opacity, bound, gradient, boundOpacity }, index) => {
      const referenceId = `${own.ownIds ? id : 'look'}-${collection}-${index}`;
      if (bound)
        sources[
          `${collection}:${referenceId}:${gradient ? 'paint-stop:"end"' : 'paint'}`
        ] = {
          source: bound.source,
          ...(bound.modifier && { modifier: bound.modifier }),
        };
      if (boundOpacity)
        sources[`${collection}:${referenceId}:opacity`] = {
          source: boundOpacity,
        };
      return {
        referenceId,
        paint: gradient ? GRADIENT : BLACK,
        opacity,
        visible: true,
        ...(collection === 'stroke' && {
          weight: { kind: 'uniform', value: 1 },
          alignment: 'inside',
        }),
      };
    });
  const fills = items('fill', look.fills);
  const strokes = items('stroke', look.strokes);
  if (look.boundWidth) sources['transform:width'] = { source: '12' };
  const node = createTestNode(look.type, {
    transform: { x: 0, y: 0, width: own.width, height: 20, rotation: 0 },
    fills: { fills },
    ...(strokes.length > 0 && { strokes: { strokes } }),
    valueSources: { sources },
    ...(own.theme === 'own' && {
      themeOverrides: { overrides: { scheme: 'dark' } },
    }),
  } as never);
  node.id = id;
  return node;
}

async function act(
  doc: Doc,
  run: Parameters<WorkspaceActionRunner['run']>[1],
): Promise<unknown> {
  const result = await new WorkspaceActionRunner(doc).run('Act', run);
  if (!result.ok) throw result.error.cause;
  return result.value;
}

async function build(input: Scenario): Promise<Doc> {
  const doc = await WorkspaceTesting.open({
    workspaceId: crypto.randomUUID(),
  });
  for (const id of ['base', 'dark'])
    doc.tokenStore.addSet({ id, name: id, tokens: {} });
  for (const [set, path, value] of [
    ['base', 'ink', '#000000'],
    ['base', 'paper', '#eeeeee'],
    ['base', 'soft', '0.6'],
    ['dark', 'ink', '#fafafa'],
  ] as const) {
    const next = token(set, path, value);
    doc.tokenStore.setToken(set, next.id, next);
  }
  doc.tokenThemeStore.createGroup({ id: 'scheme', name: 'Scheme' });
  for (const [id, status] of [
    ['light', 'disabled'],
    ['dark', 'enabled'],
  ] as const)
    doc.tokenThemeStore.createTokenTheme({
      id,
      name: id,
      groupId: 'scheme',
      sets: [
        { setId: 'base', status: 'enabled' },
        { setId: 'dark', status },
      ],
    });
  doc.tokenThemeStore.selectTokenTheme('scheme', 'light');
  const graph = doc.getPages()[0]!.sceneGraph;
  const dark = createTestNode('frame', {
    themeOverrides: { overrides: { scheme: 'dark' } },
  });
  dark.id = 'dark-frame';
  graph.addNode(dark);
  input.layers.forEach((own, index) =>
    graph.addNode(
      layer(`layer-${index}`, input.looks[own.look % input.looks.length]!, own),
      own.theme === 'dark' ? dark.id : undefined,
    ),
  );
  await act(doc, (mutation) => propagateAllValueSources(doc, mutation));
  input.layers.forEach(({ stale }, index) => {
    const id = `layer-${index}`;
    const fill = graph.getNode(id)!.components.fills!.fills[stale ?? 0];
    if (stale !== null && fill)
      graph.updateCollectionItem(id, 'fills', fill.referenceId!, {
        paint: { type: 'solid', color: { r: 1, g: 0, b: 1, a: 1 } },
      });
  });
  return doc;
}

const stateOf = (doc: Doc) => {
  const graph = doc.getPages()[0]!.sceneGraph;
  return {
    layers: [...graph.getAllNodes().values()].map((node) => [
      node.id,
      node.type === 'text'
        ? { ...node.components, text: undefined }
        : node.components,
    ]),
    diagnostics: doc.valueSourceIndex
      .getAllConsumers()
      .map((address) => [
        address.sceneTarget,
        address.bindingTarget,
        doc.propertySourceDiagnostics.get(address)?.code ?? null,
      ]),
  };
};

describe('layers with alike paints', () => {
  it.prop([scenario], { numRuns: 60 })(
    'get what each of them gets alone, in the preview too',
    async (input) => {
      const together = await build(input);
      const alone = await build(input);
      try {
        const before = stateOf(together);
        const { set, path, value } = input.change;
        const next = token(set, path, value ?? '#777777');
        const paths = new Set([path]);
        const owner = Symbol('preview');
        const draft = together.tokenStore.getPreviewStore().forOwner(owner);
        draft.set(next);
        const affected = [
          ...together.tokenStore.getAffectedTokenPaths(paths, {
            previewSelection: { kind: 'owner', owner },
          }),
        ];
        const page = together.getPages()[0]!;
        const preview = planValueSourcePreviews(together, affected, {
          previewSelection: { kind: 'owner', owner },
        })!.get(page.id);
        const previewed = [...page.sceneGraph.getAllNodes().values()].map(
          (node) => [
            node.id,
            {
              fills: node.components.fills,
              strokes: node.components.strokes,
              ...preview?.get(node.id),
            },
          ],
        );
        draft.clear();

        const settle = (doc: Doc, oneByOne: boolean) =>
          act(doc, (mutation) => {
            if (value === null) mutation.tokens().removeToken(next.id);
            else mutation.tokens().setToken(set, next.id, next);
            const consumers = consumersForChangedPaths(doc, paths);
            return oneByOne
              ? consumers.flatMap((consumer) =>
                  propagateConsumerValueSources(doc, mutation, [consumer]),
                )
              : propagateConsumerValueSources(doc, mutation, consumers);
          });
        const steps = together.undo.undoStackLength;
        const results = await settle(together, false);
        expect(results).toEqual(await settle(alone, true));
        expect(stateOf(together)).toEqual(stateOf(alone));
        // Only an existing token is previewed, and not its removal.
        if (path !== 'gone' && value !== null)
          expect(
            [...page.sceneGraph.getAllNodes().values()].map(
              ({ id, components: { fills, strokes } }) => [
                id,
                { fills, strokes },
              ],
            ),
          ).toEqual(
            previewed.map(([id, patch]) => {
              const { fills, strokes } = patch as BaseNode['components'];
              return [id, { fills, strokes }];
            }),
          );
        // The value it had already leaves nothing to undo.
        if (together.undo.undoStackLength === steps) return;
        await Promise.all([together.undo.undo(), alone.undo.undo()]);
        expect(stateOf(together)).toEqual(stateOf(alone));
        expect(stateOf(together).layers).toEqual(before.layers);
      } finally {
        await together.destroy();
        await alone.destroy();
      }
    },
  );
});
