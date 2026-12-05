import { createNode } from '@repo/engine/nodes';
import { uniformValue } from '@repo/shared';
import { createTestNode } from '@repo/engine/testing';
import { nodeSceneTarget } from '@repo/engine/scene';
import { collectHoverChrome } from '../../../src/render-core/chrome/collectHoverChrome';
import { buildSelectionHitGeometry } from '../../../src/interactions/helpers/selectionHitGeometry';
import { describe, it, expect } from 'vitest';
import {
  collectSelectionChrome as collectSelectionChromeImpl,
  type CollectSelectionChromeInputs,
} from '../../../src/render-core/chrome/collectSelectionChrome';
import {
  ALL_HANDLES_MASK,
  HANDLE_BIT,
} from '../../../src/rendering/helpers/selectionGeometry';
import {
  COMPONENT_SELECTION_COLOR,
  CONTAINER_LABEL_ACTIVE_COLOR,
} from '../../../src/config';
import {
  getNodeWorldCorners,
  getRotatedCornersWorld,
  WorldTransformCache,
  type Point,
} from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { BaseNode } from '@repo/engine/nodes';
import type { PresenceProvider } from '../../../src/core/PresenceProvider';
import type { FlatChromeBox } from '../../../src/render-core/chrome/encodeChrome';
import { resolveBoxLabelPlacement } from '../../../src/rendering/helpers/boxLabelPlacement';
import { CONTAINER_NAME_PLACEMENT } from '../../../src/rendering/helpers/containerLabelLayout';

function makeNode(
  id: string,
  over: Partial<BaseNode['components']['transform']> = {},
  type = 'rect',
): BaseNode {
  return {
    id,
    type: type as never,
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
    },
  } as unknown as BaseNode;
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

// Presence with no active gesture (committed transforms win).
const noPresence: PresenceProvider = {
  getLocalPresence: () => null,
  getRemotePresences: () => new Map(),
  setLocalPresence: () => {},
  subscribe: () => () => {},
} as unknown as PresenceProvider;

