/**
 * Reusable shape-tree invariant assertions for NodeSyncRenderer tests.
 *
 * Every assertion reads state directly from the FakeContainer hierarchy,
 * so a failure tells you exactly which invariant broke without leaning on
 * PIXI's real `Graphics`/rendering machinery.
 */
import { expect } from 'vitest';

import type { SceneGraph } from '@repo/engine/scene';

import type { NodeSyncRenderer } from '../../../src/rendering/NodeSyncRenderer';
import type { FakeContainer, FakeShape } from './_rendererArbitraries';

/**
 * Peek at the NodeSyncRenderer's internal page group by reading via
 * `getShape`. The renderer keeps the full map private, so we reconstruct
 * the expected shape set by asking for every node id in the graph.
 */
export function collectShapes(
  renderer: NodeSyncRenderer,
  graph: SceneGraph,
): Map<string, FakeShape> {
  const out = new Map<string, FakeShape>();
  for (const id of graph.getAllNodes().keys()) {
    const shape = renderer.getShape(id) as unknown as FakeShape | undefined;
    if (shape) out.set(id, shape);
  }
  return out;
}

/**
 * I-S1: for every shape registered in the active page group, the node still
 * exists in the graph. No orphan shapes lingering after a delete.
 *
 * I-S1.a: every non-subtree-hidden node in the graph has a shape. "Hidden"
 * only matters for instances (no children), which we don't exercise in the
 * renderer suite — all test nodes should end up with a shape after sync.
 */
export function assertShapeTreeInvariants(
  renderer: NodeSyncRenderer,
  graph: SceneGraph,
  rootContainer: FakeContainer,
): void {
  const shapes = collectShapes(renderer, graph);
  const allNodes = graph.getAllNodes();

  // I-S1: every shape's id is in the graph. (orphan check)
  for (const id of shapes.keys()) {
    expect(
      allNodes.has(id),
      `I-S1: renderer shape '${id}' has no matching node in the graph (orphan)`,
    ).toBe(true);
  }

  // I-S1.a: every graph node has a shape.
  for (const id of allNodes.keys()) {
    expect(
      shapes.has(id),
      `I-S1: graph node '${id}' has no matching shape (missed sync)`,
    ).toBe(true);
  }

  // I-S2: shape.container.parent matches the parent shape's expected container.
  // Rooted node → parent is the page group container (= rootContainer).
  // Framed node → parent is the FrameShape's childContainer (if it exposes one).
  for (const [id, shape] of shapes) {
    const node = allNodes.get(id)!;
    if (!node.parentId) {
      expect(
        shape.container.parent,
        `I-S2: rooted shape '${id}' is not attached to the page group container`,
      ).toBe(rootContainer);
      continue;
    }
    const parentShape = shapes.get(node.parentId);
    expect(
      parentShape,
      `I-S2: shape '${id}' points at parent '${node.parentId}' but that parent has no shape`,
    ).toBeDefined();
    // FrameShape stand-ins expose `childContainer`; we parent children under
    // that if present, else under the parent shape's top-level container.
    const expected = parentShape!.childContainer ?? parentShape!.container;
    expect(
      shape.container.parent,
      `I-S2: shape '${id}' parent !== expected container under '${node.parentId}' ` +
        `(parent.childContainer=${parentShape!.childContainer ? 'yes' : 'no'})`,
    ).toBe(expected);
  }
}

/** I-S3: a destroyed shape reports destroyCount >= 1 and its container is detached. */
export function assertShapeDestroyed(shape: FakeShape | undefined): void {
  expect(shape, 'I-S3: shape was already reaped before assertion').toBeDefined();
  expect(shape!.destroyCount, 'I-S3: shape.destroy() was not called').toBeGreaterThan(0);
  expect(
    shape!.container.destroyed,
    'I-S3: shape.container.destroyed should be true after destroy',
  ).toBe(true);
}
