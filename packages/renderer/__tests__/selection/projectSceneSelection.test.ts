import { describe, expect, it } from 'vitest';
import { sceneTargetKey, type SceneTarget } from '@repo/engine/scene';
import {
  hoveredNodeId,
  selectedNodeIds,
} from '../../src/selection/projectSceneSelection';

const nodeTarget = (nodeId: string): SceneTarget => ({ kind: 'node', nodeId });

describe('renderer scene selection projection', () => {
  it('projects concrete node targets without leaking virtual instance layers', () => {
    const node = nodeTarget('node-a');
    const layer: SceneTarget = {
      kind: 'instance-layer',
      instanceId: 'instance-a',
      layerPath: ['layer-a' as never],
    };

    expect(
      selectedNodeIds({
        targets: new Map([
          [sceneTargetKey(node), node],
          [sceneTargetKey(layer), layer],
        ]),
        primaryKey: sceneTargetKey(layer),
        hoveredTarget: layer,
        dropTargetFrameId: null,
      }),
    ).toEqual(new Set(['node-a']));
  });

  it('projects hover only when it addresses a concrete node', () => {
    const node = nodeTarget('node-a');
    const base = {
      targets: new Map([[sceneTargetKey(node), node]]),
      primaryKey: sceneTargetKey(node),
      dropTargetFrameId: null,
    };

    expect(hoveredNodeId({ ...base, hoveredTarget: node })).toBe('node-a');
    expect(
      hoveredNodeId({
        ...base,
        hoveredTarget: {
          kind: 'instance-layer',
          instanceId: 'instance-a',
          layerPath: ['layer-a' as never],
        },
      }),
    ).toBeNull();
  });
});
