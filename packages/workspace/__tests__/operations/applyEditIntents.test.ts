import { describe, expect, it } from 'vitest';
import { solidFill } from '@repo/paint';
import * as Y from 'yjs';
import { createTestNode } from '@repo/engine/testing';
import {
  buildTextDocFragment,
  captureTextRange,
  resolveTextRange,
  textFragmentToPmJson,
  textSchema,
  type SubPath,
} from '@repo/engine/nodes';
import { componentLayerId, resolveSceneTarget } from '@repo/engine/scene';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { WorkspaceTesting } from '../../src/testing';
import { WorkspaceActionRunner } from '../../src/mutations/WorkspaceActionRunner';
import { applyEditIntents } from '../../src/operations/applyEditIntents';

describe('applyEditIntents', () => {
  it('writes text Fill defaults and clears range overrides without replacing the live body', async () => {
    const fixture = await workspaceFixture('edit-intents-text-fills');
    const label = createTestNode('text');
    label.id = 'label';
    label.components.text!.doc = buildTextDocFragment([
      {
        runs: [
          {
            text: 'Label',
            marks: [
              {
                type: 'fills',
                attrs: { value: [solidFill({ r: 0, g: 0, b: 1, a: 1 })] },
              },
            ],
          },
        ],
      },
    ]);
    await fixture.doc.atomic('Add label', () => fixture.graph.addNode(label));
    const liveBody = fixture.graph.getNode(label.id)!.components.text!.doc;
    const fill = {
      ...solidFill({ r: 1, g: 0, b: 0, a: 1 }),
      referenceId: 'red',
    };
    const result = await fixture.runner.run('Set text Fill', (mutation) =>
      applyEditIntents(fixture.doc, mutation, {
        pageId: fixture.pageId,
        intents: [
          {
            kind: 'set-property',
            target: { kind: 'node', nodeId: label.id },
            property: { kind: 'text-field', field: 'fills' },
            value: [fill],
          },
        ],
      }),
    );
    expect(result.ok).toBe(true);
    const updated = fixture.graph.getNode(label.id)!;
    expect(updated.components.fills?.fills).toEqual([fill]);
    expect(updated.components.text!.doc).toBe(liveBody);
    const pm = textSchema.nodeFromJSON(textFragmentToPmJson(liveBody));
    pm.descendants((node) => {
      if (node.isText)
        expect(node.marks.some((mark) => mark.type.name === 'fills')).toBe(
          false,
        );
    });
  });

  it('writes a whole-document text field through the canonical node intent', async () => {
    const fixture = await workspaceFixture('edit-intents-text-field');
    const label = createTestNode('text');
    label.id = 'label';
    label.components.text!.doc = buildTextDocFragment([
      { runs: [{ text: 'Label', marks: [] }] },
    ]);
    await fixture.doc.atomic('Add label', () => fixture.graph.addNode(label));

    const liveBody = fixture.graph.getNode(label.id)!.components.text!.doc;
    const range = captureTextRange(liveBody, { from: 3, to: 6 });

    const result = await fixture.runner.run('Edit font size', (mutation) =>
      applyEditIntents(fixture.doc, mutation, {
        pageId: fixture.pageId,
        intents: [
          {
            kind: 'set-property',
            target: { kind: 'node', nodeId: label.id },
            property: { kind: 'text-field', field: 'fontSize' },
            value: 24,
          },
        ],
      }),
    );

    expect(result.ok).toBe(true);
    const doc = textSchema.nodeFromJSON(
      textFragmentToPmJson(
        fixture.graph.getNode(label.id)!.components.text!.doc,
      ),
    );
    expect(resolveTextRange(liveBody, range)).toEqual({ from: 3, to: 6 });
    let fontSize: unknown;
    doc.descendants((node) => {
      if (!node.isText) return;
      fontSize = node.marks.find(({ type }) => type.name === 'fontSize')?.attrs
        .value;
    });
    expect(fontSize).toBe(24);
  });

  it('creates a supported optional component from its canonical default', async () => {
    const fixture = await workspaceFixture('edit-intents-optional-component');
    const child = createTestNode('rect');
    child.id = 'layout-child';
    delete child.components.layoutChild;
    await fixture.doc.atomic('Add child', () => fixture.graph.addNode(child));

    const result = await fixture.runner.run(
      'Set absolute position',
      (mutation) =>
        applyEditIntents(fixture.doc, mutation, {
          pageId: fixture.pageId,
          intents: [
            {
              kind: 'set-property',
              target: { kind: 'node', nodeId: child.id },
              property: {
                kind: 'component-field',
                component: 'layoutChild',
                path: ['participation'],
              },
              value: 'absolute',
            },
          ],
        }),
    );

    expect(result.ok).toBe(true);
    expect(fixture.graph.getNode(child.id)?.components.layoutChild).toEqual({
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
      participation: 'absolute',
      bounds: { horizontal: {}, vertical: {} },
    });
  });

  it('creates and clears an optional counter-axis leaf through canonical storage', async () => {
    const fixture = await workspaceFixture('edit-intents-counter-axis');
    const container = createTestNode('frame', {
      children: { flexLayout: DEFAULT_FLEX_LAYOUT },
    });
    container.id = 'container';
    await fixture.doc.atomic('Add container', () =>
      fixture.graph.addNode(container),
    );
    const property = {
      kind: 'component-field' as const,
      component: 'children' as const,
      path: ['flexLayout', 'counterAxis', 'gap'] as const,
    };

    const setResult = await fixture.runner.run(
      'Set counter-axis gap',
      (mutation) =>
        applyEditIntents(fixture.doc, mutation, {
          pageId: fixture.pageId,
          intents: [
            {
              kind: 'set-property',
              target: { kind: 'node', nodeId: container.id },
              property,
              value: 12,
            },
          ],
        }),
    );

    expect(setResult.ok).toBe(true);
    expect(
      fixture.graph.getNode(container.id)?.components.children?.flexLayout
        ?.counterAxis,
    ).toEqual({ mode: 'auto', gap: 12 });

    const clearResult = await fixture.runner.run(
      'Clear counter-axis gap',
      (mutation) =>
        applyEditIntents(fixture.doc, mutation, {
          pageId: fixture.pageId,
          intents: [
            {
              kind: 'set-property',
              target: { kind: 'node', nodeId: container.id },
              property,
              value: undefined,
            },
          ],
        }),
    );

    expect(clearResult.ok).toBe(true);
    expect(
      fixture.graph.getNode(container.id)?.components.children?.flexLayout
        ?.counterAxis,
    ).toEqual({ mode: 'auto' });
  });

  it('clears value-source metadata through the canonical binding primitive', async () => {
    const fixture = await workspaceFixture('edit-intents-clear-binding');
    await fixture.doc.atomic('Bind width', () => {
      fixture.graph.updateComponent(fixture.rectId, 'valueSources', {
        sources: { 'transform:width': { source: '1rem' } },
      });
    });

    const result = await fixture.runner.run('Resize', (mutation) =>
      applyEditIntents(fixture.doc, mutation, {
        pageId: fixture.pageId,
        intents: [
          {
            kind: 'set-property',
            target: { kind: 'node', nodeId: fixture.rectId },
            property: {
              kind: 'component-field',
              component: 'transform',
              path: ['width'],
            },
            value: 120,
          },
          {
            kind: 'clear-binding',
            target: { kind: 'node', nodeId: fixture.rectId },
            binding: { kind: 'transform', field: 'width' },
          },
        ],
      }),
    );

    expect(result.ok).toBe(true);
    expect(
      fixture.graph.getNode(fixture.rectId)?.components.transform.width,
    ).toBe(120);
    expect(
      fixture.graph.getNode(fixture.rectId)?.components.valueSources,
    ).toBeUndefined();
  });

  it('writes authored path structure through the same page-scoped transaction', async () => {
    const fixture = await workspaceFixture('edit-intents-structure');
    const path = createTestNode('path', {
      path: { subPaths: [], fillRule: 'nonzero' },
    });
    path.id = 'path';
    await fixture.doc.atomic('Add path', () => fixture.graph.addNode(path));
    const subPaths: SubPath[] = [
      {
        closed: false,
        vertices: [
          {
            x: 10,
            y: 20,
            handleIn: null,
            handleOut: null,
            vertexType: 'straight',
          },
        ],
      },
    ];

    const result = await fixture.runner.run('Edit path', (mutation) =>
      applyEditIntents(fixture.doc, mutation, {
        pageId: fixture.pageId,
        intents: [
          {
            kind: 'set-structure',
            target: { kind: 'node', nodeId: path.id },
            property: {
              kind: 'component-field',
              component: 'path',
              path: ['subPaths'],
            },
            value: subPaths,
          },
        ],
      }),
    );

    expect(result.ok).toBe(true);
    expect(fixture.graph.getNode(path.id)?.components.path?.subPaths).toEqual(
      subPaths,
    );
  });

  it('writes real nodes and instance layers through their canonical storage', async () => {
    const fixture = await workspaceFixture('edit-intents-storage');
    const result = await fixture.runner.run('Edit opacity', (mutation) =>
      applyEditIntents(fixture.doc, mutation, {
        pageId: fixture.pageId,
        intents: [
          {
            kind: 'set-property',
            target: { kind: 'node', nodeId: fixture.rectId },
            property: {
              kind: 'component-field',
              component: 'appearance',
              path: ['opacity'],
            },
            value: 0.6,
          },
          {
            kind: 'set-property',
            target: fixture.layerTarget,
            property: {
              kind: 'component-field',
              component: 'appearance',
              path: ['opacity'],
            },
            value: 0.25,
          },
        ],
      }),
    );

    expect(result.ok).toBe(true);
    expect(
      fixture.graph.getNode(fixture.rectId)?.components.appearance.opacity,
    ).toBe(0.6);
    expect(
      fixture.graph.getNode(fixture.childId)?.components.appearance.opacity,
    ).toBe(1);
    expect(
      fixture.graph.getNode(fixture.instanceId)?.components.instanceOverrides
        ?.properties,
    ).toEqual([
      {
        layerPath: fixture.layerTarget.layerPath,
        property: {
          kind: 'component-field',
          component: 'appearance',
          path: ['opacity'],
        },
        value: { kind: 'value', value: 0.25 },
      },
    ]);
  });

  it('stores an instance-root edit at the empty path and resolves its effective value', async () => {
    const fixture = await workspaceFixture('edit-intents-root-instance');

    const result = await fixture.runner.run(
      'Edit instance opacity',
      (mutation) =>
        applyEditIntents(fixture.doc, mutation, {
          pageId: fixture.pageId,
          intents: [
            {
              kind: 'set-property',
              target: { kind: 'node', nodeId: fixture.instanceId },
              property: {
                kind: 'component-field',
                component: 'appearance',
                path: ['opacity'],
              },
              value: 0.4,
            },
          ],
        }),
    );

    expect(result.ok).toBe(true);
    expect(
      fixture.graph.getNode(fixture.instanceId)?.components.appearance.opacity,
    ).toBe(1);
    expect(
      fixture.graph.getNode(fixture.instanceId)?.components.instanceOverrides
        ?.properties,
    ).toMatchObject([
      {
        layerPath: [],
        property: {
          kind: 'component-field',
          component: 'appearance',
          path: ['opacity'],
        },
        value: { kind: 'value', value: 0.4 },
      },
    ]);
    const resolved = resolveSceneTarget({
      pageId: fixture.pageId,
      graph: fixture.graph,
      components: fixture.doc.componentIndex,
      target: { kind: 'node', nodeId: fixture.instanceId },
    });
    expect(resolved?.node.components.appearance.opacity).toBe(0.4);
  });

  it('rejects a mixed batch atomically when one intent is restricted', async () => {
    const fixture = await workspaceFixture('edit-intents-atomic');
    const result = await fixture.runner.run('Mixed edit', (mutation) =>
      applyEditIntents(fixture.doc, mutation, {
        pageId: fixture.pageId,
        intents: [
          {
            kind: 'set-property',
            target: { kind: 'node', nodeId: fixture.rectId },
            property: {
              kind: 'component-field',
              component: 'appearance',
              path: ['opacity'],
            },
            value: 0.1,
          },
          {
            kind: 'set-property',
            target: fixture.layerTarget,
            property: {
              kind: 'component-field',
              component: 'transform',
              path: ['width'],
            },
            value: 240,
          },
        ],
      }),
    );

    expect(result.ok).toBe(false);
    expect(
      fixture.graph.getNode(fixture.rectId)?.components.appearance.opacity,
    ).toBe(1);
    expect(
      fixture.graph.getNode(fixture.instanceId)?.components.instanceOverrides
        ?.properties,
    ).toEqual([]);
  });

  it('composes multiple properties for one instance layer in one batch', async () => {
    const fixture = await workspaceFixture('edit-intents-compose');
    const result = await fixture.runner.run('Edit appearance', (mutation) =>
      applyEditIntents(fixture.doc, mutation, {
        pageId: fixture.pageId,
        intents: [
          {
            kind: 'set-property',
            target: fixture.layerTarget,
            property: {
              kind: 'component-field',
              component: 'appearance',
              path: ['opacity'],
            },
            value: 0.25,
          },
          {
            kind: 'set-property',
            target: fixture.layerTarget,
            property: {
              kind: 'component-field',
              component: 'appearance',
              path: ['blendMode'],
            },
            value: 'multiply',
          },
        ],
      }),
    );

    expect(result.ok).toBe(true);
    expect(
      fixture.graph.getNode(fixture.instanceId)?.components.instanceOverrides
        ?.properties,
    ).toHaveLength(2);
  });

  it('stores a descendant collection edit on the instance without changing its source', async () => {
    const fixture = await workspaceFixture('edit-intents-collection');
    const sourceFill = fixture.graph.getNode(fixture.childId)?.components.fills
      ?.fills[0];
    if (sourceFill === undefined) throw new Error('expected a source fill');

    const result = await fixture.runner.run('Edit fill', (mutation) =>
      applyEditIntents(fixture.doc, mutation, {
        pageId: fixture.pageId,
        intents: [
          {
            kind: 'update-collection-item',
            target: fixture.layerTarget,
            collection: 'fills',
            itemId: sourceFill.referenceId!,
            itemIndex: 0,
            changes: { opacity: 0.25 },
          },
        ],
      }),
    );

    expect(result.ok).toBe(true);
    expect(
      fixture.graph.getNode(fixture.childId)?.components.fills?.fills[0]
        ?.opacity,
    ).toBe(1);
    expect(
      fixture.graph.getNode(fixture.instanceId)?.components.instanceOverrides
        ?.properties,
    ).toMatchObject([
      {
        layerPath: fixture.layerTarget.layerPath,
        property: {
          kind: 'component-field',
          component: 'fills',
          path: ['fills'],
        },
        value: {
          kind: 'value',
          value: [{ referenceId: sourceFill.referenceId, opacity: 0.25 }],
        },
      },
    ]);
  });

  it('merges a concurrent collection update with an insert at index zero', async () => {
    const first = await workspaceFixture('edit-intents-concurrent-collection');
    const initialUpdate = Y.encodeStateAsUpdate(first.doc.ydoc);
    const secondDoc = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'edit-intents-concurrent-collection' },
      initialUpdate,
    );
    const secondPage = secondDoc
      .getPages()
      .find(({ id }) => id === first.pageId)!;
    const secondGraph = secondPage.sceneGraph;
    const firstState = Y.encodeStateVector(first.doc.ydoc);
    const secondState = Y.encodeStateVector(secondDoc.ydoc);

    const update = await first.runner.run('Dim source fill', (mutation) =>
      applyEditIntents(first.doc, mutation, {
        pageId: first.pageId,
        intents: [
          {
            kind: 'update-collection-item',
            target: { kind: 'node', nodeId: first.childId },
            collection: 'fills',
            itemId: 'source-fill',
            itemIndex: 0,
            changes: { opacity: 0.25 },
          },
        ],
      }),
    );
    expect(update.ok).toBe(true);

    await secondDoc.atomic('Insert green fill', () => {
      secondGraph.insertCollectionItem(
        first.childId,
        'fills',
        {
          referenceId: 'green-fill',
          paint: {
            type: 'solid',
            color: { r: 0, g: 1, b: 0, a: 1 },
          },
          opacity: 1,
          visible: true,
        },
        0,
      );
    });

    const firstDelta = Y.encodeStateAsUpdate(first.doc.ydoc, secondState);
    const secondDelta = Y.encodeStateAsUpdate(secondDoc.ydoc, firstState);
    WorkspaceTesting.applyYUpdate(first.doc, secondDelta);
    WorkspaceTesting.applyYUpdate(secondDoc, firstDelta);

    const expected = [
      { id: 'green-fill', opacity: 1 },
      { id: 'source-fill', opacity: 0.25 },
    ];
    for (const graph of [first.graph, secondGraph]) {
      expect(
        graph
          .getNode(first.childId)!
          .components.fills!.fills.map(({ referenceId, opacity }) => ({
            id: referenceId,
            opacity,
          })),
      ).toEqual(expected);
    }
  });

  it('materializes a stable collection item identity while applying the first edit', async () => {
    const fixture = await workspaceFixture(
      'edit-intents-legacy-collection-item',
    );
    // A legacy row: stored before item ids were mandatory, so no engine write
    // path can produce it — drop the id straight from the CRDT.
    await fixture.doc.atomic('Drop legacy item identity', () => {
      const { yNodes } = fixture.graph as unknown as {
        yNodes: Y.Map<Y.Map<unknown>>;
      };
      const rows = yNodes.get(fixture.childId)!.get('fills') as Y.Array<
        Y.Map<unknown>
      >;
      for (const row of rows) row.delete('referenceId');
    });

    const result = await fixture.runner.run('Dim source fill', (mutation) =>
      applyEditIntents(fixture.doc, mutation, {
        pageId: fixture.pageId,
        intents: [
          {
            kind: 'update-collection-item',
            target: { kind: 'node', nodeId: fixture.childId },
            collection: 'fills',
            itemId: 'materialized-fill',
            itemIndex: 0,
            changes: { opacity: 0.25 },
          },
        ],
      }),
    );

    expect(result.ok).toBe(true);
    expect(
      fixture.graph.getNode(fixture.childId)?.components.fills?.fills[0],
    ).toMatchObject({ referenceId: 'materialized-fill', opacity: 0.25 });
  });

  it('commits optional transform clears exactly as planned for preview', async () => {
    const fixture = await workspaceFixture('edit-intents-clear-transform');
    await fixture.doc.atomic('Set optional transform fields', () => {
      fixture.graph.updateComponent(fixture.rectId, 'transform', {
        skew: 17,
        flipHorizontal: true,
      });
    });

    const result = await fixture.runner.run(
      'Clear optional transform fields',
      (mutation) =>
        applyEditIntents(fixture.doc, mutation, {
          pageId: fixture.pageId,
          intents: [
            {
              kind: 'set-property',
              target: { kind: 'node', nodeId: fixture.rectId },
              property: {
                kind: 'component-field',
                component: 'transform',
                path: ['skew'],
              },
              value: undefined,
            },
            {
              kind: 'set-property',
              target: { kind: 'node', nodeId: fixture.rectId },
              property: {
                kind: 'component-field',
                component: 'transform',
                path: ['flipHorizontal'],
              },
              value: undefined,
            },
          ],
        }),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const planned = result.value.at(-1)!.effectiveNode.components.transform;
    const committed = fixture.graph.getNode(fixture.rectId)!.components
      .transform;
    expect(planned).not.toHaveProperty('skew');
    expect(planned).not.toHaveProperty('flipHorizontal');
    expect(committed).toEqual(planned);
  });

  it('commits and undoes both root source ids and natural size as one action', async () => {
    const fixture = await workspaceFixture('edit-intents-component-switch');
    const nextSet = createTestNode('frame', {
      componentSet: { defaultVariantId: 'next-variant', variantAxes: [] },
    });
    nextSet.id = 'next-set';
    const nextVariant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
      transform: {
        x: 0,
        y: 0,
        width: 240,
        height: 120,
        rotation: 0,
      },
    });
    nextVariant.id = 'next-variant';
    await fixture.doc.atomic('Add component source', () => {
      fixture.graph.addNode(nextSet);
      fixture.graph.addNode(nextVariant, nextSet.id);
    });

    const result = await fixture.runner.run('Swap component', (mutation) =>
      applyEditIntents(fixture.doc, mutation, {
        pageId: fixture.pageId,
        intents: [
          {
            kind: 'switch-component',
            target: { kind: 'node', nodeId: fixture.instanceId },
            source: {
              pageId: fixture.pageId,
              componentSetId: nextSet.id,
              variantId: nextVariant.id,
            },
          },
        ],
      }),
    );

    expect(result.ok).toBe(true);
    expect(
      fixture.graph.getNode(fixture.instanceId)?.components.instance,
    ).toEqual({
      componentSetId: nextSet.id,
      variantId: nextVariant.id,
    });
    expect(
      fixture.graph.getNode(fixture.instanceId)?.components.transform,
    ).toMatchObject({ width: 240, height: 120 });

    fixture.doc.undo.undo();
    expect(
      fixture.graph.getNode(fixture.instanceId)?.components.instance,
    ).toEqual({ componentSetId: 'set', variantId: 'variant' });
  });
});

