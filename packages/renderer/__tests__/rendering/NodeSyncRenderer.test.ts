/**
 * NodeSyncRenderer — small unit checks for public accessors plus
 * integration tests that exercise the LocalScene resolver swap.
 *
 * The integration suite reuses the same fake-PIXI / fake-shape harness as
 * `invariants/node-sync.invariants.test.ts`: real `SceneGraph` from
 * `@repo/engine`, fake `Container` injected via `vi.mock('pixi.js')`,
 * fake `ShapeFactory` that returns a `FakeShape` for every node type.
 */
import { describe, it, expect, vi } from 'vitest';

// Replace pixi.js with a minimal Container shim BEFORE any module that
// imports it (NodeSyncRenderer reaches for `Container` at import time).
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

import { LocalScene } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { NodeSyncRenderer } from '../../src/rendering/NodeSyncRenderer';
import type { DirtyFlags } from '../../src/types';
import {
  createFakeShapeFactory,
  type FakeShape,
  freshRendererHarness,
  makeRect,
} from './invariants/_rendererArbitraries';

describe('NodeSyncRenderer accessors', () => {
  it('getPageContainer returns undefined for unknown page', () => {
    // Pass a minimal stub ShapeFactory if the constructor requires one.
    const r = new NodeSyncRenderer({ create: () => ({} as never) } as never);
    expect(r.getPageContainer('nope')).toBeUndefined();
  });

  it('getPixiApp returns null before init', () => {
    const r = new NodeSyncRenderer({ create: () => ({} as never) } as never);
    expect(r.getPixiApp()).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// LocalScene integration
// ---------------------------------------------------------------------------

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

function mountRendererWithLocalScene() {
  const harness = freshRendererHarness();
  const localScene = new LocalScene(harness.graph);
  // The harness builds `context` with a default LocalScene; swap it for one
  // the test owns so assertions can mutate / observe it directly.
  (harness.context as unknown as { localScene: LocalScene }).localScene = localScene;

  const factory = createFakeShapeFactory();
  // Structural-only `as never` — NodeSyncRenderer only calls `.has` and
  // `.create` on the factory, and the fake matches both.
  const renderer = new NodeSyncRenderer(factory as never);
  renderer.init(harness.context);

  return { ...harness, localScene, renderer };
}

function flushAll(renderer: NodeSyncRenderer): void {
  renderer.update({ ...emptyDirty(), nodes: new Set(['__all__']) });
}

describe('NodeSyncRenderer + LocalScene integration', () => {
  it('renders a ghost node added via localScene.addNode', () => {
    const { renderer, localScene } = mountRendererWithLocalScene();

    // Ghost lives only in LocalScene — the real SceneGraph never sees it.
    const ghost = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    localScene.addNode(ghost, null);

    flushAll(renderer);

    expect(renderer.getShape(ghost.id)).toBeDefined();
  });

  it('hides a real node via localScene.hide — shape is destroyed', () => {
    const { renderer, graph, localScene } = mountRendererWithLocalScene();

    const real = makeRect('real-1');
    graph.addNode(real);
    flushAll(renderer);
    const shape = renderer.getShape(real.id) as unknown as FakeShape;
    expect(shape).toBeDefined();

    localScene.hide(real.id);
    flushAll(renderer);

    // Hidden reals fall out of the merged child entries, so syncAll's
    // unvisited-sweep destroys their shape.
    expect(renderer.getShape(real.id)).toBeUndefined();
    expect(shape.destroyCount).toBeGreaterThan(0);
  });

  it('overrides a real node transform via localScene.override', () => {
    const { renderer, graph, localScene } = mountRendererWithLocalScene();

    const real = makeRect('real-2');
    graph.addNode(real);
    flushAll(renderer);

    const baselineShape = renderer.getShape(real.id) as unknown as FakeShape;
    expect(baselineShape.lastNode.components.transform.x).toBe(0);

    // Override the transform without touching the graph.
    localScene.override(real.id, {
      transform: { x: 100, y: 0, width: 100, height: 50, rotation: 0 },
    });
    flushAll(renderer);

    // Graph stays untouched — LocalScene is a read-side overlay.
    expect(graph.getNode(real.id)!.components.transform.x).toBe(0);
    // The render-time view sees the override.
    const shape = renderer.getShape(real.id) as unknown as FakeShape;
    expect(shape.lastNode.components.transform.x).toBe(100);
  });
});
