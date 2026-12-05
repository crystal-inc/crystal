/**
 * The gates on the hover outline, and the shape it traces once they pass.
 *
 * One rule is deliberately absent, and its absence is the point: a SELECTED
 * element keeps its outline, and this file cannot say so, because the collector
 * is no longer told the selection. That is the strongest form the rule can take
 * here — there is no argument left to re-gate on. The behaviour it produces is
 * pinned where a live selection and a live hover actually meet:
 * `ChromeProducer.test.ts`, 'hover outline over a selected element'.
 */
import { describe, it, expect } from 'vitest';
import { collectHoverChrome } from '../../../src/render-core/chrome/collectHoverChrome';
import { contourAnchors } from './_chromeContour';
import { HoverContourCache } from '../../../src/render-core/chrome/hoverContour';
import {
  getNodeWorldCorners,
  nodeWorldAffine,
  WorldTransformCache,
  type Point,
} from '@repo/engine/geometry';
import { nodeShapeDistance, type SceneGraphLike } from '@repo/engine/scene';
import type { BaseNode, SubPath } from '@repo/engine/nodes';
import { distanceToSubPaths } from '@repo/engine/paths';
import { createTestNode } from '@repo/engine/testing';
import { uniformValue } from '@repo/shared';
import type { FlatChromeContourVertex } from '../../../src/render-core/chrome/encodeChrome';
import type {
  GesturePresence,
  PresenceProvider,
} from '../../../src/core/PresenceProvider';

function makeNode(
  id: string,
  over: Partial<BaseNode['components']['transform']> = {},
  components: Partial<BaseNode['components']> = {},
): BaseNode {
  return {
    id,
    type: 'rect' as never,
    name: id,
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0, ...over },
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
      ...components,
    },
  } as unknown as BaseNode;
}

function typedNode(
  id: string,
  type: Parameters<typeof createTestNode>[0],
  init: Parameters<typeof createTestNode>[1] = {},
): BaseNode {
  const node = createTestNode(type, init);
  node.id = id;
  node.name = id;
  return node;
}

function makeGraph(nodes: Record<string, BaseNode>): SceneGraphLike {
  const getParent = (id: string): BaseNode | null => {
    const parentId = nodes[id]?.parentId;
    return parentId ? (nodes[parentId] ?? null) : null;
  };
  return {
    getNode: (id: string) => nodes[id],
    getParent,
    getChildIds: () => [],
    getRootIds: () => Object.keys(nodes),
    getAllNodes: () => new Map(Object.entries(nodes)),
    getVersion: () => 1,
    getAncestors: (id: string) => {
      const ancestors: BaseNode[] = [];
      let parent = getParent(id);
      while (parent) {
        ancestors.push(parent);
        parent = getParent(parent.id);
      }
      return ancestors;
    },
  } as unknown as SceneGraphLike;
}

const noPresence: PresenceProvider = {
  getLocalPresence: () => null,
  getRemotePresences: () => new Map(),
  setLocalPresence: () => {},
  subscribe: () => () => {},
} as unknown as PresenceProvider;

function presenceWith(presence: GesturePresence): PresenceProvider {
  return {
    ...noPresence,
    getLocalPresence: () => presence,
  } as unknown as PresenceProvider;
}

function inputs(over: Partial<Parameters<typeof collectHoverChrome>[0]>) {
  return {
    hoveredId: null,
    tool: 'move',
    graph: makeGraph({}),
    presence: noPresence,
    worldTransformCache: new WorldTransformCache(),
    ...over,
  };
}

function anchors(
  hover: NonNullable<ReturnType<typeof collectHoverChrome>>,
): Point[] {
  return contourAnchors(hover.contour);
}

function maxCornerDrift(
  actual: readonly Point[],
  expected: readonly Point[],
): number {
  return Math.max(
    ...expected.map((point) =>
      Math.min(
        ...actual.map((candidate) =>
          Math.hypot(candidate.x - point.x, candidate.y - point.y),
        ),
      ),
    ),
  );
}

/**
 * Read the wire vertices back as the contour they describe. Handle endpoints
 * ride the wire ABSOLUTE, so this un-does that to the offsets the engine's own
 * contour model stores — which is what lets a probe be asked of the SHIPPED
 * outline and of the hit test in the same units.
 */
