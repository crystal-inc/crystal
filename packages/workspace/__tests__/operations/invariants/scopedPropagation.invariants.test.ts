/**
 * Scoped Token propagation writes exactly the document a full propagation
 * writes. Two identical documents take the same Token store change; one
 * re-resolves only the consumers `propagateChangedValueSources` derives from
 * the change, the other every consumer. Every node must end identical. The
 * diagnostics an undo or redo leaves are held to the same rule.
 */
import { describe, expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import { createTestNode } from '@repo/engine/testing';
import { componentFieldTarget, type PropertyTarget } from '@repo/engine/nodes';
import {
  componentLayerId,
  type InstancePropertyOverride,
} from '@repo/engine/scene';
import { parseTokenId, type TokenSetStatus } from '@repo/engine/tokens';
import { WorkspaceTesting } from '../../../src/testing';
import { WorkspaceActionRunner } from '../../../src/mutations/WorkspaceActionRunner';
import type { WorkspaceMutationContext } from '../../../src/mutations';
import {
  captureValueSourceResolutions,
  propagateAllValueSources,
  propagateChangedValueSources,
  reconcileAllPropertySourceDiagnostics,
} from '../../../src/operations/values/propagateValueSources';
import { setPropertySource } from '../../../src/operations/values/setPropertySource';
import { setNodeTokenThemeOverride } from '../../../src/operations/tokenThemes';
import { settleComponentSourceScope } from '../../../src/operations/values/componentSourceScope';
import {
  planResetInstanceTargets,
  resetInstanceTargets,
} from '../../../src/operations/resetInstanceTargets';
import { setComponentPropertyRef } from '../../../src/operations/setComponentPropertyRef';
import { removeNodesPreservingComponentInstances } from '../../../src/operations/removeNodesPreservingComponentInstances';

type Doc = Awaited<ReturnType<typeof WorkspaceTesting.open>>;

const PATHS = ['a', 'b', 'c', 'd', 'e'] as const;
const SETS = ['s0', 's1', 's2'] as const;
const THEMES = ['light', 'dark'] as const;
const STATUSES: readonly TokenSetStatus[] = [
  'enabled',
  'reference-only',
  'disabled',
];

const tokenSource = fc.oneof(
  { arbitrary: fc.integer({ min: 0, max: 40 }).map(String), weight: 3 },
  {
    arbitrary: fc.constantFrom(...PATHS).map((path) => `{${path}} + 1`),
    weight: 1,
  },
  {
    arbitrary: fc.constantFrom(...PATHS).map((path) => `{${path}}`),
    weight: 1,
  },
);
const consumerSource = fc.oneof(
  fc.integer({ min: 1, max: 9 }).map(String),
  fc.constant('2rem'),
  fc.constantFrom(...PATHS).map((path) => `{${path}}`),
  fc.constantFrom(...PATHS).map((path) => `{${path}} * 2`),
);
const setTokens = fc.dictionary(fc.constantFrom(...PATHS), tokenSource, {
  minKeys: 2,
  maxKeys: 5,
});
const themeSets = fc.dictionary(
  fc.constantFrom(...SETS),
  fc.constantFrom(...STATUSES),
  { maxKeys: 3 },
);

const scenario = fc.record({
  sets: fc.tuple(setTokens, setTokens, setTokens),
  manual: fc.tuple(...SETS.map(() => fc.constantFrom(...STATUSES))),
  themes: fc.tuple(themeSets, themeSets),
  active: fc.option(fc.constantFrom(...THEMES), { nil: null }),
  consumers: fc.array(
    // `blue` joins and leaves the Group as a step: until then the override dangles.
    fc.record({
      source: consumerSource,
      override: fc.option(fc.constantFrom(...THEMES, 'blue'), { nil: null }),
    }),
    { minLength: 4, maxLength: 10 },
  ),
});

const change = fc.oneof(
  fc.record({
    kind: fc.constant('token' as const),
    set: fc.constantFrom(...SETS),
    path: fc.constantFrom(...PATHS),
    source: tokenSource,
  }),
  fc.record({
    kind: fc.constant('remove-token' as const),
    set: fc.constantFrom(...SETS),
    path: fc.constantFrom(...PATHS),
  }),
  fc.record({
    kind: fc.constant('manual' as const),
    set: fc.constantFrom(...SETS),
    status: fc.constantFrom(...STATUSES),
  }),
  fc.record({
    kind: fc.constant('reorder' as const),
    order: fc.shuffledSubarray([...SETS], { minLength: 3, maxLength: 3 }),
  }),
  fc.record({
    kind: fc.constant('select' as const),
    theme: fc.option(fc.constantFrom(...THEMES), { nil: null }),
  }),
  fc.record({
    kind: fc.constant('theme' as const),
    theme: fc.constantFrom(...THEMES),
    sets: themeSets,
  }),
  fc.record({
    kind: fc.constant('remove-set' as const),
    set: fc.constantFrom(...SETS),
  }),
  fc.record({
    kind: fc.constant('base-font' as const),
    size: fc.constantFrom(12, 16, 20),
  }),
  fc.record({ kind: fc.constant('blue-joins' as const), sets: themeSets }),
  fc.record({ kind: fc.constant('blue-leaves' as const) }),
);

type Scenario = typeof scenario extends fc.Arbitrary<infer T> ? T : never;
type Change = typeof change extends fc.Arbitrary<infer T> ? T : never;

function writeToken(
  doc: Doc,
  setId: string,
  path: string,
  source: string,
): void {
  const tokenId = parseTokenId(`${setId}-${path}`);
  doc.tokenStore.setToken(setId, tokenId, {
    id: tokenId,
    setId,
    path,
    name: path,
    type: 'number',
    value: { type: 'number', source },
  });
}

function themeConfig(sets: Readonly<Record<string, TokenSetStatus>>) {
  return Object.entries(sets).map(([setId, status]) => ({ setId, status }));
}

async function act(
  doc: Doc,
  fn: (mutation: WorkspaceMutationContext) => unknown,
): Promise<void> {
  const result = await new WorkspaceActionRunner(doc).run('Act', fn);
  if (!result.ok) throw result.error.cause;
}

async function build(id: string, input: Scenario): Promise<Doc> {
  const doc = await WorkspaceTesting.open({ workspaceId: id });
  SETS.forEach((setId, index) => {
    doc.tokenStore.addSet(
      { id: setId, name: setId, tokens: {} },
      { status: input.manual[index] },
    );
    for (const [path, source] of Object.entries(input.sets[index]!))
      writeToken(doc, setId, path, source);
  });
  doc.tokenThemeStore.createGroup({ id: 'scheme', name: 'Scheme' });
  THEMES.forEach((themeId, index) => {
    doc.tokenThemeStore.createTokenTheme({
      id: themeId,
      name: themeId,
      groupId: 'scheme',
      sets: themeConfig(input.themes[index]!),
    });
  });
  if (input.active)
    doc.tokenThemeStore.selectTokenTheme('scheme', input.active);
  const graph = doc.getPages()[0]!.sceneGraph;
  input.consumers.forEach(({ source, override }, index) => {
    const parent = createTestNode('frame', {
      ...(override
        ? { themeOverrides: { overrides: { scheme: override } } }
        : {}),
    });
    parent.id = `frame-${index}`;
    const child = createTestNode('rect', {
      valueSources: { sources: { 'transform:width': { source } } },
    });
    child.id = `rect-${index}`;
    graph.addNode(parent);
    graph.addNode(child, parent.id);
  });
  await act(doc, (mutation) => propagateAllValueSources(doc, mutation));
  return doc;
}

function apply(
  doc: Doc,
  mutation: WorkspaceMutationContext,
  step: Change,
): void {
  const store = mutation.tokens();
  switch (step.kind) {
    case 'token':
      writeToken(doc, step.set, step.path, step.source);
      return;
    case 'remove-token':
      if (store.getToken(parseTokenId(`${step.set}-${step.path}`)))
        store.removeToken(parseTokenId(`${step.set}-${step.path}`));
      return;
    case 'manual':
      store.setTokenSetStatus(step.set, step.status);
      return;
    case 'reorder':
      store.reorderSets(step.order.filter((setId) => store.getSet(setId)));
      return;
    case 'select':
      if (step.theme) store.setActiveTokenTheme('scheme', step.theme);
      else store.clearActiveTokenTheme('scheme');
      return;
    case 'theme':
      store.updateTokenTheme(step.theme, { sets: themeConfig(step.sets) });
      return;
    case 'remove-set':
      store.removeSet(step.set);
      return;
    case 'base-font':
      store.setBaseFontSize(step.size);
      return;
    case 'blue-joins': {
      if (!store.getTokenTheme('blue'))
        store.addTokenTheme({
          id: 'blue',
          name: 'blue',
          groupId: 'scheme',
          sets: themeConfig(step.sets),
        });
      const themeIds = store.getTokenThemeGroup('scheme')?.themeIds ?? [];
      if (!themeIds.includes('blue'))
        store.updateTokenThemeGroup('scheme', {
          themeIds: [...themeIds, 'blue'],
        });
      return;
    }
    case 'blue-leaves': {
      const themeIds = store.getTokenThemeGroup('scheme')?.themeIds ?? [];
      store.updateTokenThemeGroup('scheme', {
        themeIds: themeIds.filter((id) => id !== 'blue'),
      });
    }
  }
}

/** Every node's components; a node a detach created is matched by content, its id being generated. */
function nodes(doc: Doc): string {
  const graph = doc.getPages()[0]!.sceneGraph;
  return JSON.stringify(
    [...graph.getAllNodes()]
      .map(
        ([id, node]) =>
          (/^\d+$/.test(id) ? '' : id) + JSON.stringify(node.components),
      )
      .sort(),
  );
}

describe('scoped Token propagation', () => {
  it.prop([scenario, fc.array(change, { minLength: 1, maxLength: 3 })], {
    numRuns: 80,
  })(
    'writes the same document as propagating every consumer',
    async (input, steps) => {
      const id = `${Math.random()}`;
      const scoped = await build(`scoped-${id}`, input);
      const full = await build(`full-${id}`, input);
      try {
        expect(nodes(scoped)).toBe(nodes(full));
        await act(scoped, (mutation) => {
          const before = captureValueSourceResolutions(scoped);
          for (const step of steps) apply(scoped, mutation, step);
          propagateChangedValueSources(scoped, mutation, before);
        });
        await act(full, (mutation) => {
          for (const step of steps) apply(full, mutation, step);
          propagateAllValueSources(full, mutation);
        });
        expect(nodes(scoped)).toBe(nodes(full));
      } finally {
        await scoped.destroy();
        await full.destroy();
      }
    },
    120_000,
  );
  it.prop(
    [
      // Setting an override refuses a node that already names a dangling Theme.
      scenario.map((input) => ({
        ...input,
        consumers: input.consumers.map((consumer) => ({
          ...consumer,
          override: consumer.override === 'blue' ? null : consumer.override,
        })),
      })),
      fc.array(
        fc.record({
          index: fc.nat(9),
          theme: fc.option(fc.constantFrom(...THEMES), { nil: null }),
        }),
        { minLength: 1, maxLength: 3 },
      ),
    ],
    { numRuns: 40 },
  )(
    'a node Theme override writes the same document as propagating every consumer',
    async (input, overrides) => {
      const id = `${Math.random()}`;
      const scoped = await build(`scoped-override-${id}`, input);
      const full = await build(`full-override-${id}`, input);
      try {
        for (const { index, theme } of overrides) {
          const nodeId = `frame-${index % input.consumers.length}`;
          const pageId = scoped.getPages()[0]!.id;
          await act(scoped, (mutation) => {
            const result = setNodeTokenThemeOverride(scoped, mutation, {
              pageId,
              sceneTarget: { kind: 'node', nodeId },
              groupId: 'scheme',
              themeId: theme,
            });
            if (!result.ok) throw new Error(JSON.stringify(result));
          });
          await act(full, (mutation) => {
            const graph = mutation.scene(full.getPages()[0]!.id);
            if (theme)
              graph.updateComponent(nodeId, 'themeOverrides', {
                overrides: { scheme: theme },
              });
            else if (graph.getNode(nodeId)?.components.themeOverrides)
              graph.removeComponent(nodeId, 'themeOverrides');
            propagateAllValueSources(full, mutation);
          });
        }
        expect(nodes(scoped)).toBe(nodes(full));
      } finally {
        await scoped.destroy();
        await full.destroy();
      }
    },
    120_000,
  );
});

/*
 * Component structure: a chain s0 ← s1 ← s2 ← s3, where each of s1..s3 holds a
 * nested instance slot of the set before it (plain, or bound to an
 * instanceSwap property), and two side sets that nothing places by default:
 * x0 (slot of s0) and x1 (slot of x0). Physical instances of the chain sets,
 * each under a wrapper frame, swap their slot to x0, x1 or the default
 * (through a layer override or a property value) and carry bound overrides on
 * layer paths that cross up to two slots, so the only way a Theme scope on a
 * side set reaches them is through the swap. Theme overrides land on any of
 * those nodes, and swaps change between them: the scope must follow the live
 * swap, not the one it saw first.
 */
interface SetShape {
  readonly id: string;
  readonly slot: string | null;
}
const SETS_SHAPE: readonly SetShape[] = [
  { id: 's0', slot: null },
  { id: 's1', slot: 's0' },
  { id: 's2', slot: 's1' },
  { id: 's3', slot: 's2' },
  { id: 'x0', slot: 's0' },
  { id: 'x1', slot: 'x0' },
];
const CHAIN = 4;
const INSTANCE_COUNT = 4;
const LAYER = (id: string) => componentLayerId(id);
/** What a slot's source override writes: its set and its variant. */
const SWAP_PROPERTIES: readonly PropertyTarget[] = [
  componentFieldTarget('instance', ['componentSetId']),
  componentFieldTarget('instance', ['variantId']),
];
const LAYER_SOURCES = ['{size}', '{alt}', '{size} * 0.5', '0.3'] as const;

/** Paths that resolve under every swap: a slot of s1 may show s0 (no slot of
 * its own); one of s2/s3 shows s1, s2, x0 or x1, which all hold one. */
function layerPaths(owner: number): readonly (readonly string[])[] {
  const depth = owner === 0 ? 0 : owner === 1 ? 1 : 2;
  const paths: string[][] = [];
  for (let slots = 0; slots <= depth; slots++)
    for (const layer of ['l0', 'l1'])
      paths.push([...Array<string>(slots).fill('slot'), layer]);
  return paths;
}

const swapConfig = fc.record({
  kind: fc.constantFrom(
    'none' as const,
    'override' as const,
    'property' as const,
  ),
  target: fc.constantFrom('x0', 'x1', 'default'),
});
type SwapConfig = typeof swapConfig extends fc.Arbitrary<infer T> ? T : never;
const swapTarget = (owner: number, target: SwapConfig['target']) =>
  target === 'default' ? SETS_SHAPE[owner]!.slot! : target;

/** Layers that may start dark, so a swap between sources moves what a binding reads. */
const DARK_CANDIDATES = SETS_SHAPE.flatMap(({ id }, set) =>
  (set >= CHAIN ? [`${id}-v`, `${id}-v2`] : [id]).flatMap((prefix) => [
    `${prefix}-l0`,
    `${prefix}-l1`,
  ]),
);

const componentScenario = fc.record({
  dark: fc.subarray(DARK_CANDIDATES),
  slotModes: fc.array(fc.constantFrom('plain', 'property'), {
    minLength: CHAIN - 1,
    maxLength: CHAIN - 1,
  }),
  sources: fc.array(fc.constantFrom(...LAYER_SOURCES), {
    minLength: SETS_SHAPE.length * 2,
    maxLength: SETS_SHAPE.length * 2,
  }),
  instances: fc.array(
    fc
      .oneof(
        { arbitrary: fc.constant(0), weight: 1 },
        { arbitrary: fc.integer({ min: 1, max: CHAIN - 1 }), weight: 4 },
      )
      .chain((set) =>
        fc.record({
          set: fc.constant(set),
          swap: swapConfig,
          late: fc.boolean(),
          bindings: fc.array(
            fc.record({
              path: fc.constantFrom(...layerPaths(set)),
              source: fc.constantFrom(...LAYER_SOURCES),
            }),
            { minLength: 1, maxLength: 3 },
          ),
        }),
      ),
    { minLength: INSTANCE_COUNT, maxLength: INSTANCE_COUNT },
  ),
});
type ComponentScenario =
  typeof componentScenario extends fc.Arbitrary<infer T> ? T : never;

const setNodes = ({ id, slot }: SetShape) => [
  id,
  `${id}-v`,
  `${id}-l0`,
  `${id}-l1`,
  ...(slot ? [`${id}-slot`] : []),
];
const OVERRIDE_TARGETS = [
  ...SETS_SHAPE.slice(0, CHAIN).flatMap(setNodes),
  ...Array.from({ length: INSTANCE_COUNT }, (_, index) => [
    `i${index}`,
    `w${index}`,
  ]).flat(),
];
/** Side sets carry a second variant, so their default can move between two. */
const SIDE_SETS = SETS_SHAPE.slice(CHAIN).map(({ id }) => id);
/** Layers reached only through a swap, the ones a bound override's chain reads. */
const SIDE_TARGETS = SIDE_SETS.flatMap((id) =>
  ['v', 'v2'].flatMap((variant) => [
    `${id}-${variant}-l0`,
    `${id}-${variant}-l1`,
    `${id}-${variant}-slot`,
  ]),
);
const componentStep = fc.oneof(
  {
    arbitrary: fc.record({
      kind: fc.constant('override' as const),
      nodeId: fc.oneof(
        fc.constantFrom(...OVERRIDE_TARGETS),
        fc.constantFrom(...SIDE_TARGETS),
      ),
      theme: fc.option(fc.constantFrom(...THEMES), { nil: null }),
    }),
    weight: 3,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('swap' as const),
      index: fc.nat(INSTANCE_COUNT - 1),
      swap: swapConfig,
    }),
    weight: 1,
  },
  // A reset of the instance's swap overrides on its slot.
  {
    arbitrary: fc.record({
      kind: fc.constant('reset' as const),
      index: fc.nat(INSTANCE_COUNT - 1),
    }),
    weight: 2,
  },
  // A chain set's slot bound to, or unbound from, its swap property.
  {
    arbitrary: fc.record({
      kind: fc.constant('ref' as const),
      set: fc.integer({ min: 1, max: CHAIN - 1 }),
      bound: fc.boolean(),
    }),
    weight: 2,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('default' as const),
      set: fc.constantFrom(...SIDE_SETS),
      variant: fc.constantFrom('v', 'v2'),
    }),
    weight: 1,
  },
  // A removal of a side set's default variant, or of a whole side set.
  {
    arbitrary: fc.record({
      kind: fc.constant('remove' as const),
      set: fc.constantFrom(...SIDE_SETS),
      whole: fc.boolean(),
    }),
    weight: 1,
  },
);

