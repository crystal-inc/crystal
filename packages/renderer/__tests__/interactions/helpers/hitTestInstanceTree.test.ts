import { describe, expect, it } from 'vitest';
import {
  IDENTITY_AFFINE,
  mapAffinePoint,
  transformAffine,
  translateAffine,
} from '@repo/engine/geometry';
import { createTestNode } from '@repo/engine/testing';
import { uniformValue } from '@repo/shared';
import {
  componentLayerId,
  nodeSceneTarget,
  type ResolvedInstanceTree,
  type ResolvedSceneTarget,
  sceneTargetKey,
  type SceneTarget,
} from '@repo/engine/scene';
import {
  hitTestInstanceTree,
  resolveInstanceClickTarget,
} from '../../../src/interactions/helpers/hitTestInstanceTree';

const root = createTestNode('frame', {
  instance: { componentSetId: 'set', variantId: 'variant' },
  instanceOverrides: { properties: [] },
});
root.id = 'instance';

function clipNode(width: number, height: number, cornerRadius = 0) {
  return createTestNode('frame', {
    transform: { x: 0, y: 0, width, height, rotation: 0 },
    children: { clipContent: true },
    cornerRadius: { cornerRadius: uniformValue(cornerRadius) },
  });
}

function layer(
  id: string,
  options: {
    readonly x?: number;
    readonly y?: number;
    readonly width?: number;
    readonly height?: number;
    readonly rotation?: number;
    readonly visible?: boolean;
    readonly clipChain?: ResolvedSceneTarget['clipChain'];
    readonly outlineOnly?: boolean;
    readonly kind?: 'rect' | 'star' | 'text' | 'ellipse';
  } = {},
): ResolvedSceneTarget {
  const logicalId = componentLayerId(id);
  const source = createTestNode(options.outlineOnly ? 'slice' : options.kind ?? 'rect', {
    transform: {
      x: 0,
      y: 0,
      width: options.width ?? 20,
      height: options.height ?? 10,
      rotation: 0,
    },
    appearance: { visible: options.visible ?? true },
    componentLayer: { id: logicalId },
  });
  source.id = `source-${id}`;
  const transform = {
    x: options.x ?? 0,
    y: options.y ?? 0,
    width: options.width ?? 20,
    height: options.height ?? 10,
    rotation: options.rotation ?? 0,
  };
  const target: SceneTarget = {
    kind: 'instance-layer',
    instanceId: root.id,
    layerPath: [logicalId],
  };
  return {
    target,
    node: source,
    sourceNode: source,
    rootInstance: root,
    layerPath: [logicalId],
    parentTarget: nodeSceneTarget(root.id),
    worldAffine: transformAffine(transform),
    clipChain: options.clipChain ?? [],
  };
}

function tree(layers: readonly ResolvedSceneTarget[]): ResolvedInstanceTree {
  return {
    root: {
      target: nodeSceneTarget(root.id),
      node: root,
      sourceNode: root,
      rootInstance: root,
      layerPath: [],
      parentTarget: null,
      worldAffine: IDENTITY_AFFINE,
      clipChain: [],
    },
    layers,
  };
}

