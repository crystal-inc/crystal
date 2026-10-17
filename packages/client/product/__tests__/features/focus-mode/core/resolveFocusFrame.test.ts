import { beforeAll, describe, expect, it } from 'vitest';
import { nodeSceneTarget, type SceneGraph } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import {
  focusAnchorIds,
  resolveFocusFrame,
} from '@/features/focus-mode/core/resolveFocusFrame';

/**
 * Top-level frames 'page' (child 'card' → grandchild 'label') and 'other';
 * a top-level slice; a top-level section 's' holding a frame 'inner'; a
 * top-level group 'g' holding a rect 'g-child'.
 */
let graph: SceneGraph;

beforeAll(() => {
  graph = createStandaloneSceneGraph();
  graph.addNode({ ...createTestNode('frame'), id: 'page' });
  graph.addNode({ ...createTestNode('frame'), id: 'card' }, 'page');
  graph.addNode({ ...createTestNode('text'), id: 'label' }, 'card');
  graph.addNode({ ...createTestNode('frame'), id: 'other' });
  graph.addNode({ ...createTestNode('slice'), id: 'slice' });
  graph.addNode({ ...createTestNode('section'), id: 's' });
  graph.addNode({ ...createTestNode('frame'), id: 'inner' }, 's');
  graph.addNode({ ...createTestNode('group'), id: 'g' });
  graph.addNode({ ...createTestNode('rect'), id: 'g-child' }, 'g');
});

describe('resolveFocusFrame', () => {
  it.each([
    [['page'], 'page'],
    [['label'], 'page'],
    [['card', 'label'], 'page'],
  ])('resolves %j to the one top-level frame', (ids, expected) => {
    expect(resolveFocusFrame(ids, graph)).toBe(expected);
  });

  it.each([
    [[]],
    [['page', 'other']],
    [['label', 'other']],
    [['slice']],
    [['inner']], // top-level ancestor is a section, not a frame
    [['g-child']], // top-level ancestor is a group, not a frame
    [['missing']],
  ])('refuses %j', (ids) => {
    expect(resolveFocusFrame(ids, graph)).toBeNull();
  });
});

describe('focusAnchorIds', () => {
  it('anchors an instance layer by its instance', () => {
    expect(
      focusAnchorIds([
        nodeSceneTarget('a'),
        { kind: 'instance-layer', instanceId: 'i', layerPath: ['x'] as never },
      ]),
    ).toEqual(['a', 'i']);
  });
});