function addThemedTokens(doc: Doc): void {
  for (const [setId, size, alt] of [
    ['light-set', '0.2', '0.9'],
    ['dark-set', '0.6', '0.1'],
  ] as const) {
    doc.tokenStore.addSet({ id: setId, name: setId, tokens: {} });
    for (const [path, source] of [
      ['size', size],
      ['alt', alt],
    ] as const) {
      const tokenId = parseTokenId(`${setId}-${path}`);
      doc.tokenStore.setToken(setId, tokenId, {
        id: tokenId,
        setId,
        path,
        name: path,
        type: 'number',
        value: { type: 'number', source },
      });
    }
  }
  doc.tokenThemeStore.createGroup({ id: 'scheme', name: 'Scheme' });
  for (const [id, enabled, disabled] of [
    ['light', 'light-set', 'dark-set'],
    ['dark', 'dark-set', 'light-set'],
  ] as const) {
    doc.tokenThemeStore.createTokenTheme({
      id,
      name: id,
      groupId: 'scheme',
      sets: [
        { setId: enabled, status: 'enabled' },
        { setId: disabled, status: 'disabled' },
      ],
    });
  }
}

/** The instance's own swap state: overrides on its slot, or its property value. */
function swapComponents(
  instanceSet: number,
  swap: SwapConfig,
  kept: readonly InstancePropertyOverride[],
) {
  const swaps = instanceSet > 0;
  const target = swaps ? swapTarget(instanceSet, swap.target) : '';
  const swapOverrides: InstancePropertyOverride[] =
    swap.kind === 'override' && swaps
      ? [
          {
            layerPath: [LAYER('slot')],
            property: componentFieldTarget('instance', ['componentSetId']),
            value: { kind: 'value', value: target },
          },
          {
            layerPath: [LAYER('slot')],
            property: componentFieldTarget('instance', ['variantId']),
            value: { kind: 'value', value: `${target}-v` },
          },
        ]
      : [];
  return {
    instanceOverrides: {
      properties: [
        ...kept.filter(
          ({ property }) =>
            !(
              property.kind === 'component-field' &&
              property.component === 'instance'
            ),
        ),
        ...swapOverrides,
      ],
    },
    componentProperties: {
      values: (swap.kind === 'property' && swaps
        ? { slot: target }
        : {}) as Record<string, string>,
    },
  };
}

