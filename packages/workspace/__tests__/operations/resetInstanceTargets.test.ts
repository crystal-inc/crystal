import { describe, expect, it } from 'vitest';
import type { InstancePropertyOverride } from '@repo/engine/scene';
import {
  componentLayerId,
  normalizeInstancePropertyOverrides,
  propertyOverrideGroup,
  resolveSceneTarget,
} from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import { WorkspaceTesting } from '../../src/testing';
import { WorkspaceActionRunner } from '../../src/mutations';
import {
  planResetInstanceTargets,
  resetInstanceTargets,
} from '../../src/operations/resetInstanceTargets';

const card = componentLayerId('card');
const label = componentLayerId('label');

const ROOT_NAME = {
  layerPath: [],
  property: { kind: 'node-field', field: 'name' },
  value: { kind: 'value', value: 'Custom button' },
} as const satisfies InstancePropertyOverride;

const ROOT_WIDTH = {
  layerPath: [],
  property: {
    kind: 'component-field',
    component: 'transform',
    path: ['width'],
  },
  value: { kind: 'value', value: 320 },
} as const satisfies InstancePropertyOverride;

const ROOT_HEIGHT = {
  layerPath: [],
  property: {
    kind: 'component-field',
    component: 'transform',
    path: ['height'],
  },
  value: { kind: 'value', value: 180 },
} as const satisfies InstancePropertyOverride;

const CARD_FILL = {
  layerPath: [card],
  property: {
    kind: 'component-field',
    component: 'fills',
    path: ['fills'],
  },
  value: { kind: 'value', value: [] },
} as const satisfies InstancePropertyOverride;

const CARD_LABEL = {
  layerPath: [card, label],
  property: { kind: 'text-field', field: 'content' },
  value: { kind: 'value', value: 'Continue' },
} as const satisfies InstancePropertyOverride;

const CARD_PROPERTY = {
  layerPath: [card],
  property: {
    kind: 'component-field',
    component: 'componentProperties',
    path: ['values', 'show-icon'],
  },
  value: { kind: 'value', value: false },
} as const satisfies InstancePropertyOverride;