async function workspaceFixture(workspaceId: string) {
  const doc = await WorkspaceTesting.open({ workspaceId });
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  const layerId = componentLayerId('label');
  const rect = createTestNode('rect');
  rect.id = 'rect';
  const set = createTestNode('frame', {
    componentSet: { defaultVariantId: 'variant', variantAxes: [] },
  });
  set.id = 'set';
  const variant = createTestNode('frame', {
    componentVariant: { coordinates: {} },
  });
  variant.id = 'variant';
  const child = createTestNode('rect', {
    componentLayer: { id: layerId },
    appearance: { opacity: 1 },
    fills: {
      fills: [
        {
          referenceId: 'source-fill',
          paint: {
            type: 'solid',
            color: { r: 1, g: 0, b: 0, a: 1 },
          },
          opacity: 1,
          visible: true,
        },
      ],
    },
  });
  child.id = 'child';
  const instance = createTestNode('frame', {
    instance: { componentSetId: set.id, variantId: variant.id },
    instanceOverrides: { properties: [] },
  });
  instance.id = 'instance';

  await doc.atomic('Setup', () => {
    graph.addNode(rect);
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(child, variant.id);
    graph.addNode(instance);
  });

  return {
    doc,
    graph,
    runner: new WorkspaceActionRunner(doc),
    pageId: page.id,
    rectId: rect.id,
    childId: child.id,
    instanceId: instance.id,
    layerTarget: {
      kind: 'instance-layer',
      instanceId: instance.id,
      layerPath: [layerId],
    } as const,
  };
}