function contourFromWire(
  vertices: readonly FlatChromeContourVertex[],
): SubPath[] {
  const subPaths: SubPath[] = [];
  for (const vertex of vertices) {
    if (vertex.startsSubPath || subPaths.length === 0) {
      subPaths.push({ vertices: [], closed: true });
    }
    subPaths[subPaths.length - 1]!.vertices.push({
      x: vertex.ax,
      y: vertex.ay,
      handleIn: vertex.hasIn
        ? { x: vertex.inX - vertex.ax, y: vertex.inY - vertex.ay }
        : null,
      handleOut: vertex.hasOut
        ? { x: vertex.outX - vertex.ax, y: vertex.outY - vertex.ay }
        : null,
      vertexType: 'straight',
    });
  }
  return subPaths;
}

describe('collectHoverChrome', () => {
  it('traces the hovered node world contour under the move tool', () => {
    const graph = makeGraph({
      a: makeNode('a', { x: 10, y: 20, width: 80, height: 40 }),
    });
    const hover = collectHoverChrome(inputs({ hoveredId: 'a', graph }))!;

    expect(hover.usesComponentAccent).toBe(false);
    // A plain rectangle's contour IS its four corners, clockwise from top-left.
    expect(anchors(hover)).toEqual([
      { x: 10, y: 20 },
      { x: 90, y: 20 },
      { x: 90, y: 60 },
      { x: 10, y: 60 },
    ]);
    expect(hover.contour.map((v) => v.startsSubPath)).toEqual([
      true,
      false,
      false,
      false,
    ]);
    expect(hover.contour.every((v) => !v.hasIn && !v.hasOut)).toBe(true);
  });

  it('uses the component accent on each family root and its nested hover target', () => {
    const families = [
      ['variant', { componentVariant: { coordinates: {} } }, 100, 130],
      [
        'set',
        { componentSet: { defaultVariantId: 'variant', variantAxes: [] } },
        330,
        360,
      ],
      [
        'instance',
        { instance: { componentSetId: 'componentVariant' } },
        560,
        590,
      ],
    ] as const;
    const nodes: Record<string, BaseNode> = {
      ordinary: makeNode('ordinary', { x: 800 }),
    };
    for (const [family, components, rootX] of families) {
      const root = makeNode(family, { x: rootX }, components as never);
      const middle = {
        ...makeNode(`${family}-middle`, { x: 10 }),
        parentId: root.id,
      };
      const leaf = {
        ...makeNode(`${family}-leaf`, { x: 20 }),
        parentId: middle.id,
      };
      Object.assign(nodes, {
        [root.id]: root,
        [middle.id]: middle,
        [leaf.id]: leaf,
      });
    }
    const graph = makeGraph(nodes);
    const base = inputs({ graph });

    const expectHover = (
      hoveredId: string,
      minX: number,
      usesComponentAccent: boolean,
    ) => {
      const hover = collectHoverChrome({ ...base, hoveredId });
      expect(hover, hoveredId).toMatchObject({ usesComponentAccent });
      expect(Math.min(...anchors(hover!).map(({ x }) => x)), hoveredId).toBe(
        minX,
      );
    };
    for (const [family, , rootX, leafX] of families) {
      expectHover(family, rootX, true);
      expectHover(`${family}-leaf`, leafX, true);
    }
    expectHover('ordinary', 800, false);
  });

  it('updates inherited hover accent after reparenting while reusing contour geometry', () => {
    const ordinary = typedNode('ordinary', 'frame');
    const component = typedNode('component', 'frame', {
      componentVariant: { coordinates: {} },
    });
    const child = { ...typedNode('child', 'rect'), parentId: ordinary.id };
    const nodes: Record<string, BaseNode> = { ordinary, component, child };
    const graph = makeGraph(nodes);
    const contourCache = new HoverContourCache();
    const read = () => collectHoverChrome(inputs({
      hoveredId: child.id,
      graph,
      contourCache,
      worldTransformCache: new WorldTransformCache(),
    }));

    const before = read();
    expect(before?.usesComponentAccent).toBe(false);
    nodes.child = { ...child, parentId: component.id };
    const inside = read();
    expect(inside?.usesComponentAccent).toBe(true);
    expect(inside?.contour).toEqual(before?.contour);
    nodes.child = { ...child, parentId: ordinary.id };
    expect(read()?.usesComponentAccent).toBe(false);
  });

  /**
   * The whole point of the change: a turned rectangle is outlined on its own
   * four corners, and the empty corners of the box it would occupy unturned are
   * not part of the outline — which is exactly where a click already falls
   * through to whatever is behind it.
   */
  it('outlines a rotated rectangle on its true corners, not on its bounding box', () => {
    const graph = makeGraph({
      a: makeNode('a', { x: 0, y: 0, width: 60, height: 30, rotation: 45 }),
    });
    const hover = collectHoverChrome(inputs({ hoveredId: 'a', graph }))!;
    const expected = getNodeWorldCorners(graph, 'a')!;

    expect(hover.contour).toHaveLength(4);
    expect(maxCornerDrift(anchors(hover), expected)).toBeLessThan(1e-9);

    const bounds = {
      minX: Math.min(...expected.map((p) => p.x)),
      minY: Math.min(...expected.map((p) => p.y)),
    };
    // The AABB's own top-left corner is not on the outline — the shape has
    // turned away from it.
    expect(
      Math.min(
        ...anchors(hover).map((p) =>
          Math.hypot(p.x - bounds.minX, p.y - bounds.minY),
        ),
      ),
    ).toBeGreaterThan(5);
  });

  it('outlines a star on its own arms rather than on four box corners', () => {
    const star = typedNode('a', 'star', {
      transform: { x: 0, y: 0, width: 100, height: 100 },
    });
    const graph = makeGraph({ a: star });
    const hover = collectHoverChrome(inputs({ hoveredId: 'a', graph }))!;

    // A five-pointed star alternates outer tips and inner notches.
    expect(hover.contour).toHaveLength(10);
    // Every anchor is a point on the star, so exactly one ring, and the notches
    // sit well inside the box the four-corner outline would have drawn.
    expect(hover.contour.filter((v) => v.startsSubPath)).toHaveLength(1);
    const radii = anchors(hover).map((p) => Math.hypot(p.x - 50, p.y - 50));
    expect(Math.min(...radii)).toBeLessThan(Math.max(...radii) * 0.75);
  });

  it('carries a path hole as its own ring rather than joining it to the outer one', () => {
    const ring = (size: number, offset: number): SubPath => ({
      closed: true,
      vertices: [
        [offset, offset],
        [offset + size, offset],
        [offset + size, offset + size],
        [offset, offset + size],
      ].map(([x, y]) => ({
        x: x!,
        y: y!,
        handleIn: null,
        handleOut: null,
        vertexType: 'straight' as const,
      })),
    });
    const node = typedNode('a', 'path', {
      transform: { x: 0, y: 0, width: 100, height: 100 },
      path: { subPaths: [ring(100, 0), ring(40, 30)], fillRule: 'evenodd' },
    });
    const graph = makeGraph({ a: node });
    const hover = collectHoverChrome(inputs({ hoveredId: 'a', graph }))!;

    expect(hover.contour).toHaveLength(8);
    expect(hover.contour.map((v) => v.startsSubPath)).toEqual([
      true,
      false,
      false,
      false,
      true,
      false,
      false,
      false,
    ]);
  });

  /**
   * The outline includes the rounded corners, and it is the SAME region the hit
   * test measures: a point tucked into the square corner a plain box outline
   * would have drawn is outside both.
   */
  it('rounds the corners the shape rounds, and agrees with the hit test about them', () => {
    const node = typedNode('a', 'rect', {
      transform: { x: 0, y: 0, width: 100, height: 60 },
      cornerRadius: { cornerRadius: uniformValue(20) },
    });
    const graph = makeGraph({ a: node });
    const hover = collectHoverChrome(inputs({ hoveredId: 'a', graph }))!;

    // Two anchors per rounded corner, each carrying the arc's handle.
    expect(hover.contour).toHaveLength(8);
    expect(hover.contour.some((v) => v.hasIn || v.hasOut)).toBe(true);
    expect(anchors(hover).some((p) => p.x === 0 && p.y === 0)).toBe(false);

    const outline = contourFromWire(hover.contour);
    const affine = nodeWorldAffine(graph, 'a');
    const probes: readonly [Point, boolean][] = [
      // In the square corner the radius cuts away: off the shape, and off the
      // drawn outline too.
      [{ x: 2, y: 2 }, false],
      // Deep inside, and on the straight middle of the left edge: on both.
      [{ x: 50, y: 30 }, true],
      [{ x: 1, y: 30 }, true],
    ];
    for (const [point, inside] of probes) {
      expect(nodeShapeDistance(node, affine, point) === 0).toBe(inside);
      expect(distanceToSubPaths(outline, point, 'nonzero') === 0).toBe(inside);
    }
  });

  it('keeps a text block on its box, which is the shape the hit test uses for it', () => {
    const node = typedNode('a', 'text', {
      transform: { x: 5, y: 7, width: 80, height: 40 },
    });
    const graph = makeGraph({ a: node });
    const hover = collectHoverChrome(inputs({ hoveredId: 'a', graph }))!;

    // The hit test has no contour for text, so the outline is the box — and
    // nothing here had to name "text" to get that.
    expect(nodeShapeDistance(node, nodeWorldAffine(graph, 'a'), { x: 6, y: 8 }))
      .toBeNull();
    expect(anchors(hover)).toEqual([
      { x: 5, y: 7 },
      { x: 85, y: 7 },
      { x: 85, y: 47 },
      { x: 5, y: 47 },
    ]);
  });

  it('keeps a nested skewed and mirrored hover outline on all four world corners', () => {
    const parent = makeNode('parent', {
      x: 100,
      y: 60,
      width: 300,
      height: 200,
      rotation: 20,
      skew: 35,
    });
    const child = {
      ...makeNode('child', {
        x: 40,
        y: 30,
        width: 120,
        height: 80,
        rotation: -15,
        skew: -20,
        flipHorizontal: true,
      }),
      parentId: parent.id,
    };
    const graph = makeGraph({ parent, child });
    const worldTransformCache = new WorldTransformCache();

    const hover = collectHoverChrome(
      inputs({ hoveredId: child.id, graph, worldTransformCache }),
    )!;
    const expected = getNodeWorldCorners(graph, child.id)!;

    expect(maxCornerDrift(anchors(hover), expected)).toBeLessThan(1e-9);
  });

  /**
   * The outline is built from the node AS THE GESTURE HAS IT. A live resize
   * changes the size the contour is built at, so reading the committed node
   * would leave the outline behind the shape it is outlining.
   */
  it('follows a live resize rather than the committed size', () => {
    const graph = makeGraph({
      a: makeNode('a', { x: 0, y: 0, width: 80, height: 40 }),
    });
    const presence = presenceWith({
      kind: 'local-transform',
      overrides: new Map([
        ['a', { transform: { x: 0, y: 0, width: 200, height: 100 } }],
      ]),
    } as unknown as GesturePresence);

    const hover = collectHoverChrome(
      inputs({ hoveredId: 'a', graph, presence }),
    )!;
    expect(anchors(hover)).toEqual([
      { x: 0, y: 0 },
      { x: 200, y: 0 },
      { x: 200, y: 100 },
      { x: 0, y: 100 },
    ]);
  });

  /**
   * The other half of the same sentence, and the one that is easy to leave
   * unpinned: the outline is placed by the affine the gesture has PUT the
   * element at, not by the one the graph still records.
   *
   * The state is reachable, and not exotically. `SelectionHandler.updateHover`
   * keeps updating hover through every gesture but marquee, so a child of a
   * frame the user is dragging hovers, and its world affine is displaced
   * through its parent while its own transform never moves. Reading the
   * committed affine leaves that child's outline behind at the place the frame
   * used to be.
   */
  it('follows a live drag of the hovered element ancestor, not the committed place', () => {
    const parent = makeNode('parent', { x: 0, y: 0, width: 200, height: 200 });
    const child = {
      ...makeNode('child', { x: 20, y: 30, width: 40, height: 20 }),
      parentId: parent.id,
    };
    const graph = makeGraph({ parent, child });
    // Drag presence carries the dragged node's TRUE WORLD position, so this is
    // the frame 300 right and 100 down from where the graph still has it.
    const presence = presenceWith({
      kind: 'drag',
      overrides: new Map([['parent', { transform: { x: 300, y: 100 } }]]),
    } as unknown as GesturePresence);

    const hover = collectHoverChrome(
      inputs({
        // The PARENT is what the user grabbed; the child rides along under it.
        hoveredId: 'child',
        graph,
        presence,
      }),
    )!;

    expect(anchors(hover)).toEqual([
      { x: 320, y: 130 },
      { x: 360, y: 130 },
      { x: 360, y: 150 },
      { x: 320, y: 150 },
    ]);
  });

  it('suppresses hover without a valid measured move target', () => {
    const graph = makeGraph({
      visible: makeNode('visible'),
      unmeasured: makeNode('unmeasured', { width: Number.NaN, height: 40 }),
    });
    const base = inputs({ graph });

    expect(
      collectHoverChrome({ ...base, hoveredId: 'visible' }),
    ).not.toBeNull();
    expect(collectHoverChrome(base), 'no hovered id').toBeNull();
    expect(
      collectHoverChrome({ ...base, hoveredId: 'missing' }),
      'deleted node',
    ).toBeNull();
    expect(
      collectHoverChrome({ ...base, hoveredId: 'unmeasured' }),
      'invalid size',
    ).toBeNull();
    expect(
      collectHoverChrome({
        ...base,
        hoveredId: 'visible',
        tool: 'rectangle',
      }),
      'non-move tool',
    ).toBeNull();
  });
});
