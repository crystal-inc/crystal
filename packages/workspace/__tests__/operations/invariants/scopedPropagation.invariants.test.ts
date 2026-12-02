/**
 * Scoped Token propagation writes exactly the document a full propagation
 * writes. Two identical documents take the same Token store change; one
 * re-resolves only the consumers `propagateChangedValueSources` derives from
 * the change, the other every consumer. Every node must end identical.
 */
import { describe, expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import { createTestNode } from '@repo/engine/testing';
import { parseTokenId, type TokenSetStatus } from '@repo/engine/tokens';
import { WorkspaceTesting } from '../../../src/testing';
import { WorkspaceActionRunner } from '../../../src/mutations/WorkspaceActionRunner';
import type { WorkspaceMutationContext } from '../../../src/mutations';
import {
  captureValueSourceResolutions,
  propagateAllValueSources,
  propagateChangedValueSources,
} from '../../../src/operations/values/propagateValueSources';
import { setNodeTokenThemeOverride } from '../../../src/operations/tokenThemes';

type Doc = Awaited<ReturnType<typeof WorkspaceTesting.open>>;

const PATHS = ['a', 'b', 'c', 'd', 'e'] as const;
const SETS = ['s0', 's1', 's2'] as const;
const THEMES = ['light', 'dark'] as const;
const STATUSES: readonly TokenSetStatus[] = ['enabled', 'reference-only', 'disabled'];

const tokenSource = fc.oneof(
  { arbitrary: fc.integer({ min: 0, max: 40 }).map(String), weight: 3 },
  { arbitrary: fc.constantFrom(...PATHS).map((path) => `{${path}} + 1`), weight: 1 },
  { arbitrary: fc.constantFrom(...PATHS).map((path) => `{${path}}`), weight: 1 },
);
const consumerSource = fc.oneof(
  fc.integer({ min: 1, max: 9 }).map(String),
  fc.constant('2rem'),
  fc.constantFrom(...PATHS).map((path) => `{${path}}`),
  fc.constantFrom(...PATHS).map((path) => `{${path}} * 2`),
);
const setTokens = fc.dictionary(fc.constantFrom(...PATHS), tokenSource, { minKeys: 2, maxKeys: 5 });
const themeSets = fc.dictionary(fc.constantFrom(...SETS), fc.constantFrom(...STATUSES), { maxKeys: 3 });

const scenario = fc.record({
  sets: fc.tuple(setTokens, setTokens, setTokens),
  manual: fc.tuple(...SETS.map(() => fc.constantFrom(...STATUSES))),
  themes: fc.tuple(themeSets, themeSets),
  active: fc.option(fc.constantFrom(...THEMES), { nil: null }),
  consumers: fc.array(
    fc.record({ source: consumerSource, override: fc.option(fc.constantFrom(...THEMES), { nil: null }) }),
    { minLength: 4, maxLength: 10 },
  ),
});

const change = fc.oneof(
  fc.record({ kind: fc.constant('token' as const), set: fc.constantFrom(...SETS), path: fc.constantFrom(...PATHS), source: tokenSource }),
  fc.record({ kind: fc.constant('remove-token' as const), set: fc.constantFrom(...SETS), path: fc.constantFrom(...PATHS) }),
  fc.record({ kind: fc.constant('manual' as const), set: fc.constantFrom(...SETS), status: fc.constantFrom(...STATUSES) }),
  fc.record({ kind: fc.constant('reorder' as const), order: fc.shuffledSubarray([...SETS], { minLength: 3, maxLength: 3 }) }),
  fc.record({ kind: fc.constant('select' as const), theme: fc.option(fc.constantFrom(...THEMES), { nil: null }) }),
  fc.record({ kind: fc.constant('theme' as const), theme: fc.constantFrom(...THEMES), sets: themeSets }),
  fc.record({ kind: fc.constant('remove-set' as const), set: fc.constantFrom(...SETS) }),
  fc.record({ kind: fc.constant('base-font' as const), size: fc.constantFrom(12, 16, 20) }),
);

type Scenario = typeof scenario extends fc.Arbitrary<infer T> ? T : never;
type Change = typeof change extends fc.Arbitrary<infer T> ? T : never;

function writeToken(doc: Doc, setId: string, path: string, source: string): void {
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

async function act(doc: Doc, fn: (mutation: WorkspaceMutationContext) => unknown): Promise<void> {
  const result = await new WorkspaceActionRunner(doc).run('Act', fn);
  if (!result.ok) throw result.error.cause;
}

async function build(id: string, input: Scenario): Promise<Doc> {
  const doc = await WorkspaceTesting.open({ workspaceId: id });
  SETS.forEach((setId, index) => {
    doc.tokenStore.addSet({ id: setId, name: setId, tokens: {} }, { status: input.manual[index] });
    for (const [path, source] of Object.entries(input.sets[index]!)) writeToken(doc, setId, path, source);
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
  if (input.active) doc.tokenThemeStore.selectTokenTheme('scheme', input.active);
  const graph = doc.getPages()[0]!.sceneGraph;
  input.consumers.forEach(({ source, override }, index) => {
    const parent = createTestNode('frame', {
      ...(override ? { themeOverrides: { overrides: { scheme: override } } } : {}),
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

function apply(doc: Doc, mutation: WorkspaceMutationContext, step: Change): void {
  const store = mutation.tokens();
  switch (step.kind) {
    case 'token':
      writeToken(doc, step.set, step.path, step.source);
      return;
    case 'remove-token':
      if (store.getToken(parseTokenId(`${step.set}-${step.path}`))) store.removeToken(parseTokenId(`${step.set}-${step.path}`));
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
  }
}

function nodes(doc: Doc): string {
  const graph = doc.getPages()[0]!.sceneGraph;
  return JSON.stringify([...graph.getAllNodes()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, node]) => node.components));
}

describe('scoped Token propagation', () => {
  it.prop([scenario, fc.array(change, { minLength: 1, maxLength: 3 })], { numRuns: 80 })(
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
      scenario,
      fc.array(
        fc.record({ index: fc.nat(9), theme: fc.option(fc.constantFrom(...THEMES), { nil: null }) }),
        { minLength: 1, maxLength: 3 },
      ),
    ],
    { numRuns: 40 },
  )('a node Theme override writes the same document as propagating every consumer', async (input, overrides) => {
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
          if (theme) graph.updateComponent(nodeId, 'themeOverrides', { overrides: { scheme: theme } });
          else if (graph.getNode(nodeId)?.components.themeOverrides) graph.removeComponent(nodeId, 'themeOverrides');
          propagateAllValueSources(full, mutation);
        });
      }
      expect(nodes(scoped)).toBe(nodes(full));
    } finally {
      await scoped.destroy();
      await full.destroy();
    }
  }, 120_000);
});