function collectSelectionChrome(
  inputs: Omit<CollectSelectionChromeInputs, 'viewportScale'> & {
    viewportScale?: number;
  },
) {
  return collectSelectionChromeImpl({ viewportScale: 1, ...inputs });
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

function flatBoxCorners(box: FlatChromeBox): Point[] {
  return getRotatedCornersWorld(
    box.x,
    box.y,
    box.w,
    box.h,
    (box.rotation * 180) / Math.PI,
    (box.skew * 180) / Math.PI,
  );
}

/** Non-opaque accent so the badge's opaque-alpha policy is observable. */
const ACTIVE_LABEL_COLOR = ((CONTAINER_LABEL_ACTIVE_COLOR << 8) | 0xff) >>> 0;

describe('collectSelectionChrome', () => {
  it('hides every corner square only after projected handles overlap', () => {
    const graph = makeGraph({ a: makeNode('a', { width: 16, height: 40 }) });
    const input = {
      selectedIds: new Set(['a']),
      dropTargetFrameId: null,
      graph,
      presence: noPresence,
      worldTransformCache: new WorldTransformCache(),
    };

    expect(
      collectSelectionChrome({ ...input, viewportScale: 0.5 }).selection[0]
        ?.handleMask,
    ).toBe(ALL_HANDLES_MASK);
    expect(
      collectSelectionChrome({ ...input, viewportScale: 0.49 }).selection[0]
        ?.handleMask,
    ).toBe(HANDLE_BIT.n | HANDLE_BIT.e | HANDLE_BIT.s | HANDLE_BIT.w);
  });

  it('draws each selected shape contour without hover and hides it during Move', () => {
    const ellipse = createTestNode('ellipse');
    const polygon = createTestNode('polygon');
    const star = createTestNode('star');
    const graph = makeGraph({
      [ellipse.id]: ellipse,
      [polygon.id]: polygon,
      [star.id]: star,
    });
    const input = {
      dropTargetFrameId: null,
      graph,
      presence: noPresence,
      worldTransformCache: new WorldTransformCache(),
    };

    for (const node of [ellipse, polygon, star]) {
      const result = collectSelectionChrome({
        ...input,
        selectedIds: new Set([node.id]),
      });
      expect(result.selection, node.type).toHaveLength(2);
      expect(
        result.selection.filter((record) => record.isPrimary),
      ).toHaveLength(1);
      expect(
        result.selection.filter((record) => record.showHandles),
      ).toHaveLength(1);
      const shape = result.selection.find((record) => record.contour);
      expect(shape).toMatchObject({ isPrimary: false, showHandles: false });
      expect(shape?.contour?.length).toBeGreaterThanOrEqual(3);
    }

    expect(
      collectSelectionChrome({
        ...input,
        selectedIds: new Set([star.id]),
        visibility: { outline: false, sizeBadge: false },
      }),
    ).toEqual({ selection: [], sizeBadges: [] });
  });

  it('outlines rounded rectangles while avoiding a duplicate stroke on plain boxes', () => {
    const plain = createTestNode('rect');
    const rounded = createTestNode('rect', {
      cornerRadius: { cornerRadius: uniformValue(12) },
    });
    for (const [node, count] of [
      [plain, 1],
      [rounded, 2],
    ] as const) {
      const result = collectSelectionChrome({
        selectedIds: new Set([node.id]),
        dropTargetFrameId: null,
        graph: makeGraph({ [node.id]: node }),
        presence: noPresence,
        worldTransformCache: new WorldTransformCache(),
      });
      expect(result.selection).toHaveLength(count);
    }
  });

  it('avoids duplicate box outlines under nested rotation, shear and mirroring', () => {
    const parent = makeNode(
      'parent',
      { x: 100, y: 60, rotation: 20, skew: 35 },
      'frame',
    );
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
    const result = collectSelectionChrome({
      selectedIds: new Set([child.id]),
      dropTargetFrameId: null,
      graph: makeGraph({ parent, child }),
      presence: noPresence,
      worldTransformCache: new WorldTransformCache(),
    });
    expect(result.selection).toHaveLength(1);
    expect(result.selection[0]?.showHandles).toBe(true);
  });

  it('keeps a crossing four-corner path outlined even though its bounds match the box', () => {
    const node = createTestNode('path', {
      transform: { x: 0, y: 0, width: 100, height: 50 },
      path: {
        fillRule: 'nonzero',
        subPaths: [
          {
            closed: true,
            vertices: [
              [0, 0],
              [100, 50],
              [100, 0],
              [0, 50],
            ].map(([x, y]) => ({
              x: x!,
              y: y!,
              handleIn: null,
              handleOut: null,
              vertexType: 'straight' as const,
            })),
          },
        ],
      },
    });
    const result = collectSelectionChrome({
      selectedIds: new Set([node.id]),
      dropTargetFrameId: null,
      graph: makeGraph({ [node.id]: node }),
      presence: noPresence,
      worldTransformCache: new WorldTransformCache(),
    });
    expect(result.selection).toHaveLength(2);
    expect(result.selection[1]?.contour).toHaveLength(4);
  });

  it('checks the whole selection capability once regardless of its parent scope count', () => {
    function reads(split: boolean): number {
      const parent = makeNode('parent', {}, 'frame');
      const a = makeNode('a');
      const b = { ...makeNode('b'), parentId: split ? parent.id : null };
      const graph = makeGraph({ parent, a, b });
      let count = 0;
      const targetContexts = [a, b].map((node) => ({
        target: nodeSceneTarget(node.id),
        get node() {
          count++;
          return node;
        },
      }));
      collectSelectionChrome({
        selectedIds: new Set(['a', 'b']),
        graph,
        presence: noPresence,
        worldTransformCache: new WorldTransformCache(),
        dropTargetFrameId: null,
        targetContexts,
      });
      return count;
    }
    const together = reads(false);
    expect(together).toBeGreaterThan(0);
    expect(reads(true)).toBe(together);
  });

  it('publishes one shared transform box across parents and hover contours on members', () => {
    const left = makeNode(
      'left',
      { x: 500, y: 300, width: 2000, height: 2000 },
      'frame',
    );
    const right = makeNode(
      'right',
      { x: 1000, y: 700, width: 2000, height: 2000 },
      'frame',
    );
    const a = {
      ...makeNode('a', { x: 100, y: 100, width: 100, height: 100 }, 'ellipse'),
      parentId: left.id,
    };
    const b = {
      ...makeNode('b', { x: 150, y: 150, width: 200, height: 100 }),
      parentId: right.id,
    };
    const graph = makeGraph({ left, right, a, b });
    const input = {
      selectedIds: new Set(['a', 'b']),
      dropTargetFrameId: null,
      graph,
      presence: noPresence,
      worldTransformCache: new WorldTransformCache(),
    };
    const result = collectSelectionChrome(input);
    const primary = result.selection.filter((record) => record.isPrimary);
    expect(primary).toHaveLength(1);
    expect(primary[0]).toMatchObject({
      bbox: { x: 600, y: 400, w: 750, h: 550, rotation: 0, skew: 0 },
      showHandles: true,
      handleMask: ALL_HANDLES_MASK,
    });
    expect(result.sizeBadges.map(({ text }) => text)).toEqual(['750 × 550']);
    expect(result.selection.filter((record) => record.showHandles)).toEqual(
      primary,
    );
    const outlines = result.selection.filter((s) => !s.isPrimary);
    for (const [index, id] of ['a', 'b'].entries()) {
      const hover = collectHoverChrome({
        ...input,
        hoveredId: id,
        tool: 'move',
      });
      expect(outlines[index]).toMatchObject({
        showHandles: false,
        handleMask: 0,
        contour: hover?.contour,
      });
    }
    const geometry = buildSelectionHitGeometry({
      ...input,
      editingNodeId: null,
      hoveredId: null,
      viewport: { x: 0, y: 0, scale: 1 },
    });
    expect(geometry.handles).toHaveLength(8);
    expect(geometry.corners).toHaveLength(4);
    expect(geometry.scopes).toHaveLength(2);
    expect(geometry.scopes[0]?.box).toEqual(geometry.scopes[1]?.box);
  });

  it('emits one selection record with handles + a size badge for a single node', () => {
    const graph = makeGraph({
      a: makeNode('a', { x: 10, y: 20, width: 100, height: 50 }),
    });
    const result = collectSelectionChrome({
      selectedIds: new Set(['a']),
      dropTargetFrameId: null,
      graph,
      presence: noPresence,
      worldTransformCache: new WorldTransformCache(),
    });
    expect(result.selection).toHaveLength(1);
    const sel = result.selection[0]!;
    expect(sel.bbox).toEqual({
      x: 10,
      y: 20,
      w: 100,
      h: 50,
      rotation: 0,
      skew: 0,
    });
    expect(sel.showHandles).toBe(true);
    expect(sel.isPrimary).toBe(true);
    expect(sel.handleMask).toBe(ALL_HANDLES_MASK);
    // One box, one size badge, text "100 × 50" — centred under the box.
    expect(result.sizeBadges).toHaveLength(1);
    const badge = result.sizeBadges[0]!;
    expect(badge.text).toBe('100 × 50');
    // Coloured as the selected container name, not the outline accent.
    expect(badge.color).toBe(ACTIVE_LABEL_COLOR);
    expect(badge.align).toBe('center');
    // The two metrics the spec FIXES, written as the numbers it fixes them to.
    // Reading them back off `SIZE_BADGE_GAP_PX` / `SIZE_BADGE_FONT_PX` would
    // assert a constant against itself and follow any future edit to it; these
    // are 8 CSS px of clearance and a 10 CSS px badge, and a change to either
    // should have to come here.
    expect(badge.gapPx).toBe(8);
    expect(badge.fontSize).toBe(10);
    expect(badge.anchorX).toBeCloseTo(60, 9); // bottom-edge midpoint
    expect(badge.anchorY).toBeCloseTo(70, 9);
    expect(badge.normalX).toBeCloseTo(0, 9);
    expect(badge.normalY).toBeCloseTo(1, 9); // pointing down, away from the box
    expect(badge.tangentX).toBeCloseTo(1, 9); // reading left to right
    expect(badge.tangentY).toBeCloseTo(0, 9);
  });

  it('puts a named container’s badge on the edge opposite its name, at every rotation', () => {
    for (const rotation of [0, 45, -45, 90, -90, 135, -135, 180]) {
      const graph = makeGraph({
        a: makeNode(
          'a',
          { x: 0, y: 0, width: 200, height: 80, rotation },
          'frame',
        ),
      });
      const box = {
        x: 0,
        y: 0,
        width: 200,
        height: 80,
        rotation,
        skew: 0,
      };
      const name = resolveBoxLabelPlacement(box, CONTAINER_NAME_PLACEMENT)!;
      const result = collectSelectionChrome({
        selectedIds: new Set(['a']),
        dropTargetFrameId: null,
        graph,
        presence: noPresence,
        worldTransformCache: new WorldTransformCache(),
      });

      const badge = result.sizeBadges[0]!;
      // The badge faces the opposite way from the name and reads the same way up.
      expect(
        badge.normalX * name.normal.x + badge.normalY * name.normal.y,
      ).toBeCloseTo(-1, 6);
      expect(
        badge.tangentX * name.tangent.x + badge.tangentY * name.tangent.y,
      ).toBeCloseTo(1, 6);
      // Pure rotation never changes the reported size.
      expect(badge.text).toBe('200 × 80');
    }
  });

  it('puts an unnamed box’s badge on its visual bottom', () => {
    // A rect gets no persistent name, so its badge resolves visual bottom on its
    // own rather than pairing with an edge nothing is drawn on.
    const BOX = { x: 0, y: 0, width: 200, height: 80, rotation: 90, skew: 0 };
    const graph = makeGraph({
      a: makeNode('a', {
        x: BOX.x,
        y: BOX.y,
        width: BOX.width,
        height: BOX.height,
        rotation: BOX.rotation,
      }),
    });
    const result = collectSelectionChrome({
      selectedIds: new Set(['a']),
      dropTargetFrameId: null,
      graph,
      presence: noPresence,
      worldTransformCache: new WorldTransformCache(),
    });

    // Derived WITHOUT the placement model: the visual bottom is the edge whose
    // two corners `getRotatedCornersWorld` puts lowest on screen, and a centred
    // badge anchors on that edge's midpoint. Asking `resolveBoxLabelPlacement`
    // where the bottom is would be using the thing under test as its own
    // oracle — it would agree with itself however wrong it became.
    const corners = getRotatedCornersWorld(
      BOX.x,
      BOX.y,
      BOX.width,
      BOX.height,
      BOX.rotation,
      BOX.skew,
    );
    const [low, nextLow] = corners
      .map((point, index) => ({ point, index }))
      .sort((a, b) => b.point.y - a.point.y);
    // The two lowest corners have to be the two ends of ONE edge for their
    // midpoint to be that edge's midpoint — adjacent in the corner ring, i.e.
    // an odd index apart. A quarter-turned box has no tie here.
    expect(Math.abs(low!.index - nextLow!.index) % 2).toBe(1);
    const midpoint = {
      x: (low!.point.x + nextLow!.point.x) / 2,
      y: (low!.point.y + nextLow!.point.y) / 2,
    };

    // The engine speaks degrees; the chrome wire consumes radians.
    expect(result.selection[0]!.bbox.rotation).toBeCloseTo(Math.PI / 2, 6);
    const badge = result.sizeBadges[0]!;
    expect(badge.normalY).toBeGreaterThan(0);
    expect(badge.anchorX).toBeCloseTo(midpoint.x, 6);
    expect(badge.anchorY).toBeCloseTo(midpoint.y, 6);
  });

  it('emits neither a box nor a badge without a usable selection', () => {
    const graph = makeGraph({
      zero: makeNode('zero', { width: 0, height: 50 }),
      ordinary: makeNode('ordinary'),
    });
    const input = {
      dropTargetFrameId: null,
      graph,
      presence: noPresence,
      worldTransformCache: new WorldTransformCache(),
    };
    expect(
      collectSelectionChrome({ ...input, selectedIds: new Set() }),
    ).toEqual({ selection: [], sizeBadges: [] });
    expect(
      collectSelectionChrome({ ...input, selectedIds: new Set(['zero']) }),
    ).toEqual({ selection: [], sizeBadges: [] });
  });

  it('shows per-node records and a shared single-parent box until the move profile hides them', () => {
    const graph = makeGraph({
      a: makeNode('a', { x: 0, y: 0, width: 100, height: 50 }),
      b: makeNode('b', { x: 200, y: 100, width: 100, height: 50 }),
    });
    const input = {
      selectedIds: new Set(['a', 'b']),
      dropTargetFrameId: null,
      graph,
      presence: noPresence,
      worldTransformCache: new WorldTransformCache(),
    };
    const result = collectSelectionChrome(input);
    // Two per-node records (no handles) + ONE scope box (with handles): both
    // nodes share a parent, so they are one scope.
    expect(result.selection).toHaveLength(3);
    const perNode = result.selection.filter((s) => !s.showHandles);
    const scopeBoxes = result.selection.filter((s) => s.showHandles);
    expect(perNode).toHaveLength(2);
    expect(scopeBoxes).toHaveLength(1);
    // The scope's box spans both nodes: x 0..300, y 0..150.
    expect(scopeBoxes[0]!.bbox).toEqual({
      x: 0,
      y: 0,
      w: 300,
      h: 150,
      rotation: 0,
      skew: 0,
    });
    expect(scopeBoxes[0]!.handleMask).toBe(ALL_HANDLES_MASK);
    expect(result.sizeBadges.map((b) => b.text)).toEqual(['300 × 150']);

    expect(
      collectSelectionChrome({
        ...input,
        visibility: { outline: false, sizeBadge: false },
      }),
    ).toEqual({ selection: [], sizeBadges: [] });
  });

  it('keeps component accents on instances, descendants and component-family selections', () => {
    const component = makeNode('component', {}, 'frame');
    component.components.componentVariant = { coordinates: {} };
    const middle = { ...makeNode('middle'), parentId: component.id };
    const leaf = { ...makeNode('leaf'), parentId: middle.id };
    const standalone = makeNode('standalone');
    (standalone.components as unknown as Record<string, unknown>).instance = {
      componentSetId: 'external-component-set',
    };
    const instance = makeNode('instance', { x: 200 });
    (instance.components as unknown as Record<string, unknown>).instance = {
      componentSetId: 'component-set',
      variantId: component.id,
    };
    const ordinary = makeNode('ordinary', { x: 400 });
    const graph = makeGraph({
      component,
      middle,
      leaf,
      standalone,
      instance,
      ordinary,
    });
    const input = {
      dropTargetFrameId: null,
      graph,
      presence: noPresence,
      worldTransformCache: new WorldTransformCache(),
    };

    const single = collectSelectionChrome({
      ...input,
      selectedIds: new Set([standalone.id]),
    });
    expect(single.selection[0]?.usesComponentAccent).toBe(true);
    // The badge color is resolved separately from the outline flag on the wire.
    expect(single.sizeBadges[0]?.color).toBe(COMPONENT_SELECTION_COLOR);
    expect(single.sizeBadges[0]?.color).not.toBe(ACTIVE_LABEL_COLOR);

    const nested = collectSelectionChrome({
      ...input,
      selectedIds: new Set([leaf.id]),
    });
    expect(nested.selection[0]?.usesComponentAccent).toBe(true);

    const family = collectSelectionChrome({
      ...input,
      selectedIds: new Set([component.id, instance.id]),
    });
    expect(family.selection).toHaveLength(3);
    expect(
      family.selection.map(({ usesComponentAccent }) => usesComponentAccent),
    ).toEqual([true, true, true]);

    const mixed = collectSelectionChrome({
      ...input,
      selectedIds: new Set([component.id, ordinary.id]),
    });
    expect(mixed.selection).toHaveLength(3);
    expect(
      mixed.selection
        .filter(({ isPrimary }) => isPrimary)
        .map(({ usesComponentAccent }) => usesComponentAccent),
    ).toEqual([false]);
    expect(
      mixed.selection
        .filter(({ isPrimary }) => !isPrimary)
        .map(({ usesComponentAccent }) => usesComponentAccent),
    ).toEqual([true, false]);
    expect(mixed.sizeBadges[0]?.color).toBe(ACTIVE_LABEL_COLOR);
  });

  it('preserves each member hover accent in both scope orders', () => {
    const componentParent = makeNode(
      'component-parent',
      { x: 100, y: 100, width: 300, height: 300 },
      'frame',
    );
    componentParent.components.componentVariant = { coordinates: {} };
    const ordinaryParent = makeNode(
      'ordinary-parent',
      { x: 1000, y: 100, width: 300, height: 300 },
      'frame',
    );
    const componentChild = {
      ...makeNode('component-child', { x: 10, y: 20 }),
      parentId: componentParent.id,
    };
    const ordinaryChild = {
      ...makeNode('ordinary-child', { x: 20, y: 30 }),
      parentId: ordinaryParent.id,
    };
    const graph = makeGraph({
      [componentParent.id]: componentParent,
      [ordinaryParent.id]: ordinaryParent,
      [componentChild.id]: componentChild,
      [ordinaryChild.id]: ordinaryChild,
    });
    const worldTransformCache = new WorldTransformCache();

    for (const selectedOrder of [
      ['component-child', 'ordinary-child'],
      ['ordinary-child', 'component-child'],
    ]) {
      const result = collectSelectionChrome({
        selectedIds: new Set(selectedOrder),
        dropTargetFrameId: null,
        graph,
        presence: noPresence,
        worldTransformCache,
      });

      const componentScopeRecords = result.selection.filter(
        (record) =>
          !record.isPrimary && !record.isDropTarget && record.bbox.x < 500,
      );
      const ordinaryScopeRecords = result.selection.filter(
        (record) =>
          !record.isPrimary && !record.isDropTarget && record.bbox.x > 500,
      );
      expect(componentScopeRecords).toHaveLength(1);
      expect(ordinaryScopeRecords).toHaveLength(1);
      expect(
        componentScopeRecords.every((record) => record.usesComponentAccent),
      ).toBe(true);
      expect(
        ordinaryScopeRecords.every((record) => !record.usesComponentAccent),
      ).toBe(true);
    }
  });

  it('keeps the drop target handle-free even when Move hides the selection', () => {
    const graph = makeGraph({
      a: makeNode('a'),
      frame: makeNode('frame', { width: 400, height: 400 }, 'frame'),
    });
    const input = {
      selectedIds: new Set(['a']),
      dropTargetFrameId: 'frame',
      graph,
      presence: noPresence,
      worldTransformCache: new WorldTransformCache(),
    };
    const visible = collectSelectionChrome(input);
    expect(visible.selection).toHaveLength(2);
    expect(
      visible.selection.find((record) => record.isPrimary)?.showHandles,
    ).toBe(true);
    const dropTarget = visible.selection.find((record) => record.isDropTarget);
    expect(dropTarget).toMatchObject({
      bbox: { x: 0, y: 0, w: 400, h: 400 },
      showHandles: false,
      handleMask: 0,
    });
    expect(
      collectSelectionChrome({
        ...input,
        visibility: { outline: false, sizeBadge: false },
      }),
    ).toEqual({ selection: [dropTarget], sizeBadges: [] });
  });

  /**
   * A multi-selection resize stretches its members along the selection box's
   * axes, so a member sitting at an angle to that box becomes a PARALLELOGRAM.
   * The outline has to follow it: the record carries the node's shear as well
   * as its rotation, in radians like every other angle on this wire.
   *
   * The fixture shears AND rotates by different, non-multiple-of-45 angles, so
   * a producer that sent the rotation twice — or swapped the two — reads back
   * wrong.
   */
  it('sends the shear of a sheared node on its selection record', () => {
    const ROTATION = 30;
    const SKEW = -18;
    const graph = makeGraph({
      a: makeNode('a', {
        x: 10,
        y: 20,
        width: 100,
        height: 50,
        rotation: ROTATION,
        skew: SKEW,
      }),
    });
    const result = collectSelectionChrome({
      selectedIds: new Set(['a']),
      dropTargetFrameId: null,
      graph,
      presence: noPresence,
      worldTransformCache: new WorldTransformCache(),
    });
    const bbox = result.selection[0]!.bbox;
    expect(bbox.rotation).toBeCloseTo((ROTATION * Math.PI) / 180, 9);
    expect(bbox.skew).toBeCloseTo((SKEW * Math.PI) / 180, 9);
  });

  /**
   * The per-node outlines a MULTI-selection draws are each that node's own box,
   * so a sheared member's outline is sheared too — even though the box drawn
   * over the whole selection is not.
   */
  it('sends each members own shear on the per-node outlines', () => {
    const SKEW = -18;
    const graph = makeGraph({
      a: makeNode('a', {
        x: 0,
        y: 0,
        width: 100,
        height: 50,
        rotation: 30,
        skew: SKEW,
      }),
      b: makeNode('b', { x: 200, y: 100, width: 100, height: 50 }),
    });
    const result = collectSelectionChrome({
      selectedIds: new Set(['a', 'b']),
      dropTargetFrameId: null,
      graph,
      presence: noPresence,
      worldTransformCache: new WorldTransformCache(),
    });
    const outlines = result.selection.filter(
      (s) => !s.showHandles && !s.isDropTarget,
    );
    expect(outlines).toHaveLength(2);
    expect(outlines[0]!.bbox.skew).toBeCloseTo((SKEW * Math.PI) / 180, 9);
    expect(outlines[1]!.bbox.skew).toBe(0);
  });

  it('projects nested affine secondary outlines and drop targets onto their world corners', () => {
    const parent = makeNode(
      'parent',
      { x: 100, y: 60, width: 300, height: 200, rotation: 20, skew: 35 },
      'frame',
    );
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
    const sibling = {
      ...makeNode('sibling', { x: 220, y: 120, width: 60, height: 50 }),
      parentId: parent.id,
    };
    const graph = makeGraph({ parent, child, sibling });

    const result = collectSelectionChrome({
      selectedIds: new Set([child.id, sibling.id]),
      dropTargetFrameId: child.id,
      graph,
      presence: noPresence,
      worldTransformCache: new WorldTransformCache(),
    });
    const expected = getNodeWorldCorners(graph, child.id)!;
    const childOutline = result.selection.find(
      (record) => !record.isPrimary && !record.isDropTarget,
    );
    const dropTarget = result.selection.find((record) => record.isDropTarget);

    expect(childOutline).toBeDefined();
    expect(dropTarget).toBeDefined();
    expect(
      maxCornerDrift(flatBoxCorners(childOutline!.bbox), expected),
    ).toBeLessThan(1e-9);
    expect(
      maxCornerDrift(flatBoxCorners(dropTarget!.bbox), expected),
    ).toBeLessThan(1e-9);
  });

  it('restricts the handle mask for an auto-width text node', () => {
    const graph = makeGraph({
      t: {
        id: 't',
        type: 'text',
        name: 't',
        parentId: null,
        components: {
          transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
          appearance: {
            opacity: 1,
            visible: true,
            locked: false,
            blendMode: 'normal',
          },
          text: { autoResize: 'auto-width' },
        },
      } as unknown as BaseNode,
    });
    const result = collectSelectionChrome({
      selectedIds: new Set(['t']),
      dropTargetFrameId: null,
      graph,
      presence: noPresence,
      worldTransformCache: new WorldTransformCache(),
    });
    expect(result.selection[0]!.handleMask).toBe(HANDLE_BIT.e | HANDLE_BIT.w);
  });

  /**
   * SPEC INVARIANT 11 — selection chrome is the LOGICAL box, and legal ink
   * overhang stays visible outside it.
   *
   * A text node paints outside its own box: the measured Lobster reference at
   * 100 px has a logical box of 583 × 125 with ink running from x = -1 out to
   * x = 585.9 and down to y = 126. Render-core's tile index, tile cull and
   * export framing all cover that ink so it is never clipped — and the
   * selection frame must NOT follow it. A user dragging the handles is resizing
   * the node, not the swash.
   *
   * The guard is structural as much as numeric: `collectSelectionChrome` takes
   * no ink, extent or layout input of any kind, so there is nothing an ink
   * measurement could reach it through. Making the box "fit the ink" would have
   * to change this call site, which is why the exact logical numbers are pinned
   * here.
   */
  it('reports the LOGICAL box for a text node whose ink overhangs it', () => {
    const graph = makeGraph({
      t: makeNode('t', { x: 40, y: 60, width: 583, height: 125 }, 'text'),
    });
    const result = collectSelectionChrome({
      selectedIds: new Set(['t']),
      dropTargetFrameId: null,
      graph,
      presence: noPresence,
      worldTransformCache: new WorldTransformCache(),
    });

    expect(result.selection).toHaveLength(1);
    expect(result.selection[0]!.bbox).toEqual({
      x: 40,
      y: 60,
      w: 583,
      h: 125,
      rotation: 0,
      skew: 0,
    });
    // …and the badge reports the logical size, not the painted one.
    expect(result.sizeBadges[0]!.text).toBe('583 × 125');
  });

  it('keeps large multi-selections to their aggregate scope box', () => {
    const nodes: Record<string, BaseNode> = {};
    const selectedIds = new Set<string>();
    for (let i = 0; i < 2_001; i += 1) {
      const id = `node-${i}`;
      nodes[id] = makeNode(id, { x: i * 2 });
      selectedIds.add(id);
    }

    const result = collectSelectionChrome({
      selectedIds,
      dropTargetFrameId: null,
      graph: makeGraph(nodes),
      presence: noPresence,
      worldTransformCache: new WorldTransformCache(),
    });

    expect(result.selection).toHaveLength(1);
    expect(result.selection[0]).toMatchObject({
      isPrimary: true,
      showHandles: true,
    });
  });
});

describe('linear segment selection chrome', () => {
  it.each(['line', 'arrow'] as const)(
    'draws only one centerline and two endpoint squares for a thick %s',
    (type) => {
      const node = {
        ...createNode(type, {
          transform: { x: 10, y: 20, width: 100, height: 40, rotation: 0 },
        }),
        id: 'a',
      };
      const graph = makeGraph({ a: node });
      for (const weight of [1, 24, 80]) {
        node.components.strokes!.strokes[0]!.weight = uniformValue(weight);
        const result = collectSelectionChrome({
          selectedIds: new Set(['a']),
          graph,
          presence: noPresence,
          worldTransformCache: new WorldTransformCache(),
          dropTargetFrameId: null,
        });
        expect(result.selection).toHaveLength(1);
        expect(result.selection[0]).toMatchObject({
          bbox: { x: 10, y: 40, w: 100, h: 0, rotation: 0, skew: 0 },
          showHandles: true,
          handleMask: 3,
        });
        expect(result.selection[0]!.contour).toBeUndefined();
      }
    },
  );
});
