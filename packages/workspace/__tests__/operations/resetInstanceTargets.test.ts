import { describe, expect, it } from 'vitest';
import type { InstancePropertyOverride } from '@repo/engine/scene';
import { componentLayerId, propertyOverrideGroup } from '@repo/engine/scene';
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
  value: { kind: 'value', value: 'Custom instance' },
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
      { instanceId: 'instance-a', properties: [] },
      { instanceId: 'instance-b', properties: [] },
    ]);

    const undoBefore = fixture.doc.undo.undoStackLength;
    const result = await fixture.runner.run('Reset instances', (mutation) =>
      resetInstanceTargets(mutation, plan),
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
        properties: [ROOT_NAME, CHILD_FILL, CARD_PROPERTY],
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