async function buildComponents(
  id: string,
  input: ComponentScenario,
): Promise<Doc> {
  const doc = await WorkspaceTesting.open({ workspaceId: id });
  addThemedTokens(doc);
  doc.tokenThemeStore.selectTokenTheme('scheme', 'light');
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  await doc.atomic('Seed', () => {
    SETS_SHAPE.forEach(({ id: setId, slot: slotSet }, set) => {
      const property =
        set > 0 && set < CHAIN && input.slotModes[set - 1] === 'property';
      const setNode = createTestNode('frame', {
        componentSet: { defaultVariantId: `${setId}-v`, variantAxes: [] },
        ...(property
          ? {
              componentPropertyDefs: {
                definitions: [
                  {
                    id: 'slot',
                    name: 'Slot',
                    type: 'instanceSwap',
                    defaultValue: slotSet!,
                  },
                ],
              },
            }
          : {}),
      });
      setNode.id = setId;
      graph.addNode(setNode);
      const side = set >= CHAIN;
      for (const variantName of side ? ['v', 'v2'] : ['v']) {
        // Chain sets keep their original node ids; a side set's layers carry their variant.
        const prefix = side ? `${setId}-${variantName}` : setId;
        const variant = createTestNode('frame', {
          componentVariant: { coordinates: {} },
        });
        variant.id = `${setId}-${variantName}`;
        graph.addNode(variant, setNode.id);
        for (const layer of [0, 1]) {
          const child = createTestNode('rect', {
            componentLayer: { id: LAYER(`l${layer}`) },
            valueSources: {
              sources: {
                'appearance:opacity': {
                  source: input.sources[set * 2 + layer]!,
                },
              },
            },
          });
          child.id = `${prefix}-l${layer}`;
          graph.addNode(child, variant.id);
        }
        if (slotSet) {
          const slot = createTestNode('frame', {
            componentLayer: { id: LAYER('slot') },
            instance: { componentSetId: slotSet, variantId: `${slotSet}-v` },
            ...(property
              ? { componentPropertyRefs: { mainComponent: 'slot' } }
              : {}),
          });
          slot.id = `${prefix}-slot`;
          graph.addNode(slot, variant.id);
        }
      }
    });
    for (const nodeId of input.dark)
      graph.updateComponent(nodeId, 'themeOverrides', {
        overrides: { scheme: 'dark' },
      });
    input.instances.forEach(({ set, swap, late }, index) => {
      const wrapper = createTestNode('frame');
      wrapper.id = `w${index}`;
      const instance = createTestNode('frame', {
        instance: { componentSetId: `s${set}`, variantId: `s${set}-v` },
        ...swapComponents(
          set,
          late ? { kind: 'none', target: 'default' } : swap,
          [],
        ),
      });
      instance.id = `i${index}`;
      graph.addNode(wrapper);
      graph.addNode(instance, wrapper.id);
    });
  });
  await act(doc, (mutation) => {
    input.instances.forEach(({ bindings }, index) => {
      for (const { path, source } of bindings) {
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: {
            kind: 'instance-layer',
            instanceId: `i${index}`,
            layerPath: path.map(LAYER),
          },
          bindingTarget: { kind: 'appearance', field: 'opacity' },
          authoredSource: source,
        });
      }
    });
    propagateAllValueSources(doc, mutation);
  });
  // A swap made after the indexes saw the instance.
  await act(doc, (mutation) => {
    input.instances.forEach(({ set, swap, late }, index) => {
      if (late) writeSwap(mutation, page.id, `i${index}`, set, swap);
    });
    propagateAllValueSources(doc, mutation);
  });
  return doc;
}

