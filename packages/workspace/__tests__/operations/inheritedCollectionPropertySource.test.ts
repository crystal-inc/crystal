import type { BuiltinEffect } from '@repo/paint';
import { expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { parseTokenId } from '@repo/engine/tokens';
import {
  resolveSceneTarget,
  getInstancePropertyOverride,
  resolveInstanceCollectionItemsFromSource,
} from '@repo/engine/scene';
import { WorkspaceTesting } from '../../src/testing';
import { WorkspaceActionRunner } from '../../src/mutations/WorkspaceActionRunner';
import { setPropertySource } from '../../src/operations/values/setPropertySource';
import { propagateValueSources } from '../../src/operations/values/propagateValueSources';
import { planValueSourcePreviews } from '../../src/operations/values/planValueSourcePreviews';

it('applies an Effect to an inherited cross-page root row while preserving its siblings and undo', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'cross-page-root-effects',
  });
  try {
    const source = doc.getPages()[0]!;
    const page = doc.getPage(doc.addPage('Instances'))!;
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    set.id = 'set';
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
      effects: {
        effects: [
          { referenceId: 'first', type: 'blur', radius: 2, visible: true },
          { referenceId: 'second', type: 'blur', radius: 4, visible: false },
        ],
      },
      valueSources: { sources: { 'effect:first:radius': { source: '2' } } },
    });
    variant.id = 'variant';
    const instance = createTestNode('frame', {
      instance: { componentSetId: set.id, variantId: variant.id },
      instanceOverrides: { properties: [] },
    });
    instance.id = 'instance';
    delete instance.components.effects;
    const sibling = { ...instance, id: 'sibling' };
    await doc.atomic('Seed cross-page component', () => {
      source.sceneGraph.addNode(set);
      source.sceneGraph.addNode(variant, set.id);
      page.sceneGraph.addNode(instance);
      page.sceneGraph.addNode(sibling);
    });
    doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
    doc.tokenStore.setTokenSetStatus('tokens', 'enabled');
    const tokenId = parseTokenId('root-effect');
    const setRadius = (radius: string) =>
      doc.tokenStore.setToken('tokens', tokenId, {
        path: 'effects.root',
        name: 'effects.root',
        type: 'effect',
        value: { type: 'effect', parts: { type: 'backgroundBlur', radius } },
      });
    setRadius('9');
    const runner = new WorkspaceActionRunner(doc);
    const result = await runner.run(
      'Bind inherited second effect',
      (mutation) =>
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: instance.id },
          bindingTarget: {
            kind: 'composite',
            property: 'effect.all',
            effectKey: 'second',
          },
          authoredSource: '{effects.root}',
        }),
    );
    expect(result.ok && result.value.ok, JSON.stringify(result)).toBe(true);
    const context = {
      pageId: page.id,
      graph: page.sceneGraph,
      components: doc.componentIndex,
    };
    const resolved = () =>
      resolveSceneTarget({
        ...context,
        target: { kind: 'node', nodeId: instance.id },
      })!.node;
    const effects = () =>
      resolveInstanceCollectionItemsFromSource(context, resolved(), 'effects')!;
    expect(effects()).toEqual([
      { referenceId: 'first', type: 'blur', radius: 2, visible: true },
      {
        referenceId: 'second',
        type: 'backgroundBlur',
        radius: 9,
        visible: false,
      },
    ]);
    expect(
      resolved().components.valueSources!.sources['effect:first:radius'],
    ).toEqual({ source: '2' });
    expect(
      page.sceneGraph.getNode(sibling.id)!.components.effects,
    ).toBeUndefined();
    expect(
      (
        source.sceneGraph.getNode(variant.id)!.components.effects!
          .effects[1]! as BuiltinEffect
      ).radius,
    ).toBe(4);
    const previewOwner = Symbol('inherited-effect-preview');
    doc.tokenStore
      .getPreviewStore()
      .forOwner(previewOwner)
      .set({
        ...doc.tokenStore.getToken(tokenId)!,
        value: {
          type: 'effect',
          parts: { type: 'backgroundBlur', radius: '11' },
        },
      });
    const historyBeforePreview = doc.undo.undoStackLength;
    const patch = planValueSourcePreviews(doc, ['effects.root'], {
      previewSelection: { kind: 'owner', owner: previewOwner },
    })
      ?.get(page.id)
      ?.get(instance.id);
    expect(
      getInstancePropertyOverride(
        patch?.instanceOverrides?.properties ?? [],
        [],
        {
          kind: 'collection-item-field',
          component: 'effects',
          itemId: 'second',
          field: 'radius',
        },
      )?.value,
    ).toMatchObject({ kind: 'value', value: 11 });
    expect((effects()[1]! as BuiltinEffect).radius).toBe(9);
    expect(doc.undo.undoStackLength).toBe(historyBeforePreview);
    doc.tokenStore.getPreviewStore().forOwner(previewOwner).clear();
    const updated = await runner.run('Update bound Effect', (mutation) => {
      setRadius('13');
      return propagateValueSources(doc, mutation, new Set(['effects.root']));
    });
    expect(updated.ok && updated.value).toMatchObject([{ ok: true }]);
    expect((effects()[1]! as BuiltinEffect).radius).toBe(13);
    await doc.undo.undoAsync();
    await doc.undo.undoAsync();
    expect(
      page.sceneGraph.getNode(instance.id)!.components.effects,
    ).toBeUndefined();
    expect(
      page.sceneGraph.getNode(instance.id)!.components.valueSources,
    ).toBeUndefined();
  } finally {
    await doc.destroy();
  }
});

