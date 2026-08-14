import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  nodeSceneTarget,
  propertyOverrideGroup,
  type InstancePropertyOverride,
} from '@repo/engine/scene';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import {
  resetInstance,
  resetInstanceOverrideGroup,
} from '@/features/editor/core/operations/component-nodes/resetInstance';
import { sceneWithTwoInstances } from '../../../../_instanceScene';

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

async function scene() {
  const built = await sceneWithTwoInstances();
  cleanups.push(built.cleanup);
  const propertyOverride = (
    definitionId: string,
    value: string,
  ): InstancePropertyOverride => ({
    layerPath: [],
    property: {
      kind: 'component-field',
      component: 'componentProperties',
      path: ['values', definitionId],
    },
    value: { kind: 'value', value },
  });
  const sizeOverride: InstancePropertyOverride = {
    layerPath: [],
    property: {
      kind: 'component-field',
      component: 'transform',
      path: ['width'],
    },
    value: { kind: 'value', value: 500 },
  };
  built.graph.updateComponent(built.instanceA, 'instanceOverrides', {
    properties: [
      propertyOverride(built.cardPropertyId, 'Buy now'),
      {
        layerPath: [],
        property: {
          kind: 'component-field',
          component: 'fills',
          path: ['fills'],
        },
        value: { kind: 'value', value: [] },
      },
    ],
  });
  built.graph.updateComponent(built.instanceB, 'instanceOverrides', {
    properties: [propertyOverride(built.badgePropertyId, 'Sale'), sizeOverride],
  });
  return { ...built, sizeOverride };
}

function overrides(
  graph: Awaited<ReturnType<typeof scene>>['graph'],
  instanceId: string,
): readonly InstancePropertyOverride[] {
  return (
    graph.getNode(instanceId)?.components.instanceOverrides?.properties ?? []
  );
}

describe('resetInstance', () => {
  it('resets every selected instance in one undo entry and one undo restores both', async () => {
    const { doc, graph, instanceA, instanceB } = await scene();
    const before = doc.undo.undoStackLength;

    const result = await resetInstance({
      targets: [nodeSceneTarget(instanceA), nodeSceneTarget(instanceB)],
      label: 'Reset instance',
    });

    expect(result.ok).toBe(true);
    expect(doc.undo.undoStackLength).toBe(before + 1);
    expect(overrides(graph, instanceA)).toEqual([]);
    expect(overrides(graph, instanceB)).toEqual([]);

    doc.undo.undo();
    expect(overrides(graph, instanceA)).not.toEqual([]);
    expect(overrides(graph, instanceB)).not.toEqual([]);
  });

  it('opens no transaction when the selected target has nothing to reset', async () => {
    const { doc, cleanInstance } = await scene();
    const before = doc.undo.undoStackLength;

    const result = await resetInstance({
      targets: [nodeSceneTarget(cleanInstance)],
      label: 'Reset instance',
    });

    expect(result.ok).toBe(true);
    expect(doc.undo.undoStackLength).toBe(before);
  });

  it('reports and rolls back a failed canonical write', async () => {
    const { doc, graph, instanceA } = await scene();
    const write = vi.spyOn(graph, 'updateComponent').mockImplementation(() => {
      throw new Error('boom');
    });
    const before = doc.undo.undoStackLength;

    const result = await resetInstance({
      targets: [nodeSceneTarget(instanceA)],
      label: 'Reset instance',
    });

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('reset-instance-failed');
    expect(doc.undo.undoStackLength).toBe(before);
    write.mockRestore();
    expect(overrides(graph, instanceA)).not.toEqual([]);
  });

  it('reports a missing scene graph instead of rejecting', async () => {
    const { instanceA } = await scene();
    useSceneStore.setState({ graph: null } as never);

    const result = await resetInstance({
      targets: [nodeSceneTarget(instanceA)],
      label: 'Reset instance',
    });

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('reset-instance-failed');
  });

  it('ignores ordinary nodes without skipping the instance beside them', async () => {
    const { graph, instanceA, plainFrame } = await scene();

    const result = await resetInstance({
      targets: [nodeSceneTarget(plainFrame), nodeSceneTarget(instanceA)],
      label: 'Reset instance',
    });

    expect(result.ok).toBe(true);
    expect(overrides(graph, instanceA)).toEqual([]);
  });
});

describe('resetInstanceOverrideGroup', () => {
  it('uses exact dynamic-property identity across a mixed component selection', async () => {
    const {
      graph,
      instanceA,
      instanceB,
      cardPropertyId,
      badgePropertyId,
      sizeOverride,
    } = await scene();

    await resetInstanceOverrideGroup({
      targets: [nodeSceneTarget(instanceA), nodeSceneTarget(instanceB)],
      group: propertyOverrideGroup({
        kind: 'component-field',
        component: 'componentProperties',
        path: ['values', cardPropertyId],
      }),
      label: 'Reset label',
    });

    expect(overrides(graph, instanceA)).toHaveLength(1);
    expect(overrides(graph, instanceB)).toEqual([
      expect.objectContaining({
        property: expect.objectContaining({
          path: ['values', badgePropertyId],
        }),
      }),
      sizeOverride,
    ]);
  });
});