function writeSwap(
  mutation: WorkspaceMutationContext,
  pageId: string,
  nodeId: string,
  set: number,
  swap: SwapConfig,
): void {
  const graph = mutation.scene(pageId);
  const kept =
    graph.getNode(nodeId)?.components.instanceOverrides?.properties ?? [];
  const next = swapComponents(set, swap, kept);
  graph.updateComponent(nodeId, 'instanceOverrides', next.instanceOverrides);
  // Property values merge on update; a swap back to the default removes them.
  if (Object.keys(next.componentProperties.values).length > 0)
    graph.updateComponent(
      nodeId,
      'componentProperties',
      next.componentProperties,
    );
  else if (graph.getNode(nodeId)?.components.componentProperties)
    graph.removeComponent(nodeId, 'componentProperties');
}

type ComponentStep =
  typeof componentStep extends fc.Arbitrary<infer T> ? T : never;

/** One write that changes what some slot renders, through the operation that owns it. */
function applySourceStep(
  doc: Doc,
  mutation: WorkspaceMutationContext,
  input: ComponentScenario,
  step: Exclude<ComponentStep, { kind: 'override' }>,
  scoped: boolean,
): void {
  const pageId = doc.getPages()[0]!.id;
  const graph = mutation.scene(pageId);
  switch (step.kind) {
    case 'swap':
      writeSwap(
        mutation,
        pageId,
        `i${step.index}`,
        input.instances[step.index]!.set,
        step.swap,
      );
      if (scoped)
        settleComponentSourceScope(doc, mutation, [
          { pageId, nodeId: `i${step.index}` },
        ]);
      return;
    case 'reset': {
      // The swap goes; the bound overrides under the slot stay.
      const target = {
        kind: 'instance-layer' as const,
        instanceId: `i${step.index}`,
        layerPath: [LAYER('slot')],
      };
      const plan = planResetInstanceTargets(graph, {
        pageId,
        resets: SWAP_PROPERTIES.map((property) => ({
          kind: 'group' as const,
          target,
          group: { kind: 'property' as const, property },
        })),
      });
      resetInstanceTargets(doc, mutation, plan);
      return;
    }
    case 'ref':
      setComponentPropertyRef(doc, mutation, {
        pageId,
        nodeId: `s${step.set}-slot`,
        field: 'mainComponent',
        defId: step.bound ? 'slot' : null,
      });
      return;
    case 'default':
      // No operation writes a default alone: a patch settles the set it wrote.
      if (
        !graph.getNode(step.set) ||
        !graph.getNode(`${step.set}-${step.variant}`)
      )
        return;
      graph.updateComponent(step.set, 'componentSet', {
        defaultVariantId: `${step.set}-${step.variant}`,
      });
      if (scoped)
        settleComponentSourceScope(doc, mutation, [
          { pageId, nodeId: step.set },
        ]);
      return;
    case 'remove': {
      const set = graph.getNode(step.set)?.components.componentSet;
      if (!set) return;
      if (step.whole) {
        removeNodesPreservingComponentInstances(doc, mutation, {
          pageId,
          nodeIds: [step.set],
        });
      } else if (graph.getChildIds(step.set).length > 1) {
        removeNodesPreservingComponentInstances(doc, mutation, {
          pageId,
          nodeIds: [set.defaultVariantId],
        });
      }
    }
  }
}

