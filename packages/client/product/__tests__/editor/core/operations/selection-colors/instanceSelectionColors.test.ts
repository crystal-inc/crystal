import { textFills, textFillColor, textFillOpacity } from '@test/_textFills';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import {
  captureTextRange,
  createStandaloneTextFragment,
  textFragmentToPmJson,
  textSchema,
  resolveTextRange,
} from '@repo/engine/nodes';
import {
  componentLayerId,
  LocalScene,
  nodeSceneTarget,
  resolveSceneTarget,
  textRangeReferenceForTarget,
} from '@repo/engine/scene';
import { createSetPropertyIntent } from '@repo/engine/operations';
import {
  asPureReference,
  parseBindingTargetKey,
  parseTokenId,
} from '@repo/engine/tokens';
import {
  applyEditIntents,
  propagateValueSources,
  setPropertySource,
  WorkspaceActionRunner,
  WorkspaceDoc,
} from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { collectSelectionColors } from '@/features/editor/core/operations/selection-colors/collectSelectionColors';
import {
  bindSelectionColor,
  SelectionColorEditSession,
} from '@/features/editor/core/operations/selection-colors/SelectionColorEditSession';

const documents: WorkspaceDoc[] = [];
afterEach(async () => {
  await Promise.all(documents.splice(0).map((doc) => doc.destroy()));
});

async function importedInstanceFixture(boundRange = { from: 8, to: 11 }) {
  const seed = await WorkspaceTesting.open({
    workspaceId: `imported-instance-colors-${crypto.randomUUID()}`,
  });
  documents.push(seed);
  const page = seed.getPages()[0]!;
  const graph = page.sceneGraph;
  const layerId = componentLayerId('label');
  const target = {
    kind: 'instance-layer',
    instanceId: 'instance',
    layerPath: [layerId],
  } as const;
  await seed.atomic('Seed component', () => {
    graph.addNode({
      ...createTestNode('frame', {
        fills: { fills: [] },
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }),
      id: 'set',
    });
    graph.addNode(
      {
        ...createTestNode('frame', {
          fills: { fills: [] },
          componentVariant: { coordinates: {} },
        }),
        id: 'variant',
      },
      'set',
    );
    graph.addNode(
      {
        ...createTestNode('text', {
          componentLayer: { id: layerId },
          fills: { fills: [] },
          text: {
            ...createTestNode('text').components.text!,
            doc: createStandaloneTextFragment({
              type: 'doc',
              content: [
                {
                  type: 'paragraph',
                  content: [
                    {
                      type: 'text',
                      text: 'source',
                      marks: [
                        {
                          type: 'fills',
                          attrs: {
                            value: textFills('#ff0000'),
                            tokenRef: null,
                          },
                        },
                      ],
                    },
                  ],
                },
              ],
            }),
          },
        }),
        id: 'source-label',
      },
      'variant',
    );
    graph.addNode({
      ...createTestNode('frame', {
        fills: { fills: [] },
        instance: { componentSetId: 'set', variantId: 'variant' },
        instanceOverrides: { properties: [] },
      }),
      id: 'instance',
    });
  });
  const tokenId = parseTokenId('alpha-green');
  seed.tokenStore.addSet({
    id: 'colors',
    name: 'Colors',
    tokens: {
      [tokenId]: {
        id: tokenId,
        setId: 'colors',
        path: 'brand.green',
        name: 'brand.green',
        type: 'color',
        value: { type: 'color', source: '#00FF0080' },
      },
    },
  });
  const runner = new WorkspaceActionRunner(seed);
  await runner.run('Override content', (mutation) =>
    applyEditIntents(seed, mutation, {
      pageId: page.id,
      intents: [
        createSetPropertyIntent(
          target,
          { kind: 'text-field', field: 'content' },
          'HELLOWORLD',
        ),
      ],
    }),
  );
  const resolved = resolveSceneTarget({
    pageId: page.id,
    graph,
    components: seed.componentIndex,
    target,
  })!;
  const reference = textRangeReferenceForTarget(resolved)!;
  const bound = await runner.run('Bind suffix', (mutation) =>
    setPropertySource(seed, mutation, {
      pageId: page.id,
      sceneTarget: target,
      bindingTarget: {
        kind: 'fill',
        fillKey: 'text-fill',
        field: 'paint',
        range: captureTextRange(reference, boundRange),
      },
      authoredSource: '{brand.green}',
    }),
  );
  expect(bound.ok && bound.value.ok).toBe(true);

  // Hydration rebuilds the content-only materialization and its CRDT ids.
  const doc = await WorkspaceDoc.createEphemeralFromSnapshot(
    seed.captureSnapshot(),
  );
  documents.push(doc);
  const importedPage = doc.getPage(page.id)!;
  const importedGraph = importedPage.sceneGraph;
  const scope = {
    pageId: page.id,
    graph: importedGraph,
    components: doc.componentIndex,
    targets: [nodeSceneTarget('instance')],
  };
  const collect = () => collectSelectionColors(scope);
  const runs = () => {
    const resolved = resolveSceneTarget({ ...scope, target })!;
    const text = resolved.node.components.text!;
    const reference = textRangeReferenceForTarget(resolved)!;
    const output: {
      text: string;
      color: unknown;
      token: unknown;
      opacity: unknown;
    }[] = [];
    textSchema
      .nodeFromJSON(textFragmentToPmJson(text.doc))
      .descendants((run, pos) => {
        if (!run.isText) return;
        const marks = run.marks.map((mark) => ({
          type: mark.type.name,
          attrs: mark.attrs,
        }));
        let token: string | null = null;
        for (const [key, source] of Object.entries(
          resolved.node.components.valueSources?.sources ?? {},
        )) {
          const binding = parseBindingTargetKey(key);
          if (
            binding.kind !== 'fill' ||
            binding.fillKey !== 'text-fill' ||
            binding.field !== 'paint' ||
            binding.stopId !== undefined
          )
            continue;
          const range =
            binding.range === undefined
              ? undefined
              : resolveTextRange(reference, binding.range);
          if (
            range !== undefined &&
            range.from <= pos &&
            range.to >= pos + run.nodeSize
          )
            token = asPureReference(source.source);
        }
        output.push({
          text: run.text ?? '',
          color: textFillColor(marks),
          token,
          opacity: textFillOpacity(marks),
        });
      });
    return output;
  };
  const source = () =>
    textFragmentToPmJson(
      importedGraph.getNode('source-label')!.components.text!.doc,
    );
  doc.undo.stopCapturing();
  return {
    doc,
    pageId: page.id,
    graph: importedGraph,
    collect,
    runs,
    source,
    tokenId,
    target,
    localScene: new LocalScene(importedGraph),
  };
}

