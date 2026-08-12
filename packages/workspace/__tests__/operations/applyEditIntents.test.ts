import { describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import {
  buildTextDocFragment,
  textFragmentToPmJson,
  textSchema,
  type SubPath,
} from '@repo/engine/nodes';
import { componentLayerId, resolveSceneTarget } from '@repo/engine/scene';
import { WorkspaceTesting } from '../../src/testing';
import { WorkspaceActionRunner } from '../../src/mutations/WorkspaceActionRunner';
import { applyEditIntents } from '../../src/operations/applyEditIntents';

describe('applyEditIntents', () => {
  it('writes a whole-document text field through the canonical node intent', async () => {
    const fixture = await workspaceFixture('edit-intents-text-field');
    const label = createTestNode('text');
    label.id = 'label';
    label.components.text!.doc = buildTextDocFragment([
      { runs: [{ text: 'Label', marks: [] }] },
    ]);
    await fixture.doc.atomic('Add label', () => fixture.graph.addNode(label));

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
                path: ['isAbsolute'],
              },
              value: true,
            },
          ],
        }),
    );

    expect(result.ok).toBe(true);
    expect(fixture.graph.getNode(child.id)?.components.layoutChild).toEqual({
      sizingAlongPrimary: 'fixed',
      sizingAlongCross: 'fixed',
      isAbsolute: true,
    });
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