describe('scoped Token Theme scope over component instances', () => {
  it.prop(
    [
      componentScenario,
      fc.array(componentStep, { minLength: 1, maxLength: 5 }),
    ],
    { numRuns: 100 },
  )(
    'a node Theme override or a source change writes the same document as propagating every consumer, through swaps',
    async (input, steps) => {
      const id = `${Math.random()}`;
      const scoped = await buildComponents(`scoped-components-${id}`, input);
      const full = await buildComponents(`full-components-${id}`, input);
      try {
        expect(nodes(scoped)).toBe(nodes(full));
        for (const step of steps) {
          if (step.kind === 'override') {
            if (!scoped.getPages()[0]!.sceneGraph.getNode(step.nodeId))
              continue;
            const pageId = scoped.getPages()[0]!.id;
            await act(scoped, (mutation) => {
              const result = setNodeTokenThemeOverride(scoped, mutation, {
                pageId,
                sceneTarget: { kind: 'node', nodeId: step.nodeId },
                groupId: 'scheme',
                themeId: step.theme,
              });
              if (!result.ok) throw new Error(JSON.stringify(result));
            });
            await act(full, (mutation) => {
              const graph = mutation.scene(full.getPages()[0]!.id);
              if (step.theme)
                graph.updateComponent(step.nodeId, 'themeOverrides', {
                  overrides: { scheme: step.theme },
                });
              else if (graph.getNode(step.nodeId)?.components.themeOverrides)
                graph.removeComponent(step.nodeId, 'themeOverrides');
              propagateAllValueSources(full, mutation);
            });
          } else {
            // The scoped document settles through the owner of each write alone.
            await act(scoped, (mutation) =>
              applySourceStep(scoped, mutation, input, step, true),
            );
            await act(full, (mutation) => {
              applySourceStep(full, mutation, input, step, false);
              propagateAllValueSources(full, mutation);
            });
          }
          expect(nodes(scoped)).toBe(nodes(full));
        }
      } finally {
        await scoped.destroy();
        await full.destroy();
      }
    },
    240_000,
  );
});