describe('instance selection colors', () => {
  it('collects hydrated visible text ranges and preserves the suffix token during opacity changes and detach', async () => {
    const fixture = await importedInstanceFixture();
    const { doc, pageId, collect, localScene, runs, tokenId, source } = fixture;
    const originalSource = source();
    const colors = collect();
    expect(colors).toHaveLength(2);
    const entry = colors.find((color) => color.boundPath === 'brand.green')!;
    expect(entry.occurrences.map((occurrence) => occurrence.target)).toEqual([
      {
        kind: 'instance-layer',
        instanceId: 'instance',
        layerPath: [componentLayerId('label')],
      },
    ]);
    expect(
      entry.occurrences.map((occurrence) =>
        occurrence.kind === 'text' ? occurrence.displayedRange : null,
      ),
    ).toEqual([{ from: 8, to: 11 }]);

    const edit = new SelectionColorEditSession({
      doc,
      pageId,
      entry,
      localScene,
    });
    edit.preview(entry.paint, 0.5);
    await edit.commit();
    expect(
      collect().find((color) => color.boundPath === 'brand.green')?.opacity,
    ).toBe(0.5);

    const runner = new WorkspaceActionRunner(doc);
    await runner.run('Change color token', (mutation) => {
      doc.tokenStore.setToken('colors', tokenId, {
        id: tokenId,
        setId: 'colors',
        path: 'brand.green',
        name: 'brand.green',
        type: 'color',
        value: { type: 'color', source: '#FFFF0080' },
      });
      return propagateValueSources(doc, mutation, new Set(['brand.green']));
    });
    expect(runs()).toEqual([
      { text: 'HELLOWO', color: '#ff0000ff', token: null, opacity: 1 },
      { text: 'RLD', color: '#ffff0080', token: 'brand.green', opacity: 0.5 },
    ]);

    await bindSelectionColor({
      doc,
      pageId,
      entry: collect().find((color) => color.boundPath === 'brand.green')!,
      path: null,
    });
    expect(collect().every((color) => color.boundPath === null)).toBe(true);
    expect(runs()[1]?.token).toBeNull();
    const detached = runs();
    await runner.run('Change detached color token', (mutation) => {
      doc.tokenStore.setToken('colors', tokenId, {
        id: tokenId,
        setId: 'colors',
        path: 'brand.green',
        name: 'brand.green',
        type: 'color',
        value: { type: 'color', source: '#0000FF80' },
      });
      return propagateValueSources(doc, mutation, new Set(['brand.green']));
    });
    expect(runs()).toEqual(detached);
    expect(source()).toEqual(originalSource);
  });

  it('edits only the imported suffix and restores its color binding with one undo', async () => {
    const { doc, pageId, collect, localScene, runs, source } =
      await importedInstanceFixture();
    const originalSource = source();
    const before = runs();
    const undoCount = doc.undo.undoStackLength;
    const entry = collect().find((color) => color.boundPath === 'brand.green')!;
    const edit = new SelectionColorEditSession({
      doc,
      pageId,
      entry,
      localScene,
    });
    edit.preview({ type: 'solid', color: { r: 0, g: 0, b: 1, a: 1 } }, 1);
    await edit.commit();
    expect(runs()).toEqual([
      { text: 'HELLOWO', color: '#ff0000ff', token: null, opacity: 1 },
      { text: 'RLD', color: '#0000ffff', token: null, opacity: 1 },
    ]);
    expect(collect().every((color) => color.boundPath === null)).toBe(true);
    expect(doc.undo.undoStackLength).toBe(undoCount + 1);
    expect(source()).toEqual(originalSource);
    doc.undo.undo();
    expect(runs()).toEqual(before);
    expect(
      collect().find((color) => color.boundPath === 'brand.green'),
    ).toBeDefined();
    expect(source()).toEqual(originalSource);
  });

  it('narrows a full imported source to the edited opacity row without detaching the prefix', async () => {
    const { doc, pageId, collect, localScene, runs, source, target, tokenId } =
      await importedInstanceFixture({ from: 1, to: 11 });
    const originalSource = source();
    const runner = new WorkspaceActionRunner(doc);
    await runner.run('Set suffix opacity', (mutation) =>
      applyEditIntents(doc, mutation, {
        pageId,
        intents: [
          createSetPropertyIntent(
            target,
            {
              kind: 'collection-item-field',
              component: 'fills',
              itemId: 'text-fill',
              field: 'opacity',
              range: { from: 8, to: 11 },
            },
            0.5,
          ),
        ],
      }),
    );
    const colors = collect();
    expect(colors).toHaveLength(2);
    expect(colors.every((color) => color.boundPath === 'brand.green')).toBe(
      true,
    );
    const suffix = colors.find((color) => color.opacity === 0.5)!;
    expect(
      suffix.occurrences.map((occurrence) =>
        occurrence.kind === 'text' ? occurrence.displayedRange : null,
      ),
    ).toEqual([{ from: 8, to: 11 }]);
    const edit = new SelectionColorEditSession({
      doc,
      pageId,
      entry: suffix,
      localScene,
    });
    edit.preview({ type: 'solid', color: { r: 0, g: 0, b: 1, a: 1 } }, 0.5);
    await edit.commit();
    expect(runs()).toEqual([
      {
        text: 'HELLOWO',
        color: '#00ff0080',
        token: 'brand.green',
        opacity: 1,
      },
      { text: 'RLD', color: '#0000ffff', token: null, opacity: 0.5 },
    ]);
    await runner.run('Update remaining prefix token', (mutation) => {
      doc.tokenStore.setToken('colors', tokenId, {
        id: tokenId,
        setId: 'colors',
        path: 'brand.green',
        name: 'brand.green',
        type: 'color',
        value: { type: 'color', source: '#FFFF0080' },
      });
      return propagateValueSources(doc, mutation, new Set(['brand.green']));
    });
    expect(runs()).toEqual([
      {
        text: 'HELLOWO',
        color: '#ffff0080',
        token: 'brand.green',
        opacity: 1,
      },
      { text: 'RLD', color: '#0000ffff', token: null, opacity: 0.5 },
    ]);
    expect(source()).toEqual(originalSource);
  });
});
