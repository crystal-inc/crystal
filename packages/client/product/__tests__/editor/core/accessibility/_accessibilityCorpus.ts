import type { AccessibleSceneRole } from '@repo/engine/nodes';
import { createNode } from '@repo/engine/nodes';
import type { TransformComponent } from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';
import type { ViewportState } from '@repo/engine/geometry';

/**
 * Real-browser SPATIAL corpus for the canvas accessibility mirror
 * (`SpatialMirrorDom`). One row per geometry / accessibility case; the
 * companion `CanvasAccessibilityCorpus.browser.test.ts` drives each row in real
 * headless Chromium and asserts, against its trusted world-AABB oracle, that the
 * mirrored DOM lands where the world AABB projected through the viewport says it
 * should.
 *
 * Shared support module (imported only by the `.browser.test.ts` spec). The `_`
 * prefix marks it a non-runnable support module per testing-conventions; it is
 * also excluded by every project glob (browser matches `*.browser.test.ts`,
 * unit/dom exclude it). Mirrors the engine's `_nodeTypeCorpus.ts`.
 *
 * Every accessible NAME within a case is unique, so the browser's treeitem
 * role+name query resolves to exactly one element without a `within()` scope.
 */

/** A node the browser spec queries by role + accessible name and geometry-checks. */
export interface SpatialTarget {
  /** The node id — used to look the element up in the mirror and to compute its world AABB. */
  id: string;
  /** Original scene semantic preserved through `aria-roledescription`. */
  role: AccessibleSceneRole;
  /** The unique accessible name the mirror exposes (from the node's `name`). */
  name: string;
}

/** What a case's `build` hands back to the spec. */
export interface SpatialCaseResult {
  /** The viewport (pan + zoom, one scene transform) applied before assertions. */
  viewport: ViewportState;
  /** Nodes to assert are reachable-by-name and correctly positioned. */
  targets: readonly SpatialTarget[];
  /**
   * When present, asserts `elements[0]` precedes `elements[1]` in document order
   * (upsert order defines sibling order). Used by the overlapping-siblings case.
   */
  domOrder?: readonly [beforeId: string, afterId: string];
  /**
   * When present, asserts the container element has `overflow: hidden` — pins the
   * Option-A clip contract (clipping is paint-only; child bounds stay canonical).
   */
  clipContainerId?: string;
  /**
   * When true, the case documents the DPR-invariance property (CSS-px bounds are
   * unchanged by device pixel ratio) rather than forcing a real 2× DPR.
   */
  dprInvariant?: boolean;
}

/** One named spatial case. `build` populates the graph and returns the assertions' inputs. */
export interface SpatialAccessibilityCase {
  name: string;
  build: (graph: SceneGraph) => SpatialCaseResult;
}

/** Create + name + add a node, returning its generated id. Rotation is in DEGREES. */
function addNode(
  graph: SceneGraph,
  type: Parameters<typeof createNode>[0],
  name: string,
  transform: TransformComponent,
  parentId: string | null = null,
): string {
  const node = createNode(type, { transform });
  node.name = name;
  graph.addNode(node, parentId);
  return node.id;
}

/** Create a node with `appearance.visible: false` (projects `hidden: true`). */
function addHiddenNode(
  graph: SceneGraph,
  type: Parameters<typeof createNode>[0],
  name: string,
  transform: TransformComponent,
  parentId: string | null = null,
): string {
  const node = createNode(type, {
    transform,
    appearance: { visible: false },
  });
  node.name = name;
  graph.addNode(node, parentId);
  return node.id;
}