/** Writes that settle no binding, as a peer's do; undo has to find what they broke. */
const LAYERS = SETS_SHAPE.flatMap((shape) => setNodes(shape).slice(2));
const historyStep = fc.oneof(
  { arbitrary: componentStep, weight: 3 },
  {
    arbitrary: fc.record({
      kind: fc.constant('plain-theme' as const),
      nodeId: fc.constantFrom(...OVERRIDE_TARGETS, ...SIDE_TARGETS),
      dark: fc.boolean(),
      outside: fc.boolean(),
    }),
    weight: 3,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('plain-remove' as const),
      nodeId: fc.oneof(fc.constantFrom('x0', 'x1'), fc.constantFrom(...LAYERS)),
      outside: fc.boolean(),
    }),
    weight: 2,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('plain-move' as const),
      nodeId: fc.constantFrom(...LAYERS, 'i0', 'i1', 'w2'),
      parentId: fc.constantFrom('w0', 'w1', 's0-v', 's1-v', 'x0-v'),
      outside: fc.boolean(),
    }),
    weight: 2,
  },
  {
    arbitrary: fc.record({ kind: fc.constantFrom('undo', 'redo') }),
    weight: 2,
  },
);
type HistoryStep = typeof historyStep extends fc.Arbitrary<infer T> ? T : never;