it('uses inherited Fill and Stroke rows for atomic sources without replacing their siblings', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'inherited-fill-stroke-source',
  });
  try {
    const page = doc.getPages()[0]!;
    const graph = page.sceneGraph;
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    set.id = 'set';
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
      fills: {
        fills: [
          {
            referenceId: 'first-fill',
            paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
            opacity: 1,
            visible: true,
          },
          {
            referenceId: 'second-fill',
            paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
            opacity: 0.5,
            visible: true,
          },
        ],
      },
      strokes: {
        strokes: [
          {
            referenceId: 'first-stroke',
            paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
            opacity: 1,
            visible: true,
            weight: { kind: 'uniform', value: 1 },
            position: 'center',
            dashPattern: [],
            dashCap: 'butt',
          },
          {
            referenceId: 'second-stroke',
            paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
            opacity: 0.5,
            visible: true,
            weight: { kind: 'uniform', value: 2 },
            position: 'inside',
            dashPattern: [],
            dashCap: 'butt',
          },
        ],
      },
    });
    variant.id = 'variant';
    const instance = createTestNode('frame', {
      instance: { componentSetId: set.id, variantId: variant.id },
      instanceOverrides: { properties: [] },
    });
    instance.id = 'instance';
    delete instance.components.fills;
    delete instance.components.strokes;
    await doc.atomic('Seed inherited collections', () => {
      graph.addNode(set);
      graph.addNode(variant, set.id);
      graph.addNode(instance);
    });
    const runner = new WorkspaceActionRunner(doc);
    for (const [bindingTarget, authoredSource] of [
      [
        { kind: 'fill', fillKey: 'second-fill', field: 'paint', itemIndex: 1 },
        '#ff0000ff',
      ],
      [
        {
          kind: 'stroke',
          strokeKey: 'second-stroke',
          field: 'width',
          itemIndex: 1,
        },
        '7',
      ],
    ] as const) {
      const applied = await runner.run('Set inherited row source', (mutation) =>
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: instance.id },
          bindingTarget,
          authoredSource,
        }),
      );
      expect(applied.ok && applied.value.ok, JSON.stringify(applied)).toBe(
        true,
      );
    }
    const node = resolveSceneTarget({
      pageId: page.id,
      graph,
      components: doc.componentIndex,
      target: { kind: 'node', nodeId: instance.id },
    })!.node;
    expect(node.components.fills!.fills).toMatchObject([
      { referenceId: 'first-fill', paint: { color: { r: 0, g: 0, b: 0 } } },
      {
        referenceId: 'second-fill',
        paint: { color: { r: 1, g: 0, b: 0 } },
        opacity: 0.5,
      },
    ]);
    expect(node.components.strokes!.strokes).toMatchObject([
      { referenceId: 'first-stroke', weight: { value: 1 } },
      {
        referenceId: 'second-stroke',
        weight: { value: 7 },
        opacity: 0.5,
        position: 'inside',
      },
    ]);
    expect(
      graph.getNode(variant.id)!.components.strokes!.strokes[1]!.weight,
    ).toEqual({ kind: 'uniform', value: 2 });
  } finally {
    await doc.destroy();
  }
});

