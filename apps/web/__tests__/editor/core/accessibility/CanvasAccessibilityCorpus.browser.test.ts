import { describeAccessibleNode } from '@repo/engine/accessibility';
import { mapAffinePoint, nodeWorldAffine } from '@repo/engine/geometry';
import type { Bounds, ViewportState } from '@repo/engine/geometry';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import type { SceneGraph } from '@repo/engine/scene';
import { page } from '@vitest/browser/context';
import { afterEach, describe, expect, it } from 'vitest';
import { SpatialMirrorDom } from '@/features/editor/core/accessibility/SpatialMirrorDom';
import { buildHiddenNodeFixture, SPATIAL_ACCESSIBILITY_CASES, type SpatialTarget } from './_accessibilityCorpus';

/**
 * Real-browser SPATIAL corpus — drives every {@link SPATIAL_ACCESSIBILITY_CASES}
 * row in real headless Chromium (the `accessibility-browser` Vitest project) and
 * asserts, against the trusted world-AABB oracle ({@link nodeWorldAabb}), that:
 *   (1) each target is reachable by its computed ARIA role + accessible name and
 *       the resolved element is the exact one the mirror owns for that id, and
 *   (2) its real `getBoundingClientRect()` equals the node's world AABB projected
 *       through the viewport (nested CSS transforms ≡ affine composition), within
 *       a ≤1 CSS-px tolerance.
 *
 * Clipping is asserted per Option A: a clipped child reports its FULL canonical
 * bounds (clip is paint-only) and stays reachable by name.
 */

/** Max allowed divergence between measured and projected bounds, in CSS pixels. */
const BOUNDS_TOLERANCE_PX = 1;

let host: HTMLElement | undefined;
let mirror: SpatialMirrorDom | undefined;

afterEach(() => {
  mirror?.destroy();
  host?.remove();
  mirror = undefined;
  host = undefined;
});

/** A positioned, fixed-size host so the mirror's `inset: 0` root+scene fill it exactly. */
function mountHost(): HTMLElement {
  const element = document.createElement('div');
  Object.assign(element.style, {
    position: 'relative',
    width: '800px',
    height: '600px',
  });
  document.body.append(element);
  return element;
}

/**
 * Project a world-space AABB through the viewport. The viewport is scale +
 * translate only (no rotation), so this is a pure per-axis affine — the same one
 * the scene's single CSS transform applies.
 */
function projectBounds(aabb: Bounds, viewport: ViewportState): Bounds {
  return {
    x: viewport.x + viewport.scale * aabb.x,
    y: viewport.y + viewport.scale * aabb.y,
    width: viewport.scale * aabb.width,
    height: viewport.scale * aabb.height,
  };
}

/**
 * Trusted world-AABB oracle: map the node's four local corners
 * `(0,0),(w,0),(w,h),(0,h)` through its composed `nodeWorldAffine` and take the
 * axis-aligned min/max. An independent re-derivation (folds nested parent
 * transforms via affine composition) to check the mirror's projected DOM layout
 * against — deliberately NOT reusing a product geometry helper.
 */