describe('resetInstanceTargets', () => {
  it('restores the current component name and variant size in the same undoable reset', async () => {
    const fixture = await createFixture('reset-root-source-values');
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    set.id = 'set';
    set.name = 'Button';
    fixture.graph.addNode(set);
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
      transform: { x: 0, y: 0, width: 120, height: 48, rotation: 0 },
    });
    variant.id = 'variant';
    fixture.graph.addNode(variant, set.id);
    addInstance(fixture.graph, 'instance', [
      ROOT_NAME,
      ROOT_WIDTH,
      ROOT_HEIGHT,
    ]);
    fixture.graph.updateNode('instance', { name: 'Custom button' });
    fixture.graph.updateComponent('instance', 'transform', {
      width: 320,
      height: 180,
    });

    const plan = planResetInstanceTargets(fixture.graph, {
      pageId: fixture.pageId,
      resets: [
        {
          kind: 'subtree',
          target: { kind: 'node', nodeId: 'instance' },
        },
      ],
    });

    const undoBefore = fixture.doc.undo.undoStackLength;
    const result = await fixture.runner.run('Reset instance', (mutation) =>
      resetInstanceTargets(fixture.doc, mutation, plan),
    );

    expect(result.ok).toBe(true);
    const resolved = resolveSceneTarget({
      pageId: fixture.pageId,
      graph: fixture.graph,
      components: fixture.doc.componentIndex,
      target: { kind: 'node', nodeId: 'instance' },
    });
    expect(resolved?.node).toMatchObject({
      name: 'Button',
      components: { transform: { width: 120, height: 48 } },
    });
    expect(fixture.graph.getNode('instance')).toMatchObject({
      name: 'Custom button',
      components: { transform: { width: 320, height: 180 } },
    });
    expect(propertiesOf(fixture.graph, 'instance')).toEqual([]);
    expect(fixture.doc.undo.undoStackLength).toBe(undoBefore + 1);

    fixture.doc.undo.undo();
    const undone = resolveSceneTarget({
      pageId: fixture.pageId,
      graph: fixture.graph,
      components: fixture.doc.componentIndex,
      target: { kind: 'node', nodeId: 'instance' },
    });
    expect(undone?.node).toMatchObject({
      name: 'Custom button',
      components: { transform: { width: 320, height: 180 } },
    });
    // Stored overrides read back in canonical address order.
    expect(propertiesOf(fixture.graph, 'instance')).toEqual(
      normalizeInstancePropertyOverrides([ROOT_NAME, ROOT_WIDTH, ROOT_HEIGHT]),
    );
    await fixture.doc.destroy();
  });

  it('plans root reset for two selected instances as one page-scoped write set', async () => {
    const fixture = await createFixture('reset-two-instances');
    addInstance(fixture.graph, 'instance-a', [ROOT_NAME, CARD_FILL]);
    addInstance(fixture.graph, 'instance-b', [CARD_PROPERTY]);

    const plan = planResetInstanceTargets(fixture.graph, {
      pageId: fixture.pageId,
      resets: [
        {
          kind: 'subtree',
          target: { kind: 'node', nodeId: 'instance-a' },
        },
        {
          kind: 'subtree',
          target: { kind: 'node', nodeId: 'instance-b' },
        },
      ],
    });

    expect(plan.updates).toEqual([
      {
        instanceId: 'instance-a',
        properties: [],
      },
      {
        instanceId: 'instance-b',
        properties: [],
      },
    ]);

    const undoBefore = fixture.doc.undo.undoStackLength;
    const result = await fixture.runner.run('Reset instances', (mutation) =>
      resetInstanceTargets(fixture.doc, mutation, plan),
    );

    expect(result.ok).toBe(true);
    expect(propertiesOf(fixture.graph, 'instance-a')).toEqual([]);
    expect(propertiesOf(fixture.graph, 'instance-b')).toEqual([]);
    expect(fixture.doc.undo.undoStackLength).toBe(undoBefore + 1);

    fixture.doc.undo.undo();
    expect(propertiesOf(fixture.graph, 'instance-a')).toEqual([
      ROOT_NAME,
      CARD_FILL,
    ]);
    expect(propertiesOf(fixture.graph, 'instance-b')).toEqual([CARD_PROPERTY]);
    await fixture.doc.destroy();
  });

  it('resets a descendant subtree without clearing the root', async () => {
    const fixture = await createFixture('reset-descendant-subtree');
    addInstance(fixture.graph, 'instance', [ROOT_NAME, CARD_FILL, CARD_LABEL]);

    const plan = planResetInstanceTargets(fixture.graph, {
      pageId: fixture.pageId,
      resets: [
        {
          kind: 'subtree',
          target: {
            kind: 'instance-layer',
            instanceId: 'instance',
            layerPath: [card],
          },
        },
      ],
    });

    expect(plan.updates).toEqual([
      { instanceId: 'instance', properties: [ROOT_NAME] },
    ]);
    await fixture.doc.destroy();
  });

  it('resets only one direct group and never the same group on a child', async () => {
    const fixture = await createFixture('reset-direct-group');
    const CHILD_FILL = {
      ...CARD_FILL,
      layerPath: [card, label],
    } as const satisfies InstancePropertyOverride;
    addInstance(fixture.graph, 'instance', [
      ROOT_NAME,
      CARD_FILL,
      CHILD_FILL,
      CARD_PROPERTY,
    ]);

    const plan = planResetInstanceTargets(fixture.graph, {
      pageId: fixture.pageId,
      resets: [
        {
          kind: 'group',
          target: {
            kind: 'instance-layer',
            instanceId: 'instance',
            layerPath: [card],
          },
          group: propertyOverrideGroup(CARD_FILL.property),
        },
      ],
    });

    expect(plan.updates).toEqual([
      {
        instanceId: 'instance',
        properties: normalizeInstancePropertyOverrides([
          ROOT_NAME,
          CHILD_FILL,
          CARD_PROPERTY,
        ]),
      },
    ]);
    await fixture.doc.destroy();
  });

  it('returns an empty plan for no-op and ordinary-node targets', async () => {
    const fixture = await createFixture('reset-no-op');
    addInstance(fixture.graph, 'clean-instance', []);
    const frame = createTestNode('frame');
    frame.id = 'ordinary-frame';
    fixture.graph.addNode(frame);

    expect(
      planResetInstanceTargets(fixture.graph, {
        pageId: fixture.pageId,
        resets: [
          {
            kind: 'subtree',
            target: { kind: 'node', nodeId: 'clean-instance' },
          },
          {
            kind: 'subtree',
            target: { kind: 'node', nodeId: 'ordinary-frame' },
          },
        ],
      }).updates,
    ).toEqual([]);
    await fixture.doc.destroy();
  });
});

function addInstance(
  graph: Awaited<ReturnType<typeof createFixture>>['graph'],
  id: string,
  properties: readonly InstancePropertyOverride[],
): void {
  const instance = createTestNode('frame', {
    instance: { componentSetId: 'set', variantId: 'variant' },
    instanceOverrides: { properties },
  });
  instance.id = id;
  graph.addNode(instance);
}

function propertiesOf(
  graph: Awaited<ReturnType<typeof createFixture>>['graph'],
  instanceId: string,
): readonly InstancePropertyOverride[] | undefined {
  return graph.getNode(instanceId)?.components.instanceOverrides?.properties;
}

async function createFixture(workspaceId: string) {
  const doc = await WorkspaceTesting.open({ workspaceId });
  const page = doc.getPages()[0]!;
  return {
    doc,
    graph: page.sceneGraph,
    pageId: page.id,
    runner: new WorkspaceActionRunner(doc),
  };
}