async function applyHistoryStep(
  doc: Doc,
  input: ComponentScenario,
  step: HistoryStep,
): Promise<void> {
  const pageId = doc.getPages()[0]!.id;
  const graph = doc.getPages()[0]!.sceneGraph;
  const write = async (outside: boolean, fn: () => void) => {
    if (outside) doc.writeOutsideHistory(fn);
    else await doc.atomic('Write', fn);
  };
  switch (step.kind) {
    case 'undo':
      await doc.undo.undoAsync();
      return;
    case 'redo':
      await doc.undo.redoAsync();
      return;
    case 'plain-theme':
      if (graph.getNode(step.nodeId))
        await write(step.outside, () =>
          graph.updateComponent(step.nodeId, 'themeOverrides', {
            overrides: { scheme: step.dark ? 'dark' : 'light' },
          }),
        );
      return;
    case 'plain-remove':
      if (graph.getNode(step.nodeId))
        await write(step.outside, () => graph.removeNode(step.nodeId));
      return;
    case 'plain-move': {
      const above = new Set<string>();
      for (
        let id: string | null | undefined = step.parentId;
        id;
        id = graph.getNode(id)?.parentId
      )
        above.add(id);
      if (
        graph.getNode(step.nodeId) &&
        graph.getNode(step.parentId) &&
        !above.has(step.nodeId)
      )
        await write(step.outside, () =>
          graph.moveNode(step.nodeId, step.parentId),
        );
      return;
    }
    case 'override':
      if (graph.getNode(step.nodeId))
        await act(doc, (mutation) =>
          setNodeTokenThemeOverride(doc, mutation, {
            pageId,
            sceneTarget: { kind: 'node', nodeId: step.nodeId },
            groupId: 'scheme',
            themeId: step.theme,
          }),
        );
      return;
    default: {
      const present =
        step.kind === 'ref'
          ? graph.getNode(`s${step.set}-slot`)
          : 'index' in step
            ? graph.getNode(`i${step.index}`)
            : true;
      if (present)
        await act(doc, (mutation) =>
          applySourceStep(doc, mutation, input, step, true),
        );
    }
  }
}

