import { describe, expect, it } from 'vitest';
import { createNode } from '../../src/nodes';
import {
  instanceLayersLockedOnCanvas,
  isLockedOnCanvas,
  isTargetLockedOnCanvas,
  componentLayerId,
  nodeSceneTarget,
  type ResolvedInstanceLayerTarget,
  type SceneTarget,
} from '../../src/scene';
import { createStandaloneSceneGraph } from '../../src/testing';

describe('isLockedOnCanvas', () => {
  it('holds a locked layer and everything inside it, not its parent', () => {
    const g = createStandaloneSceneGraph();
    const outer = createNode('frame', {});
    const frame = createNode('frame', {});
    const child = createNode('frame', {});
    const grandchild = createNode('rect', {});
    g.addNode(outer);
    g.addNode(frame, outer.id);
    g.addNode(child, frame.id);
    g.addNode(grandchild, child.id);
    g.updateComponent(frame.id, 'appearance', { locked: true });

    expect(isLockedOnCanvas(g, frame.id)).toBe(true);
    expect(isLockedOnCanvas(g, child.id)).toBe(true);
    expect(isLockedOnCanvas(g, grandchild.id)).toBe(true);
    expect(isLockedOnCanvas(g, outer.id)).toBe(false);
    expect(isLockedOnCanvas(g, 'missing')).toBe(false);
  });

  it('answers an instance layer through its instance', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', {});
    const instance = createNode('frame', {});
    g.addNode(frame);
    g.addNode(instance, frame.id);
    const layer: SceneTarget = {
      kind: 'instance-layer',
      instanceId: instance.id,
      layerPath: [componentLayerId('a')],
    };
    expect(isTargetLockedOnCanvas(g, layer)).toBe(false);
    g.updateComponent(frame.id, 'appearance', { locked: true });
    expect(isTargetLockedOnCanvas(g, layer)).toBe(true);
    expect(isTargetLockedOnCanvas(g, nodeSceneTarget(instance.id))).toBe(true);
  });
});

describe('instanceLayersLockedOnCanvas', () => {
  const layer = (
    occurrenceKey: number,
    occurrenceParentKey: number,
    locked = false,
  ) =>
    ({
      occurrenceKey,
      occurrenceParentKey,
      node: createNode('rect', { appearance: { locked } }),
    }) as unknown as ResolvedInstanceLayerTarget;

  it('holds a layer locked in its main component and every layer inside it', () => {
    const lockedGroup = layer(1, 0, true);
    const inside = layer(2, 1);
    const deeper = layer(3, 2);
    const sibling = layer(4, 0);
    const locked = instanceLayersLockedOnCanvas([
      lockedGroup,
      inside,
      deeper,
      sibling,
    ]);
    expect([...locked]).toEqual([lockedGroup, inside, deeper]);
  });
});