function nodeWorldAabb(graph: SceneGraph, id: string): Bounds {
  const node = graph.getNode(id)!;
  const { width, height } = node.components.transform;
  const matrix = nodeWorldAffine(graph, id);
  const corners = [
    mapAffinePoint(matrix, { x: 0, y: 0 }),
    mapAffinePoint(matrix, { x: width, y: 0 }),
    mapAffinePoint(matrix, { x: width, y: height }),
    mapAffinePoint(matrix, { x: 0, y: height }),
  ];
  const xs = corners.map((point) => point.x);
  const ys = corners.map((point) => point.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const maxX = Math.max(...xs);
  const maxY = Math.max(...ys);
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** Assert `actual` is within `BOUNDS_TOLERANCE_PX` of `expected` (and finite). */
function expectClose(actual: number, expected: number, label: string): void {
  expect(Number.isFinite(actual), `${label} is finite`).toBe(true);
  expect(Math.abs(actual - expected), `${label}: expected ~${expected}, got ${actual}`).toBeLessThanOrEqual(
    BOUNDS_TOLERANCE_PX,
  );
}

/** DFS pre-order (parent before children) upsert of every node's descriptor. */
function upsertSceneParentFirst(target: SpatialMirrorDom, graph: SceneGraph): void {
  const runtime = { selected: false, editing: false };
  const walk = (parentId: string | null): void => {
    for (const id of graph.getChildIds(parentId)) {
      const node = graph.getNode(id);
      if (node) target.upsert(describeAccessibleNode(node, runtime));
      walk(id);
    }
  };
  walk(null);
}

/**
 * Assert a target is reachable as a named treeitem with its original semantic
 * role description, is the mirror's own element, and is positioned where its
 * projected world AABB says it should be.
 */
function assertTarget(
  target: SpatialTarget,
  graph: SceneGraph,
  activeMirror: SpatialMirrorDom,
  activeHost: HTMLElement,
  viewport: ViewportState,
): void {
  // (1) Accessible-name reachability, resolved by the real browser. `.element()`
  // throws unless EXACTLY one element matches, so this also pins uniqueness.
  const resolved = page.getByRole('treeitem', { name: target.name }).element();
  const owned = activeMirror.getElement(target.id);
  expect(owned, `mirror owns an element for ${target.name}`).toBeDefined();
  expect(resolved).toBe(owned);
  expect(resolved.getAttribute('aria-roledescription')).toBe(target.role === 'img' ? 'image' : 'group');

  // (2) Real layout equals the world AABB projected through the viewport.
  const aabb = nodeWorldAabb(graph, target.id);
  const expected = projectBounds(aabb, viewport);
  const rect = owned!.getBoundingClientRect();
  const hostRect = activeHost.getBoundingClientRect();
  expectClose(rect.left - hostRect.left, expected.x, `${target.name} left`);
  expectClose(rect.top - hostRect.top, expected.y, `${target.name} top`);
  expectClose(rect.width, expected.width, `${target.name} width`);
  expectClose(rect.height, expected.height, `${target.name} height`);
}

describe('canvas accessibility spatial corpus', () => {
  it.each(SPATIAL_ACCESSIBILITY_CASES)('$name', (spatialCase) => {
    const graph = createStandaloneSceneGraph();
    const result = spatialCase.build(graph);

    host = mountHost();
    mirror = new SpatialMirrorDom(host);
    mirror.setViewport(result.viewport);
    upsertSceneParentFirst(mirror, graph);

    for (const target of result.targets) {
      assertTarget(target, graph, mirror, host, result.viewport);
    }

    // Overlapping siblings: upsert order defines document order.
    if (result.domOrder) {
      const [beforeId, afterId] = result.domOrder;
      const before = mirror.getElement(beforeId);
      const after = mirror.getElement(afterId);
      expect(before).toBeDefined();
      expect(after).toBeDefined();
      const position = before!.compareDocumentPosition(after!);
      expect(
        position & Node.DOCUMENT_POSITION_FOLLOWING,
        'second sibling follows the first in document order',
      ).toBeTruthy();
    }

    // Option A: a clip container is `overflow: hidden` (paint-only clip); the
    // clipped child's bounds were already asserted as FULL canonical bounds above.
    if (result.clipContainerId) {
      const container = mirror.getElement(result.clipContainerId);
      expect(container).toBeDefined();
      expect(getComputedStyle(container!).overflow).toBe('hidden');
    }

    // DPR2: the Vitest browser context launches a single Chromium with the host's
    // native device pixel ratio and exposes no per-test `deviceScaleFactor`
    // override. Rather than fake a 2× DPR, assert the DPR-INVARIANCE property: the
    // measured bounds AND the projection are both in CSS pixels, so the geometry
    // check above already holds identically at any DPR (it passed at the runner's
    // real `window.devicePixelRatio`). Reassert here to document the intent.
    // LIMITATION: the environment cannot force a true 2× device pixel ratio
    // per-test, so DPR2 is verified as an invariance property, not a live 2× run.
    if (result.dprInvariant) {
      expect(Number.isFinite(window.devicePixelRatio)).toBe(true);
      for (const target of result.targets) {
        assertTarget(target, graph, mirror, host, result.viewport);
      }
    }
  });

  it('omits hidden nodes from the accessibility tree', () => {
    const graph = createStandaloneSceneGraph();
    const fixture = buildHiddenNodeFixture(graph);

    host = mountHost();
    mirror = new SpatialMirrorDom(host);
    mirror.setViewport({ x: 0, y: 0, scale: 1 });
    upsertSceneParentFirst(mirror, graph);

    // The visible companion is present and reachable...
    assertTarget(fixture.visible, graph, mirror, host, {
      x: 0,
      y: 0,
      scale: 1,
    });

    // ...while the hidden node is genuinely ABSENT from the accessibility tree —
    // no element carries its name, not merely a styled-away one.
    expect(page.getByRole('treeitem', { name: fixture.hiddenName }).elements()).toHaveLength(0);
  });
});
