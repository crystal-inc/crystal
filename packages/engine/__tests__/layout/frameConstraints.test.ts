import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import type {
  ConstraintValue,
  TransformComponent,
} from '../../src/nodes/types';
import {
  collectConstraintParticipants,
  constraintFrameOf,
  resolveFrameConstraints,
  resolveNodeConstraints,
} from '../../src/layout/frameConstraints';
import { resolveConstraints } from '../../src/layout/resolveConstraints';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '../../src/layout/defaults';

type Graph = ReturnType<typeof createStandaloneSceneGraph>;
const MODES: readonly ConstraintValue[] = [
  'min',
  'max',
  'center',
  'stretch',
  'scale',
];
const OLD = { width: 200, height: 100 };
const NEW = { width: 500, height: 260 };

function add(
  graph: Graph,
  type: 'frame' | 'group' | 'rect' | 'path',
  id: string,
  parentId: string | undefined,
  transform: Partial<TransformComponent>,
  constraints?: { horizontal: ConstraintValue; vertical: ConstraintValue },
) {
  graph.addNode(
    {
      ...createNode(type, {
        transform: {
          x: 0,
          y: 0,
          width: 10,
          height: 10,
          rotation: 0,
          ...transform,
        },
        ...(constraints ? { constraints } : {}),
      }),
      id,
    },
    parentId,
  );
}

/** A frame holding `leaf` two groups deep: frame ⊃ outer(20,10) ⊃ inner(5,4) ⊃ leaf. */
function nested(mode: ConstraintValue): Graph {
  const graph = createStandaloneSceneGraph();
  add(graph, 'frame', 'f', undefined, OLD);
  add(graph, 'group', 'outer', 'f', { x: 20, y: 10, width: 120, height: 60 });
  add(graph, 'group', 'inner', 'outer', { x: 5, y: 4, width: 80, height: 40 });
  add(
    graph,
    'rect',
    'leaf',
    'inner',
    { x: 7, y: 6, width: 30, height: 20 },
    {
      horizontal: mode,
      vertical: mode,
    },
  );
  return graph;
}

