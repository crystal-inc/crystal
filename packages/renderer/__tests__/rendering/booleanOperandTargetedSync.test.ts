/**
 * NodeSyncRenderer — TARGETED-sync handling of boolean_operation operands.
 *
 * The boolean facade reparents EXISTING on-canvas nodes (which already have
 * live shapes) into a NEW boolean_operation container within a single
 * `doc.atomic`. A reparent does NOT trigger `__all__`, so the renderer takes
 * the targeted fast path — `update()` with the operand + parent ids in
 * `DirtyFlags.nodes`. The operand shapes must be REMOVED (they're now painted
 * only as the parent's combined silhouette), and the boolean parent's shape
 * must be created/redrawn in the same pass.
 *
 * Reuses the same fake-PIXI / fake-shape harness as the invariants suite.
 */
import { describe, it, expect, vi } from 'vitest';

// Replace pixi.js with the full child-tracking Container shim BEFORE any
// module that imports it (NodeSyncRenderer reaches for `Container` at import
// time). The shim mirrors the FakeContainer in `_rendererArbitraries`.
vi.mock('pixi.js', () => {
  class Container {
    children: Container[] = [];
    parent: Container | null = null;
    destroyed = false;
    interactive = false;
    cursor = 'default';
    addChild(child: Container): void {
      if (child.parent === this) {
        const idx = this.children.indexOf(child);
        if (idx >= 0) this.children.splice(idx, 1);
        this.children.push(child);
        return;
      }
      if (child.parent) child.parent.removeChild(child);
      child.parent = this;
      this.children.push(child);
    }
    removeChild(child: Container): void {
      const idx = this.children.indexOf(child);
      if (idx >= 0) this.children.splice(idx, 1);
      if (child.parent === this) child.parent = null;
    }
    setChildIndex(child: Container, index: number): void {
      const current = this.children.indexOf(child);
      if (current < 0) return;
      this.children.splice(current, 1);
      this.children.splice(Math.max(0, Math.min(index, this.children.length)), 0, child);
    }
    destroy(_opts?: { children?: boolean }): void {
      if (this.destroyed) return;
      this.destroyed = true;
      const kids = [...this.children];
      for (const k of kids) k.destroy({ children: true });
      this.children.length = 0;
      if (this.parent) this.parent.removeChild(this);
    }
  }
  return { Container };
});

import { createNode } from '@repo/engine/nodes';
import { NodeSyncRenderer } from '../../src/rendering/NodeSyncRenderer';
import type { DirtyFlags } from '../../src/types';
import {
  createFakeShapeFactory,
  type FakeShape,
  freshRendererHarness,
} from './invariants/_rendererArbitraries';

function emptyDirty(): DirtyFlags {
  return {
    isEmpty: true,
    nodes: new Set<string>(),
    nodeTouches: new Map(),
    viewport: false,
    selection: false,
    background: false,
    cursor: false,
    editing: false,
    variables: false,
    presence: false,
  };
}

function mountRenderer() {
  const harness = freshRendererHarness();
  const factory = createFakeShapeFactory();
  const renderer = new NodeSyncRenderer(factory as never);
  renderer.init(harness.context);
  return { ...harness, renderer };
}

describe('NodeSyncRenderer — boolean operand handling on TARGETED sync', () => {
  it('removes operand shapes and creates the boolean parent shape after a reparent-only targeted poll', () => {
    const { renderer, graph } = mountRenderer();

    // Two rects live on the canvas as their own shapes.
    const r1 = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 } });
    const r2 = createNode('rect', { transform: { x: 60, y: 0, width: 50, height: 50, rotation: 0 } });
    graph.addNode(r1);
    graph.addNode(r2);
    renderer.update({ ...emptyDirty(), nodes: new Set(['__all__']) });

    const r1Shape = renderer.getShape(r1.id) as unknown as FakeShape;
    const r2Shape = renderer.getShape(r2.id) as unknown as FakeShape;
    expect(r1Shape).toBeDefined();
    expect(r2Shape).toBeDefined();

    // The facade creates a boolean_operation container and reparents BOTH
    // existing rects under it — all in one atomic, surfacing as a single
    // targeted poll (NOT __all__).
    const boolNode = createNode('boolean_operation', {
      transform: { x: 0, y: 0, width: 110, height: 50, rotation: 0 },
    });
    graph.addNode(boolNode);
    graph.moveNode(r1.id, boolNode.id);
    graph.moveNode(r2.id, boolNode.id);

    // Targeted poll: only the boolean node + the two reparented operands dirty.
    renderer.update({
      ...emptyDirty(),
      nodes: new Set([boolNode.id, r1.id, r2.id]),
    });

    // Operand shapes must be GONE — they no longer paint individually.
    expect(renderer.getShape(r1.id)).toBeUndefined();
    expect(renderer.getShape(r2.id)).toBeUndefined();
    expect(r1Shape.destroyCount).toBeGreaterThan(0);
    expect(r2Shape.destroyCount).toBeGreaterThan(0);

    // The boolean parent's shape exists (silhouette is painted here).
    expect(renderer.getShape(boolNode.id)).toBeDefined();
  });
});
