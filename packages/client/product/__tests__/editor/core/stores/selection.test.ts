import { beforeEach, describe, expect, it, vi } from 'vitest';
import { componentLayerId } from '@repo/engine/scene';

const { captureCanvasTextCreationProperties } = vi.hoisted(() => ({
  captureCanvasTextCreationProperties: vi.fn(),
}));

vi.mock(
  '@/features/editor/core/text-creation-properties/captureCurrentTextCreationProperties',
  () => ({ captureCanvasTextCreationProperties }),
);

import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  createSceneSelection,
  sceneSelectionTargets,
} from '@/features/editor/core/selection/sceneSelection';

const nodeTarget = (nodeId: string) => ({ kind: 'node', nodeId }) as const;

describe('selection text-property capture ownership', () => {
  beforeEach(() => {
    useSelectionStore.setState({
      selection: createSceneSelection(),
      hoveredTarget: null,
      dropTargetFrameId: null,
      editingPathId: null,
    });
    captureCanvasTextCreationProperties.mockClear();
  });

  it('captures a user-owned selection change', () => {
    const target = nodeTarget('text-a');
    useSelectionStore.getState().setSelection([target]);

    expect(captureCanvasTextCreationProperties).toHaveBeenCalledOnce();
    expect([
      ...captureCanvasTextCreationProperties.mock.calls[0]![0],
    ]).toEqual([target]);
  });

  it('keeps exact instance-layer identity when capturing text properties', () => {
    const target = {
      kind: 'instance-layer',
      instanceId: 'instance-a',
      layerPath: [componentLayerId('component-layer-a')],
    } as const;

    useSelectionStore.getState().select(target);

    expect(captureCanvasTextCreationProperties).toHaveBeenCalledWith([target]);
  });

  it('restores history-owned selection without sampling text properties', () => {
    const snapshot = {
      targets: [nodeTarget('text-a'), nodeTarget('text-b')],
      primaryKey: '["node","text-a"]' as never,
    };
    useSelectionStore.getState().restoreSelection(snapshot);

    expect(
      sceneSelectionTargets(useSelectionStore.getState().selection),
    ).toEqual(snapshot.targets);
    expect(useSelectionStore.getState().selection.primaryKey).toBe(
      snapshot.primaryKey,
    );
    expect(captureCanvasTextCreationProperties).not.toHaveBeenCalled();
  });

  it('stores hover as a scene target', () => {
    const target = nodeTarget('text-a');

    useSelectionStore.getState().setHovered(target);

    expect(useSelectionStore.getState().hoveredTarget).toEqual(target);
  });
});
