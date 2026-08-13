import { describe, expect, it } from 'vitest';
import {
  sceneTargetKey,
  type ComponentLayerId,
  type SceneTarget,
} from '../../src/scene/targets';

const layerId = (value: string): ComponentLayerId => value as ComponentLayerId;

describe('sceneTargetKey', () => {
  it('gives independently created targets for the same instance layer one identity', () => {
    const first: SceneTarget = {
      kind: 'instance-layer',
      instanceId: 'instance-1',
      layerPath: [layerId('card'), layerId('label')],
    };
    const second: SceneTarget = {
      kind: 'instance-layer',
      instanceId: 'instance-1',
      layerPath: [layerId('card'), layerId('label')],
    };

    expect(sceneTargetKey(first)).toBe(sceneTargetKey(second));
  });

  it('keeps real nodes, instance roots, and different logical paths distinct', () => {
    const realNode: SceneTarget = { kind: 'node', nodeId: 'instance-1' };
    const instanceRoot: SceneTarget = {
      kind: 'instance-layer',
      instanceId: 'instance-1',
      layerPath: [],
    };
    const instanceChild: SceneTarget = {
      kind: 'instance-layer',
      instanceId: 'instance-1',
      layerPath: [layerId('label')],
    };

    expect(
      new Set([
        sceneTargetKey(realNode),
        sceneTargetKey(instanceRoot),
        sceneTargetKey(instanceChild),
      ]).size,
    ).toBe(3);
  });
});