it.each([
  { kind: 'composite', property: 'effect.all', effectKey: 'first' },
  { kind: 'fill', fillKey: 'surface', field: 'paint' },
  { kind: 'effect', effectKey: 'absent', field: 'radius' },
] as const)(
  'detaches inherited source %j through the public setter and restores inheritance on undo',
  async (bindingTarget) => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'clear-inherited-effect-source',
    });
    try {
      const page = doc.getPages()[0]!;
      const graph = page.sceneGraph;
      const set = createTestNode('frame', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      });
      set.id = 'set';
      const variant = createTestNode('frame', {
        componentVariant: { coordinates: {} },
        fills: {
          fills: [
            {
              referenceId: 'surface',
              paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
              opacity: 1,
              visible: true,
            },
          ],
        },
        effects: {
          effects: [
            { referenceId: 'first', type: 'blur', radius: 12, visible: true },
            { referenceId: 'second', type: 'blur', radius: 5, visible: false },
          ],
        },
        valueSources: {
          sources: {
            'fill:surface:paint': { source: '{red}' },
            'effect:absent:radius': { source: '4' },
            'effect:first:radius': { source: '{shadow}', subField: 'radius' },
          },
        },
      });
      variant.id = 'variant';
      const instance = createTestNode('frame', {
        instance: { componentSetId: set.id, variantId: variant.id },
        instanceOverrides: { properties: [] },
      });
      instance.id = 'instance';
      delete instance.components.effects;
      delete instance.components.fills;
      await doc.atomic('Add bound instance', () => {
        graph.addNode(set);
        graph.addNode(variant, set.id);
        graph.addNode(instance);
      });
      const runner = new WorkspaceActionRunner(doc);
      const detached = await runner.run('Detach inherited source', (mutation) =>
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: instance.id },
          bindingTarget,
          authoredSource: null,
        }),
      );
      if (bindingTarget.kind === 'effect') {
        expect(detached.ok).toBe(false);
        expect(
          graph.getNode(instance.id)!.components.instanceOverrides!.properties,
        ).toEqual([]);
        return;
      }
      expect(detached.ok && detached.value.ok, JSON.stringify(detached)).toBe(
        true,
      );
      const node = resolveSceneTarget({
        pageId: page.id,
        graph,
        components: doc.componentIndex,
        target: { kind: 'node', nodeId: instance.id },
      })!.node;
      if (bindingTarget.kind === 'composite') {
        expect(node.components.effects!.effects).toEqual(
          variant.components.effects!.effects,
        );
        expect(
          node.components.valueSources?.sources['effect:first:radius'],
        ).toBeUndefined();
      } else {
        expect(node.components.fills!.fills).toEqual(
          variant.components.fills!.fills,
        );
        expect(
          node.components.valueSources?.sources['fill:surface:paint'],
        ).toBeUndefined();
      }
      expect(graph.getNode(variant.id)!.components.valueSources).toEqual(
        variant.components.valueSources,
      );
      await doc.undo.undoAsync();
      expect(
        graph.getNode(instance.id)!.components.instanceOverrides!.properties,
      ).toEqual([]);
    } finally {
      await doc.destroy();
    }
  },
);
