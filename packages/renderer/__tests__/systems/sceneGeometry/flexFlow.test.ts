import { describe, expect, it } from 'vitest';
import { createNode, type BaseNode } from '@repo/engine/nodes';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import { flexFlowParent } from '../../../src/systems/sceneGeometry/flexFlow';

function scene(child: BaseNode, flex = true) {
  const parent = createNode('frame', {
    children: {
      clipContent: false,
      ...(flex ? { flexLayout: DEFAULT_FLEX_LAYOUT } : {}),
    },
  });
  parent.id = 'parent';
  child.id = 'child';
  child.parentId = 'parent';
  const nodes = new Map([parent, child].map((node) => [node.id, node]));
  return { getNode: (id: string) => nodes.get(id) };
}

describe('flexFlowParent', () => {
  it('names the Flex container that places a visible flow child', () => {
    expect(flexFlowParent(scene(createNode('rect', {})), 'child')).toBe(
      'parent',
    );
  });

  it('places nothing the solver leaves out of the flow', () => {
    const hidden = createNode('rect', { appearance: { visible: false } });
    const absolute = createNode('rect', {
      layoutChild: { ...DEFAULT_FLEX_ITEM_LAYOUT, participation: 'absolute' },
    });
    const nonParticipating = createNode('slice', {});
    for (const child of [hidden, absolute, nonParticipating])
      expect(flexFlowParent(scene(child), 'child')).toBeNull();
    expect(
      flexFlowParent(scene(createNode('rect', {}), false), 'child'),
    ).toBeNull();
  });

  it('reads the parent the view places a node under', () => {
    const read = scene(createNode('rect', {}));
    expect(
      flexFlowParent({ ...read, getParentId: () => null }, 'child'),
    ).toBeNull();
  });
});
