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
  InstanceTreeHierarchy,
  type KeyedResolvedInstanceTree,
  type ResolvedClipLink,
  type ResolvedInstanceLayerTarget,
  type ResolvedSceneTarget,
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

let nextOccurrenceKey = 1;

function layer(
  id: string,
  options: {
    readonly parent?: ResolvedInstanceLayerTarget;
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
): ResolvedInstanceLayerTarget {
  const logicalId = componentLayerId(id);
  const source = createTestNode(
    options.outlineOnly ? 'slice' : (options.kind ?? 'rect'),
    {
      transform: {
        x: 0,
        y: 0,
        width: options.width ?? 20,
        height: options.height ?? 10,
        rotation: 0,
      },
      appearance: { visible: options.visible ?? true },
      componentLayer: { id: logicalId },
    },
  );
  source.id = `source-${id}`;
  const transform = {
    x: options.x ?? 0,
    y: options.y ?? 0,
    width: options.width ?? 20,
    height: options.height ?? 10,
    rotation: options.rotation ?? 0,
  };
  const layerPath = [...(options.parent?.layerPath ?? []), logicalId];
  const target: SceneTarget = {
    kind: 'instance-layer',
    instanceId: root.id,
    layerPath,
  };
  return {
    target,
    node: source,
    sourceNode: source,
    rootInstance: root,
    layerPath,
    parentTarget: options.parent?.target ?? nodeSceneTarget(root.id),
    occurrenceKey: nextOccurrenceKey++,
    occurrenceParentKey: options.parent?.occurrenceKey ?? 0,
    directOverrides: [],
    keptOverrides: [],
    overridesBelow: false,
    enclosingComponent: { pageId: 'page', nodeId: 'set' },
    worldAffine: transformAffine(transform),
    clipAncestor:
      options.clipChain?.reduce<ResolvedClipLink | null>(
        (parent, clip) => ({ parent, clip }),
        null,
      ) ?? null,
    clipChain: options.clipChain ?? [],
  };
}

function tree(
  layers: readonly ResolvedInstanceLayerTarget[],
): KeyedResolvedInstanceTree {
  const resolvedRoot: ResolvedSceneTarget = {
    target: nodeSceneTarget(root.id),
    node: root,
    sourceNode: root,
    rootInstance: root,
    layerPath: [],
    parentTarget: null,
    worldAffine: IDENTITY_AFFINE,
    clipChain: [],
  };
  return {
    root: resolvedRoot,
    occurrence: { layers },
    layers,
    hierarchy: new InstanceTreeHierarchy(resolvedRoot, layers),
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

  it('passes a pointing hit through a layer its main component locks, and through what is inside it', () => {
    const beneath = layer('beneath', { x: 100, y: 80, width: 40, height: 20 });
    const group = layer('group', { x: 100, y: 80, width: 40, height: 20 });
    group.node.components.appearance.locked = true;
    const inside = layer('inside', {
      parent: group,
      x: 100,
      y: 80,
      width: 40,
      height: 20,
    });
    const resolved = tree([beneath, group, inside]);
    const point = { x: 110, y: 85 };

    // The eyedropper samples what is drawn; a pick passes through the lock.
    expect(hitTestInstanceTree(resolved, point)).toBe(inside);
    expect(hitTestInstanceTree(resolved, point, 0, 0, 'pass-through')).toBe(
      beneath,
    );
  });

  it('ignores hidden layers and enforces rectangular and rounded ancestral clips', () => {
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

    expect(
      hitTestInstanceTree(tree([hidden, clipped]), { x: 55, y: 5 }),
    ).toBeNull();

    const rectClipped = layer('clipped-rectangle', {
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
    const rectClipTree = tree([rectClipped]);
    expect(hitTestInstanceTree(rectClipTree, { x: 60, y: 50 })).toBeNull();
    expect(hitTestInstanceTree(rectClipTree, { x: 20, y: 50 })).toBe(
      rectClipped,
    );

    const roundedClipped = layer('rounded-clip', {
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

    const roundedClipTree = tree([roundedClipped]);
    expect(hitTestInstanceTree(roundedClipTree, { x: 2, y: 2 })).toBeNull();
    expect(hitTestInstanceTree(roundedClipTree, { x: 50, y: 2 })).toBe(
      roundedClipped,
    );
  });

  it('keeps outline tolerance in world units under a scaled resolved transform', () => {
    const outline = layer('outline', {
      width: 20,
      height: 10,
      outlineOnly: true,
    });
    const scaled: ResolvedInstanceLayerTarget = {
      ...outline,
      worldAffine: { a: 10, b: 0, c: 0, d: 10, tx: 0, ty: 0 },
    };

    const resolved = tree([scaled]);
    expect(hitTestInstanceTree(resolved, { x: 20, y: 50 }, 4)).toBeNull();
    expect(hitTestInstanceTree(resolved, { x: 3, y: 50 }, 4)).toBe(scaled);
  });

  it('uses ellipse and star contours, a turned rectangle frame and full text bounds for pointer hits', () => {
    const behind = layer('behind', { x: 0, y: 0, width: 200, height: 200 });
    const disc = layer('disc', {
      x: 0,
      y: 0,
      width: 200,
      height: 200,
      kind: 'ellipse',
    });
    const resolved = tree([behind, disc]);

    expect(hitTestInstanceTree(resolved, { x: 100, y: 100 })).toBe(disc);
    // Inside the ellipse's own box, ~40 units outside the ellipse itself.
    expect(hitTestInstanceTree(resolved, { x: 10, y: 10 })).toBe(behind);

    const star = layer('star', {
      x: 0,
      y: 0,
      width: 200,
      height: 200,
      kind: 'star',
    });
    const starTree = tree([behind, star]);

    expect(hitTestInstanceTree(starTree, { x: 100, y: 100 })).toBe(star);
    expect(hitTestInstanceTree(starTree, { x: 30, y: 12 })).toBe(behind);

    const turned = layer('turned', {
      x: 50,
      y: 50,
      width: 100,
      height: 100,
      rotation: 45,
    });
    const turnedTree = tree([behind, turned]);

    // The turned square's centre is on it.
    expect(hitTestInstanceTree(turnedTree, { x: 100, y: 100 })).toBe(turned);
    // Its turned corner reaches past the box it would occupy unturned.
    expect(hitTestInstanceTree(turnedTree, { x: 100, y: 32 })).toBe(turned);
    // The corner of its bounding box is empty: the layer behind takes the point.
    expect(hitTestInstanceTree(turnedTree, { x: 55, y: 55 })).toBe(behind);

    const text = layer('text', {
      x: 0,
      y: 0,
      width: 100,
      height: 40,
      kind: 'text',
    });
    const textTree = tree([text]);
    expect(hitTestInstanceTree(textTree, { x: 99, y: 39 })).toBe(text);
    expect(hitTestInstanceTree(textTree, { x: 101, y: 39 })).toBeNull();
  });

  it('shares clip checks across a deep miss and stops at the first visible hit', () => {
    const depth = 4096;
    const body = layer('body', { width: 100, height: 100 });
    const rounded = {
      node: clipNode(20, 20, 10),
      worldAffine: IDENTITY_AFFINE,
    };
    const inner = { node: clipNode(100, 100), worldAffine: IDENTITY_AFFINE };
    const layers: ResolvedInstanceLayerTarget[] = [];
    let parent: ResolvedClipLink | null = null;
    let edges = 0;
    let contours = 0;
    const visitedLayers = new Set<number>();
    for (let i = 0; i < depth; i++) {
      const outer: ResolvedClipLink | null = parent;
      const link: ResolvedClipLink = {
        get parent(): ResolvedClipLink | null {
          edges++;
          return outer;
        },
        get clip() {
          contours++;
          return i === 0 ? rounded : inner;
        },
      };
      layers.push({
        ...body,
        get node() {
          visitedLayers.add(i);
          return body.node;
        },
        clipAncestor: link,
        get clipChain(): ResolvedSceneTarget['clipChain'] {
          throw new Error('hit testing expanded a clip array');
        },
      });
      parent = link;
    }

    expect(hitTestInstanceTree({ layers }, { x: 1, y: 1 })).toBeNull();
    expect(visitedLayers.size).toBe(depth);
    expect(contours).toBe(1);
    expect(edges).toBe(depth);

    visitedLayers.clear();
    contours = 0;
    edges = 0;
    expect(hitTestInstanceTree({ layers }, { x: 10, y: 10 })).toBe(
      layers.at(-1),
    );
    expect(contours).toBe(depth);
    expect(edges).toBe(depth);
    expect([...visitedLayers]).toEqual([depth - 1]);
  });

  it('forgives a near miss on a layer, the same distance anything else gets', () => {
    // A hairline layer: 40 wide and 1 tall. Without an allowance it is a
    // one-pixel target, which is exactly the complaint outside an instance too.
    const hair = layer('hair', { x: 100, y: 80, width: 40, height: 1 });

    const resolved = tree([hair]);
    expect(hitTestInstanceTree(resolved, { x: 120, y: 84 }, 0, 5)).toBe(hair);
    expect(hitTestInstanceTree(resolved, { x: 120, y: 87 }, 0, 5)).toBeNull();
    // Off its end, the allowance is the straight line to the corner: 4 across
    // and 3 down is 5 away and still granted, 4 and 4 is 5.66 and is not.
    expect(hitTestInstanceTree(resolved, { x: 144, y: 84 }, 0, 5)).toBe(hair);
    expect(hitTestInstanceTree(resolved, { x: 144, y: 85 }, 0, 5)).toBeNull();
    // And with no allowance it is the one-pixel target it always was.
    expect(hitTestInstanceTree(resolved, { x: 120, y: 84 }, 0, 0)).toBeNull();
  });

  it('prefers the closest eligible hit and honors z-order for exact ties', () => {
    // Two hairlines either side of the pointer at (120, 90): `near` occupies
    // y 91–92, one unit below it; `far` occupies y 85–86, four units above.
    // BOTH are inside the allowance (that is what makes the order matter)
    // and `far` is LAST, so it is the topmost and would win any first-hit walk.
    const near = layer('near', { x: 100, y: 91, width: 40, height: 1 });
    const far = layer('far', { x: 100, y: 85, width: 40, height: 1 });

    const resolved = tree([near, far]);
    expect(hitTestInstanceTree(resolved, { x: 120, y: 90 }, 0, 5)).toBe(near);
    // Nothing about z-order changed. A pointer ON the topmost still takes it.
    expect(hitTestInstanceTree(resolved, { x: 120, y: 85.5 }, 0, 5)).toBe(far);

    // 84–85 and 90–91, with the pointer at 87.5: two and a half units from
    // each. Nearest cannot separate them, so z-order decides: `below` is last.
    const above = layer('above', { x: 100, y: 84, width: 40, height: 1 });
    const below = layer('below', { x: 100, y: 90, width: 40, height: 1 });

    const tieTree = tree([above, below]);
    expect(hitTestInstanceTree(tieTree, { x: 120, y: 87.5 }, 0, 5)).toBe(below);
    // Half a unit towards `above` breaks the tie, so it is the tie that
    // produced `below` and not a blanket preference for whatever is on top.
    expect(hitTestInstanceTree(tieTree, { x: 120, y: 87 }, 0, 5)).toBe(above);
  });

  it('enters children across occurrences of the same selected logical parent', () => {
    const first = layer('shared');
    const selected = layer('first-child', { parent: first });
    const second = layer('shared');
    const hit = layer('second-child', { parent: second });
    const resolved = tree([first, selected, second, hit]);
    expect(
      resolveInstanceClickTarget(resolved, hit, [selected.target]),
    ).toEqual({
      target: hit.target,
      childEntry: null,
    });
    expect(
      resolveInstanceClickTarget(resolved, second, [first.target]),
    ).toEqual({
      target: second.target,
      childEntry: null,
    });
  });

  it('resolves an instance click without materializing intermediate or unrelated path prefixes', () => {
    const branch = layer('container');
    const directChild = layer('child', { parent: branch });
    const intermediate = layer('intermediate', { parent: directChild });
    const tip = layer('tip', { parent: intermediate });
    const unrelated = layer('unrelated');
    for (const unused of [unrelated, intermediate]) {
      for (const owner of [unused, unused.target]) {
        Object.defineProperty(owner, 'layerPath', {
          get() {
            throw new Error('click materialized an unused occurrence path');
          },
        });
      }
    }
    const resolved = tree([unrelated, branch, directChild, intermediate, tip]);
    const hit = hitTestInstanceTree(resolved, { x: 1, y: 1 })!;
    const click = resolveInstanceClickTarget(resolved, hit, new Set());
    expect(click.target).toBe(resolved.root.target);
    expect(click.childEntry).toBe(branch.target);
    const selected = resolveInstanceClickTarget(resolved, hit, [branch.target]);
    expect(selected.target).toBe(branch.target);
    expect(selected.childEntry).toBe(directChild.target);
  });

  it('keeps virtual containers closed and exposes their direct child only as an entry target', () => {
    const container = layer('container');
    const nestedChild = layer('child', { parent: container });
    const sibling = layer('sibling', { parent: container });
    const otherContainer = layer('other-container');
    const otherChild = layer('child', { parent: otherContainer });
    const resolvedTree = tree([
      container,
      nestedChild,
      sibling,
      otherContainer,
      otherChild,
    ]);

    expect(
      resolveInstanceClickTarget(resolvedTree, nestedChild, new Set()),
    ).toEqual({
      target: nodeSceneTarget(root.id),
      childEntry: container.target,
    });
    expect(
      resolveInstanceClickTarget(resolvedTree, nestedChild, [
        nodeSceneTarget(root.id),
      ]),
    ).toEqual({
      target: nodeSceneTarget(root.id),
      childEntry: container.target,
    });
    expect(
      resolveInstanceClickTarget(resolvedTree, nestedChild, [container.target]),
    ).toEqual({ target: container.target, childEntry: nestedChild.target });
    expect(
      resolveInstanceClickTarget(resolvedTree, nestedChild, [
        nestedChild.target,
      ]),
    ).toEqual({ target: nestedChild.target, childEntry: null });
    const staleSelection: SceneTarget[] = [
      {
        kind: 'instance-layer',
        instanceId: 'other-instance',
        layerPath: nestedChild.layerPath,
      },
      {
        kind: 'instance-layer',
        instanceId: root.id,
        layerPath: [...nestedChild.layerPath, componentLayerId('removed')],
      },
    ];
    expect(
      resolveInstanceClickTarget(resolvedTree, sibling, staleSelection),
    ).toEqual({
      target: nodeSceneTarget(root.id),
      childEntry: container.target,
    });
    const entered = [nestedChild.target];
    expect(resolveInstanceClickTarget(resolvedTree, sibling, entered)).toEqual({
      target: sibling.target,
      childEntry: null,
    });
    expect(
      resolveInstanceClickTarget(resolvedTree, otherChild, entered),
    ).toEqual({
      target: otherContainer.target,
      childEntry: otherChild.target,
    });
  });
});