describe('hitTestInstanceTree', () => {
  it('returns the deepest topmost logical layer through its world transform', () => {
    const bottom = layer('bottom', { x: 100, y: 80, width: 40, height: 20 });
    const top = layer('top', {
      x: 100,
      y: 80,
      width: 40,
      height: 20,
      rotation: 35,
    });
    const point = mapAffinePoint(top.worldAffine, { x: 20, y: 10 });

    expect(hitTestInstanceTree(tree([bottom, top]), point)).toBe(top);
  });

  it('ignores hidden layers and points cut off by an inherited clip', () => {
    const hidden = layer('hidden', {
      x: 50,
      y: 0,
      visible: false,
    });
    const clipped = layer('clipped', {
      x: 50,
      y: 0,
      clipChain: [
        {
          node: clipNode(20, 20),
          worldAffine: translateAffine(0, 0),
        },
      ],
    });

    expect(hitTestInstanceTree(tree([hidden, clipped]), { x: 55, y: 5 })).toBeNull();
  });

  it('keeps outline tolerance in world units under a scaled resolved transform', () => {
    const outline = layer('outline', {
      width: 20,
      height: 10,
      outlineOnly: true,
    });
    const scaled: ResolvedSceneTarget = {
      ...outline,
      worldAffine: { a: 10, b: 0, c: 0, d: 10, tx: 0, ty: 0 },
    };

    expect(
      hitTestInstanceTree(tree([scaled]), { x: 20, y: 50 }, 4),
    ).toBeNull();
    expect(
      hitTestInstanceTree(tree([scaled]), { x: 3, y: 50 }, 4),
    ).toBe(scaled);
  });

  it('resolves a logical layer by its contour, not the box around it', () => {
    const behind = layer('behind', { x: 0, y: 0, width: 200, height: 200 });
    const disc = layer('disc', { x: 0, y: 0, width: 200, height: 200, kind: 'ellipse' });
    const resolved = tree([behind, disc]);

    expect(hitTestInstanceTree(resolved, { x: 100, y: 100 })).toBe(disc);
    // Inside the ellipse's own box, ~40 units outside the ellipse itself.
    expect(hitTestInstanceTree(resolved, { x: 10, y: 10 })).toBe(behind);
  });

  it('carries a turned layer’s own frame into the answer', () => {
    const behind = layer('behind', { x: 0, y: 0, width: 200, height: 200 });
    const turned = layer('turned', {
      x: 50,
      y: 50,
      width: 100,
      height: 100,
      rotation: 45,
    });
    const resolved = tree([behind, turned]);

    // The turned square's centre is on it.
    expect(hitTestInstanceTree(resolved, { x: 100, y: 100 })).toBe(turned);
    // Its turned corner reaches past the box it would occupy unturned.
    expect(hitTestInstanceTree(resolved, { x: 100, y: 32 })).toBe(turned);
    // The corner of its bounding box is empty: the layer behind takes the point.
    expect(hitTestInstanceTree(resolved, { x: 55, y: 55 })).toBe(behind);
  });

  it('lets a click through the notch between a star layer’s arms', () => {
    const behind = layer('behind', { x: 0, y: 0, width: 200, height: 200 });
    const star = layer('star', { x: 0, y: 0, width: 200, height: 200, kind: 'star' });
    const resolved = tree([behind, star]);

    expect(hitTestInstanceTree(resolved, { x: 100, y: 100 })).toBe(star);
    expect(hitTestInstanceTree(resolved, { x: 30, y: 12 })).toBe(behind);
  });

  it('keeps a text layer selectable from anywhere in its box', () => {
    const text = layer('text', { x: 0, y: 0, width: 100, height: 40, kind: 'text' });
    expect(hitTestInstanceTree(tree([text]), { x: 99, y: 39 })).toBe(text);
    expect(hitTestInstanceTree(tree([text]), { x: 101, y: 39 })).toBeNull();
  });

  it('still refuses a shape hit that falls outside an inherited clip', () => {
    const clipped = layer('clipped', {
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      clipChain: [
        {
          node: clipNode(40, 100),
          worldAffine: translateAffine(0, 0),
        },
      ],
    });
    // Squarely on the rectangle both times; only the second is inside the clip.
    expect(hitTestInstanceTree(tree([clipped]), { x: 60, y: 50 })).toBeNull();
    expect(hitTestInstanceTree(tree([clipped]), { x: 20, y: 50 })).toBe(
      clipped,
    );
  });

  it('honours rounded corners in an inherited clip', () => {
    const clipped = layer('rounded-clip', {
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      clipChain: [
        {
          node: clipNode(100, 100, 40),
          worldAffine: translateAffine(0, 0),
        },
      ],
    });

    expect(hitTestInstanceTree(tree([clipped]), { x: 2, y: 2 })).toBeNull();
    expect(hitTestInstanceTree(tree([clipped]), { x: 50, y: 2 })).toBe(clipped);
  });

  it('forgives a near miss on a layer, the same distance anything else gets', () => {
    // A hairline layer: 40 wide and 1 tall. Without an allowance it is a
    // one-pixel target, which is exactly the complaint outside an instance too.
    const hair = layer('hair', { x: 100, y: 80, width: 40, height: 1 });

    expect(hitTestInstanceTree(tree([hair]), { x: 120, y: 84 }, 0, 5)).toBe(hair);
    expect(hitTestInstanceTree(tree([hair]), { x: 120, y: 87 }, 0, 5)).toBeNull();
    // Off its end, the allowance is the straight line to the corner: 4 across
    // and 3 down is 5 away and still granted, 4 and 4 is 5.66 and is not.
    expect(hitTestInstanceTree(tree([hair]), { x: 144, y: 84 }, 0, 5)).toBe(hair);
    expect(hitTestInstanceTree(tree([hair]), { x: 144, y: 85 }, 0, 5)).toBeNull();
    // And with no allowance it is the one-pixel target it always was.
    expect(hitTestInstanceTree(tree([hair]), { x: 120, y: 84 }, 0, 0)).toBeNull();
  });

  it('gives a near layer to the pointer over a farther one that is on top', () => {
    // Two hairlines either side of the pointer at (120, 90): `near` occupies
    // y 91–92, one unit below it; `far` occupies y 85–86, four units above.
    // BOTH are inside the allowance — that is what makes the order matter —
    // and `far` is LAST, so it is the topmost and would win any first-hit walk.
    const near = layer('near', { x: 100, y: 91, width: 40, height: 1 });
    const far = layer('far', { x: 100, y: 85, width: 40, height: 1 });

    expect(hitTestInstanceTree(tree([near, far]), { x: 120, y: 90 }, 0, 5)).toBe(near);
    // Nothing about z-order changed. A pointer ON the topmost still takes it.
    expect(hitTestInstanceTree(tree([near, far]), { x: 120, y: 85.5 }, 0, 5)).toBe(far);
  });

  it('and an exact tie between two layers still goes to the topmost', () => {
    // 84–85 and 90–91, with the pointer at 87.5: two and a half units from
    // each. Nearest cannot separate them, so z-order decides — `below` is last.
    const above = layer('above', { x: 100, y: 84, width: 40, height: 1 });
    const below = layer('below', { x: 100, y: 90, width: 40, height: 1 });

    expect(
      hitTestInstanceTree(tree([above, below]), { x: 120, y: 87.5 }, 0, 5),
    ).toBe(below);
    // Half a unit towards `above` breaks the tie, so it is the tie that
    // produced `below` and not a blanket preference for whatever is on top.
    expect(
      hitTestInstanceTree(tree([above, below]), { x: 120, y: 87 }, 0, 5),
    ).toBe(above);
  });

  it('keeps virtual containers closed and exposes their direct child only as an entry target', () => {
    const container = layer('container');
    const child = layer('child');
    const childTarget: SceneTarget = {
      kind: 'instance-layer',
      instanceId: root.id,
      layerPath: [componentLayerId('container'), componentLayerId('child')],
    };
    const nestedChild: ResolvedSceneTarget = {
      ...child,
      target: childTarget,
      layerPath: childTarget.layerPath,
      parentTarget: container.target,
    };
    const sibling = { ...layer('sibling'), parentTarget: container.target };
    const otherContainer = layer('other-container');
    const otherChild = { ...layer('other-child'), parentTarget: otherContainer.target };
    const resolvedTree = tree([container, nestedChild, sibling, otherContainer, otherChild]);

    expect(
      resolveInstanceClickTarget(resolvedTree, nestedChild, new Set()),
    ).toEqual({ target: nodeSceneTarget(root.id), childEntry: container.target });
    expect(
      resolveInstanceClickTarget(
        resolvedTree,
        nestedChild,
        new Set([sceneTargetKey(nodeSceneTarget(root.id))]),
      ),
    ).toEqual({ target: nodeSceneTarget(root.id), childEntry: container.target });
    expect(
      resolveInstanceClickTarget(
        resolvedTree,
        nestedChild,
        new Set([sceneTargetKey(container.target)]),
      ),
    ).toEqual({ target: container.target, childEntry: nestedChild.target });
    expect(
      resolveInstanceClickTarget(
        resolvedTree,
        nestedChild,
        new Set([sceneTargetKey(nestedChild.target)]),
      ),
    ).toEqual({ target: nestedChild.target, childEntry: null });
    const entered = new Set([sceneTargetKey(nestedChild.target)]);
    expect(resolveInstanceClickTarget(resolvedTree, sibling, entered)).toEqual({
      target: sibling.target, childEntry: null,
    });
    expect(resolveInstanceClickTarget(resolvedTree, otherChild, entered)).toEqual({
      target: otherContainer.target, childEntry: otherChild.target,
    });
  });
});