describe('resolveFrameConstraints: groups pass constraints through', () => {
  it.each(MODES)(
    'a %s child two groups deep reflows as if it sat in the frame directly',
    (mode) => {
      const graph = nested(mode);
      const participants = collectConstraintParticipants(graph, 'f');
      expect(participants.map((p) => [p.id, p.parentId, p.via])).toEqual([
        ['leaf', 'inner', ['outer', 'inner']],
      ]);

      // The leaf's box in the frame's own space: 20+5+7, 10+4+6.
      const direct = resolveConstraints(OLD, NEW, [
        {
          id: 'leaf',
          transform: { x: 32, y: 20, width: 30, height: 20 },
          constraints: { horizontal: mode, vertical: mode },
        },
      ]).get('leaf');
      const patch = resolveFrameConstraints(OLD, NEW, participants).get('leaf');
      const offset = { x: 25, y: 14 };
      expect(patch).toEqual(
        direct && {
          ...direct,
          ...(direct.x !== undefined ? { x: direct.x - offset.x } : {}),
          ...(direct.y !== undefined ? { y: direct.y - offset.y } : {}),
        },
      );
    },
  );

  it('reflows each child of a group by its own constraint', () => {
    const graph = createStandaloneSceneGraph();
    add(graph, 'frame', 'f', undefined, OLD);
    add(graph, 'group', 'g', 'f', { x: 10, y: 10, width: 180, height: 80 });
    add(graph, 'rect', 'left', 'g', { x: 0, y: 0, width: 20, height: 20 });
    add(
      graph,
      'rect',
      'right',
      'g',
      { x: 160, y: 0, width: 20, height: 20 },
      {
        horizontal: 'max',
        vertical: 'min',
      },
    );
    add(
      graph,
      'rect',
      'bar',
      'g',
      { x: 0, y: 60, width: 180, height: 20 },
      {
        horizontal: 'stretch',
        vertical: 'max',
      },
    );

    const patches = resolveFrameConstraints(
      OLD,
      NEW,
      collectConstraintParticipants(graph, 'f'),
    );
    expect(patches).toEqual(
      new Map([
        ['right', { x: 460 }],
        ['bar', { width: 480, y: 220 }],
      ]),
    );
  });

  it('scales a turned group as one unit, its contents with it', () => {
    const graph = createStandaloneSceneGraph();
    add(graph, 'frame', 'f', undefined, OLD);
    add(
      graph,
      'group',
      'g',
      'f',
      { x: 20, y: 10, width: 100, height: 50, rotation: 30 },
      { horizontal: 'scale', vertical: 'scale' },
    );
    add(
      graph,
      'rect',
      'a',
      'g',
      { x: 10, y: 5, width: 40, height: 20 },
      {
        horizontal: 'max',
        vertical: 'max',
      },
    );

    const participants = collectConstraintParticipants(graph, 'f');
    expect(participants.map((p) => p.id)).toEqual(['g']);
    const patches = resolveFrameConstraints(OLD, NEW, participants);
    expect(patches.get('g')).toEqual({ x: 50, y: 26, width: 250, height: 130 });
    // Its child keeps its place in the group, scaled with it: 2.5 × 2.6.
    expect(patches.get('a')).toEqual({ x: 25, y: 13, width: 100, height: 52 });
  });

  it('leaves an auto-layout frame’s flow children, and what they hold, to the layout', () => {
    const graph = nested('max');
    graph.updateComponent('f', 'children', { flexLayout: DEFAULT_FLEX_LAYOUT });
    graph.updateComponent('outer', 'layoutChild', DEFAULT_FLEX_ITEM_LAYOUT);
    expect(collectConstraintParticipants(graph, 'f')).toEqual([]);

    // An absolute group is reflowed through, as in a frame without layout.
    graph.updateComponent('outer', 'layoutChild', {
      ...DEFAULT_FLEX_ITEM_LAYOUT,
      participation: 'absolute',
    });
    expect(collectConstraintParticipants(graph, 'f')).not.toEqual([]);
  });

  it('gives a group’s own constraints to every child that sets none', () => {
    const graph = createStandaloneSceneGraph();
    add(graph, 'frame', 'f', undefined, OLD);
    add(
      graph,
      'group',
      'g',
      'f',
      { x: 150, y: 10, width: 40, height: 20 },
      { horizontal: 'max', vertical: 'min' },
    );
    add(graph, 'rect', 'plain', 'g', { x: 0, y: 0, width: 10, height: 10 });
    add(
      graph,
      'rect',
      'own',
      'g',
      { x: 30, y: 0, width: 10, height: 10 },
      {
        horizontal: 'min',
        vertical: 'min',
      },
    );

    const read = (id: string) => graph.getNode(id);
    expect(resolveNodeConstraints(graph.getNode('plain')!, read)).toEqual({
      horizontal: 'max',
      vertical: 'min',
    });
    expect(
      resolveFrameConstraints(
        OLD,
        NEW,
        collectConstraintParticipants(graph, 'f'),
      ),
    ).toEqual(new Map([['plain', { x: 300 }]]));
  });

  it('finds the frame a node is constrained by, through groups only', () => {
    const graph = nested('scale');
    const read = (id: string) => graph.getNode(id);
    const found = constraintFrameOf(graph.getNode('leaf')!, read);
    expect([found?.frame.id, found?.child.id]).toEqual(['f', 'outer']);
    graph.updateComponent('outer', 'transform', { rotation: 15 });
    // A turned group is the unit its frame reflows; its children are not.
    expect(constraintFrameOf(graph.getNode('leaf')!, read)).toBeNull();
    expect(constraintFrameOf(graph.getNode('outer')!, read)?.frame.id).toBe(
      'f',
    );
  });
});