/** Each diagnosed binding; the generated id of a node a detach created is left out. */
function diagnosed(doc: Doc): string[] {
  return doc.propertySourceDiagnostics
    .getAll()
    .map(({ code, message, consumerAddress }) =>
      JSON.stringify([
        code,
        message,
        consumerAddress.sceneTarget,
        consumerAddress.bindingTarget,
      ]).replaceAll(/"(nodeId|instanceId)":"\d+"/g, '"$1":""'),
    )
    .sort();
}

describe('binding diagnostics after undo and redo', () => {
  it.prop(
    [componentScenario, fc.array(historyStep, { minLength: 2, maxLength: 8 })],
    { numRuns: 100 },
  )(
    'are those of a check of every binding, whatever changed since the last one',
    async (input, steps) => {
      const id = `${Math.random()}`;
      const refreshed = await buildComponents(`refreshed-${id}`, input);
      const checked = await buildComponents(`checked-${id}`, input);
      try {
        for (const doc of [refreshed, checked]) {
          // `{alt}` resolves in the light Theme alone.
          doc.writeOutsideHistory(() =>
            doc.tokenStore.removeToken(parseTokenId('dark-set-alt')),
          );
          doc.undo.clear();
          reconcileAllPropertySourceDiagnostics(doc);
        }
        checked.undo.on('stack-item-popped', () =>
          reconcileAllPropertySourceDiagnostics(checked),
        );
        const both = async (step: HistoryStep) => {
          await applyHistoryStep(refreshed, input, step);
          await applyHistoryStep(checked, input, step);
        };
        const replay = async (kind: 'undo' | 'redo') => {
          await both({ kind });
          expect(diagnosed(refreshed)).toEqual(diagnosed(checked));
        };
        for (const [index, step] of steps.entries()) {
          if (step.kind === 'undo' || step.kind === 'redo') {
            await replay(step.kind);
            continue;
          }
          // Undoing this move visits only what the step changed.
          for (const doc of [refreshed, checked])
            await doc.atomic('Move', () =>
              doc.getPages()[0]!.sceneGraph.updateComponent('w3', 'transform', {
                x: index + 1,
              }),
            );
          await both(step);
          await replay('undo');
          await replay('redo');
        }
      } finally {
        await refreshed.destroy();
        await checked.destroy();
      }
    },
    240_000,
  );
});