export const SPATIAL_ACCESSIBILITY_CASES = [
  {
    name: 'root rectangle',
    build: (graph) => {
      const id = addNode(graph, 'rect', 'Root rectangle', {
        x: 40,
        y: 60,
        width: 120,
        height: 80,
        rotation: 0,
      });
      return {
        viewport: { x: 0, y: 0, scale: 1 },
        targets: [{ id, role: 'img', name: 'Root rectangle' }],
      };
    },
  },
  {
    name: 'rotated rectangle',
    build: (graph) => {
      // A 45° rotation grows the axis-aligned bound well past the raw 100×100
      // box, so a mirror that ignored rotation would fail the projection check.
      const id = addNode(graph, 'rect', 'Rotated rectangle', {
        x: 150,
        y: 150,
        width: 100,
        height: 100,
        rotation: 45,
      });
      return {
        viewport: { x: 0, y: 0, scale: 1 },
        targets: [{ id, role: 'img', name: 'Rotated rectangle' }],
      };
    },
  },
  {
    name: 'child of rotated parent',
    build: (graph) => {
      const parent = addNode(graph, 'frame', 'Rotated parent frame', {
        x: 120,
        y: 120,
        width: 200,
        height: 200,
        rotation: 30,
      });
      // The child is upright in its OWN space; its world AABB only differs from
      // the raw box because the parent rotation composes in — the nested-CSS ≡
      // affine-composition contract.
      const child = addNode(
        graph,
        'rect',
        'Child under rotated parent',
        { x: 20, y: 20, width: 60, height: 40, rotation: 0 },
        parent,
      );
      return {
        viewport: { x: 0, y: 0, scale: 1 },
        targets: [
          { id: child, role: 'img', name: 'Child under rotated parent' },
        ],
      };
    },
  },
  {
    name: 'child of sheared parent',
    build: (graph) => {
      // A shear is the one transform an axis-aligned mirror cannot fake: it
      // widens the world AABB by `height · sin(skew)` and shortens it by
      // `height · (1 − cos(skew))`, so a mirror that dropped the skew — or that
      // sheared without cancelling the `sec(skew)` stretch CSS `skewX` adds to
      // the Y axis — lands outside the tolerance rather than merely looking odd.
      // Rotated as well, because a shear at `rotation: 0` alone cannot tell the
      // two apart.
      const parent = addNode(graph, 'frame', 'Sheared parent frame', {
        x: 120,
        y: 120,
        width: 200,
        height: 200,
        rotation: 20,
        skew: 35,
      });
      // Upright in its OWN space: everything about its world position comes from
      // composing the parent's sheared matrix, which is where a wrong CSS
      // function ORDER shows up and a single node would not.
      const child = addNode(
        graph,
        'rect',
        'Child under sheared parent',
        { x: 30, y: 40, width: 60, height: 50, rotation: 0 },
        parent,
      );
      return {
        viewport: { x: 0, y: 0, scale: 1 },
        targets: [
          { id: parent, role: 'group', name: 'Sheared parent frame' },
          { id: child, role: 'img', name: 'Child under sheared parent' },
        ],
      };
    },
  },
  {
    name: 'horizontal flip',
    build: (graph) => {
      // The parent is reflected across its own vertical centre. A child hugging
      // the parent's LEFT edge therefore ends up near the parent's RIGHT edge in
      // world space — the projection check (vs the world-AABB oracle, which folds
      // in the reflect) fails if the mirror drops the `scaleX(-1)`.
      const parent = addNode(graph, 'frame', 'Flipped parent frame', {
        x: 100,
        y: 100,
        width: 200,
        height: 200,
        rotation: 0,
        flipHorizontal: true,
      });
      const child = addNode(
        graph,
        'rect',
        'Child under flipped parent',
        { x: 10, y: 10, width: 40, height: 40, rotation: 0 },
        parent,
      );
      return {
        viewport: { x: 0, y: 0, scale: 1 },
        targets: [
          { id: child, role: 'img', name: 'Child under flipped parent' },
        ],
      };
    },
  },
  {
    name: 'clipped child',
    build: (graph) => {
      // Frame clips (frame default `children.clipContent: true`). Child sits
      // fully inside; Option A means its reported bounds are its full canonical
      // bounds regardless — and it stays reachable by name.
      const frame = addNode(graph, 'frame', 'Clipping frame', {
        x: 100,
        y: 100,
        width: 150,
        height: 150,
        rotation: 0,
      });
      const child = addNode(
        graph,
        'rect',
        'Fully clipped child',
        { x: 20, y: 20, width: 50, height: 50, rotation: 0 },
        frame,
      );
      return {
        viewport: { x: 0, y: 0, scale: 1 },
        targets: [{ id: child, role: 'img', name: 'Fully clipped child' }],
        clipContainerId: frame,
      };
    },
  },
  {
    name: 'partially clipped child',
    build: (graph) => {
      // Child straddles the frame edge (local 100,100 → 200,200, past the 150
      // box). Option A: clipping is paint-only, so the reported bounds are the
      // FULL, unclipped canonical bounds — never a clipped sliver.
      const frame = addNode(graph, 'frame', 'Straddle frame', {
        x: 100,
        y: 100,
        width: 150,
        height: 150,
        rotation: 0,
      });
      const child = addNode(
        graph,
        'rect',
        'Partially clipped child',
        { x: 100, y: 100, width: 100, height: 100, rotation: 0 },
        frame,
      );
      return {
        viewport: { x: 0, y: 0, scale: 1 },
        targets: [{ id: child, role: 'img', name: 'Partially clipped child' }],
        clipContainerId: frame,
      };
    },
  },
  {
    name: 'offscreen child',
    build: (graph) => {
      // Far outside the 800×600 host. Visible-but-offscreen nodes STAY in the
      // mirror and reachable by name; their bounds project to off-host coords.
      const id = addNode(graph, 'rect', 'Offscreen rectangle', {
        x: 2000,
        y: 2000,
        width: 50,
        height: 50,
        rotation: 0,
      });
      return {
        viewport: { x: 0, y: 0, scale: 1 },
        targets: [{ id, role: 'img', name: 'Offscreen rectangle' }],
      };
    },
  },
  {
    name: 'overlapping siblings',
    build: (graph) => {
      const back = addNode(graph, 'rect', 'Back overlapping rectangle', {
        x: 100,
        y: 100,
        width: 100,
        height: 100,
        rotation: 0,
      });
      const front = addNode(graph, 'rect', 'Front overlapping rectangle', {
        x: 150,
        y: 120,
        width: 100,
        height: 100,
        rotation: 0,
      });
      return {
        viewport: { x: 0, y: 0, scale: 1 },
        targets: [
          { id: back, role: 'img', name: 'Back overlapping rectangle' },
          { id: front, role: 'img', name: 'Front overlapping rectangle' },
        ],
        domOrder: [back, front],
      };
    },
  },
  {
    name: 'zero-width line',
    build: (graph) => {
      // Degenerate 0-extent bound — the projection must stay finite (no NaN).
      const id = addNode(graph, 'line', 'Zero width line', {
        x: 120,
        y: 100,
        width: 0,
        height: 120,
        rotation: 0,
      });
      return {
        viewport: { x: 0, y: 0, scale: 1 },
        targets: [{ id, role: 'img', name: 'Zero width line' }],
      };
    },
  },
  {
    name: 'zero-height line',
    build: (graph) => {
      const id = addNode(graph, 'line', 'Zero height line', {
        x: 100,
        y: 120,
        width: 120,
        height: 0,
        rotation: 0,
      });
      return {
        viewport: { x: 0, y: 0, scale: 1 },
        targets: [{ id, role: 'img', name: 'Zero height line' }],
      };
    },
  },
  {
    name: 'pan and zoom',
    build: (graph) => {
      // A non-trivial viewport is ONE scene transform: every node shifts by
      // (x, y) and scales by `scale` consistently. Two nodes prove the shared
      // transform, not per-node handling.
      const first = addNode(graph, 'rect', 'Panned rectangle', {
        x: 40,
        y: 60,
        width: 120,
        height: 80,
        rotation: 0,
      });
      const second = addNode(graph, 'rect', 'Zoomed rectangle', {
        x: 200,
        y: 40,
        width: 60,
        height: 100,
        rotation: 0,
      });
      return {
        viewport: { x: 75, y: -30, scale: 1.5 },
        targets: [
          { id: first, role: 'img', name: 'Panned rectangle' },
          { id: second, role: 'img', name: 'Zoomed rectangle' },
        ],
      };
    },
  },
  {
    name: 'device-pixel-ratio 2',
    build: (graph) => {
      const id = addNode(graph, 'rect', 'Device pixel ratio rectangle', {
        x: 40,
        y: 60,
        width: 120,
        height: 80,
        rotation: 0,
      });
      return {
        viewport: { x: 0, y: 0, scale: 1 },
        targets: [{ id, role: 'img', name: 'Device pixel ratio rectangle' }],
        dprInvariant: true,
      };
    },
  },
] as const satisfies readonly SpatialAccessibilityCase[];

/**
 * Fixture for the standalone hidden-node absence assertion (kept off the
 * `SPATIAL_ACCESSIBILITY_CASES` table, which holds only spatial cases).
 * Adds a visible companion plus a hidden node; the hidden node must be ABSENT
 * from the accessibility tree, not merely styled away.
 */
export function buildHiddenNodeFixture(graph: SceneGraph): {
  visible: SpatialTarget;
  hiddenName: string;
} {
  const visible = addNode(graph, 'rect', 'Visible companion rectangle', {
    x: 60,
    y: 60,
    width: 100,
    height: 80,
    rotation: 0,
  });
  addHiddenNode(graph, 'rect', 'Hidden phantom rectangle', {
    x: 200,
    y: 200,
    width: 100,
    height: 80,
    rotation: 0,
  });
  return {
    visible: { id: visible, role: 'img', name: 'Visible companion rectangle' },
    hiddenName: 'Hidden phantom rectangle',
  };
}