describe('resolveFrameConstraints: rotated layers', () => {
  /** World AABB of a box turned about its centre: what the layer looks like. */
  const visualBounds = (
    t: { x: number; y: number; width: number; height: number },
    degrees: number,
  ) => {
    const r = (degrees * Math.PI) / 180;
    const w =
      Math.abs(t.width * Math.cos(r)) + Math.abs(t.height * Math.sin(r));
    const h =
      Math.abs(t.width * Math.sin(r)) + Math.abs(t.height * Math.cos(r));
    const cx = t.x + t.width / 2;
    const cy = t.y + t.height / 2;
    return {
      left: cx - w / 2,
      right: cx + w / 2,
      top: cy - h / 2,
      bottom: cy + h / 2,
    };
  };
  const reflow = (
    mode: ConstraintValue,
    rotation: number,
    size: { width: number; height: number } = NEW,
  ) => {
    const graph = createStandaloneSceneGraph();
    add(graph, 'frame', 'f', undefined, OLD);
    const before = { x: 60, y: 30, width: 40, height: 20 };
    add(
      graph,
      'rect',
      'leaf',
      'f',
      { ...before, rotation },
      {
        horizontal: mode,
        vertical: mode,
      },
    );
    const patch = resolveFrameConstraints(
      OLD,
      size,
      collectConstraintParticipants(graph, 'f'),
    ).get('leaf');
    return {
      before: visualBounds(before, rotation),
      after: visualBounds({ ...before, ...patch }, rotation),
      box: { ...before, ...patch },
    };
  };
  const dx = NEW.width - OLD.width;
  const dy = NEW.height - OLD.height;

  it.each([30, 45, 90])(
    'min, max and center keep the margins of the layer’s visual bounds at %i°',
    (rotation) => {
      const min = reflow('min', rotation);
      expect(min.after.left).toBeCloseTo(min.before.left);
      expect(min.after.top).toBeCloseTo(min.before.top);
      const max = reflow('max', rotation);
      expect(NEW.width - max.after.right).toBeCloseTo(
        OLD.width - max.before.right,
      );
      expect(NEW.height - max.after.bottom).toBeCloseTo(
        OLD.height - max.before.bottom,
      );
      const center = reflow('center', rotation);
      const mid = (a: number, b: number) => (a + b) / 2;
      expect(
        mid(center.after.left, center.after.right) - NEW.width / 2,
      ).toBeCloseTo(
        mid(center.before.left, center.before.right) - OLD.width / 2,
      );
    },
  );

  it.each([30, 45, 90])(
    'scale scales the layer’s visual bounds with a uniform resize at %i°',
    (rotation) => {
      const { before, after } = reflow('scale', rotation, {
        width: OLD.width * 2,
        height: OLD.height * 2,
      });
      expect(after.left).toBeCloseTo(before.left * 2);
      expect(after.right).toBeCloseTo(before.right * 2);
      expect(after.top).toBeCloseTo(before.top * 2);
      expect(after.bottom).toBeCloseTo(before.bottom * 2);
    },
  );

  // Keeping both margins of the VISUAL bounds would mean solving
  // |cos|·dW + |sin|·dH = dx and |sin|·dW + |cos|·dH = dy, whose determinant
  // cos 2θ vanishes at 45°: no size grows a 45° layer along one axis only.
  // Stretch therefore grows the layer's own box by the frame's growth and
  // keeps its centre midway between its margins, as the visual-bounds rule
  // would: defined, finite and continuous at every angle.
  it.each([30, 45, 90])(
    'stretch grows the layer’s own box by the frame’s growth, its visual bounds centred between their margins, at %i°',
    (rotation) => {
      const { before, after, box } = reflow('stretch', rotation);
      expect(box.width).toBeCloseTo(40 + dx);
      expect(box.height).toBeCloseTo(20 + dy);
      const leftGap = after.left - before.left;
      const rightGap = after.right - before.right;
      expect(leftGap + rightGap).toBeCloseTo(dx);
      const topGap = after.top - before.top;
      const bottomGap = after.bottom - before.bottom;
      expect(topGap + bottomGap).toBeCloseTo(dy);
    },
  );
});
