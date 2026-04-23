/**
 * Invariant-based test suite for `@repo/renderer`'s `NodeSyncRenderer`.
 *
 * Philosophy — canvas UX bugs almost always show up as a mismatch between
 * the SceneGraph ("the truth") and the PIXI shape tree ("what the user
 * sees"). Every rule in this file is a PROPERTY that must hold after the
 * renderer processes a dirty flush, regardless of the exact command sequence
 * that produced the graph state.
 *
 * Four real user-visible bugs motivate this file:
 *
 *   1. "New frame is empty / not colored" until page switch — new shape
 *      never created on the syncTargeted fast path.
 *   2. "Deleted node still visible on canvas" — shape not destroyed.
 *   3. "Dragged rect stuck outside frame" — PIXI container not reparented.
 *   4. "Layers menu loses hierarchy after drag-to-frame" — covered by the
 *      workspace I-H4 invariant; here we make sure the RENDERER's view of
 *      the parent/child container tree also mirrors the graph.
 *
 * We intentionally use vanilla `fc.assert(fc.property(...))` rather than
 * `@fast-check/vitest` because that package pins `vitest ^4` while this
 * workspace runs vitest 3.x (import-time TypeError: TestRunner not exported).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';

// Install the PIXI stub BEFORE any import that reaches `pixi.js`.
// `NodeSyncRenderer.ts` imports `Container` from 'pixi.js', so this
// replacement must happen at module-evaluation time — `vi.mock` is hoisted
// above regular imports by Vitest, which gives us the right ordering.
vi.mock('pixi.js', () => {
  // Keep this factory self-contained: at hoist time our local arbitraries
  // module hasn't been imported yet, so we re-declare the minimum surface
  // here and let _rendererArbitraries.ts use its own (matching) class for
  // assertions via duck typing.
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

// NOTE: the above mock replaces `pixi.js` for NodeSyncRenderer AND for our
// arbitraries' `FakeContainer` export path. Because the mock factory defines
// its own `Container`, any instance that the renderer creates internally
// (via `new Container()` in `getOrCreateGroup`) is a *different class* from
// the `FakeContainer` exported from `_rendererArbitraries.ts`. Both classes
// satisfy the same structural shape — tests dedup on `.parent`/.children
// and never rely on `instanceof`.

import { NodeSyncRenderer } from '../../src/rendering/NodeSyncRenderer';
import {
  AddFrameCommand,
  AddRectCommand,
  arbRendererCommand,
  createFakeShapeFactory,
  type FakeContainer,
  type FakeShape,
  freshRendererHarness,
  freshRendererModel,
  makeFrame,
  makeGesturePresence,
  makeRect,
  MoveCommand,
  RemoveCommand,
  type RendererModel,
} from './_rendererArbitraries';
import { assertShapeTreeInvariants, collectShapes } from './_rendererChecks';

// ---------------------------------------------------------------------------
// Helpers local to this suite
// ---------------------------------------------------------------------------

/**
 * Build a renderer + harness and run `syncAll` once by feeding the `__all__`
 * sentinel. This mirrors how `init(context)` primes the shape tree when the
 * engine first mounts.
 */
function mountRenderer() {
  const harness = freshRendererHarness();
  const factory = createFakeShapeFactory();
  // `ShapeFactory` is typed for real shape ctors; structurally our fake
  // factory matches `.has` and `.create` which is all NodeSyncRenderer uses.
  const renderer = new NodeSyncRenderer(factory as never);
  renderer.init(harness.context);
  return { ...harness, renderer };
}

/**
 * Root-level content layer for the active page. NodeSyncRenderer's page
 * groups live under `context.layers.content`, and every rooted shape is
 * attached to that group's first child container.
 */
function activePageGroup(contentLayer: FakeContainer): FakeContainer {
  // First child is the active page's group container. If the renderer
  // hasn't primed yet, this throws and the test author sees the mistake.
  expect(
    contentLayer.children.length,
    'page group not mounted on content layer',
  ).toBeGreaterThanOrEqual(1);
  return contentLayer.children[0] as FakeContainer;
}

/**
 * Flush a dirty set through the renderer as if the DirtyTracker had observed
 * these ids changing. Only the shape-sync-relevant fields matter — other
 * bits stay false so `shouldUpdate` only triggers when nodes or presence
 * actually changed.
 */
function flush(
  renderer: NodeSyncRenderer,
  nodes: Iterable<string>,
  presence = false,
): void {
  renderer.update({
    isEmpty: false,
    nodes: new Set(nodes),
    viewport: false,
    selection: false,
    background: false,
    cursor: false,
    editing: false,
    variables: false,
    presence,
  });
}

// ---------------------------------------------------------------------------
// Explicit invariants
// ---------------------------------------------------------------------------

describe('Shape-tree invariants (I-S*)', () => {
  it('I-S1: shape exists iff node exists — rooted rect', async () => {
    const h = mountRenderer();
    h.graph.addNode(makeRect('a'));
    flush(h.renderer, ['a']);
    const root = activePageGroup(h.layers.content as unknown as FakeContainer);
    assertShapeTreeInvariants(h.renderer, h.graph, root);
    expect(h.renderer.getShape('a')).toBeDefined();
  });

  it('I-S1: no orphan shapes after removeNode', async () => {
    const h = mountRenderer();
    h.graph.addNode(makeRect('a'));
    flush(h.renderer, ['a']);
    h.graph.removeNode('a');
    flush(h.renderer, ['a']);
    const root = activePageGroup(h.layers.content as unknown as FakeContainer);
    assertShapeTreeInvariants(h.renderer, h.graph, root);
    expect(h.renderer.getShape('a')).toBeUndefined();
  });

  it('I-S2: child shape parent === expected container under its graph parent', async () => {
    const h = mountRenderer();
    h.graph.addNode(makeFrame('f'));
    h.graph.addNode(makeRect('a'), 'f');
    flush(h.renderer, ['f', 'a']);

    const frameShape = h.renderer.getShape('f') as unknown as FakeShape;
    const rectShape = h.renderer.getShape('a') as unknown as FakeShape;

    // The frame's childContainer is where the renderer parents descendants.
    expect(frameShape.childContainer).toBeDefined();
    expect(rectShape.container.parent).toBe(frameShape.childContainer!);
  });

  it('I-S2: reparent via moveNode migrates the PIXI container — regression for "stuck outside frame"', async () => {
    const h = mountRenderer();
    h.graph.addNode(makeFrame('src'));
    h.graph.addNode(makeFrame('dst'));
    h.graph.addNode(makeRect('a'), 'src');
    flush(h.renderer, ['src', 'dst', 'a']);

    const srcShape = h.renderer.getShape('src') as unknown as FakeShape;
    const dstShape = h.renderer.getShape('dst') as unknown as FakeShape;
    const rectShape = h.renderer.getShape('a') as unknown as FakeShape;

    // Precondition — rect is under src's child container.
    expect(rectShape.container.parent).toBe(srcShape.childContainer!);

    // Move and flush ONLY the dirty id (hot-path reparent — exactly what the
    // drag gesture triggers when it ends and commits). `moveNode` triggers a
    // workspace-side `__all__` flag, which is handled by `syncAll` rather
    // than the fast path — and `syncAll` reconciles parents too.
    h.graph.moveNode('a', 'dst');
    // Drain the workspace's dirty ids. We simulate both paths: the fast
    // path receives only 'a' as dirty; `syncAll` gets '__all__'. Either way,
    // I-S2 must hold.
    const dirty = new Set<string>(h.graph.getRecentChangedNodeIds());
    if (dirty.size === 0) dirty.add('a');
    flush(h.renderer, dirty);

    expect(rectShape.container.parent).toBe(dstShape.childContainer!);
    expect(srcShape.childContainer!.children).not.toContain(rectShape.container);
    expect(dstShape.childContainer!.children).toContain(rectShape.container);
  });

  it('I-S3: addNode followed by targeted flush creates a shape — regression for "new frame is empty"', async () => {
    // Canonical repro of the "new frame empty until page switch" bug: a
    // `syncTargeted` call that received a dirty id WITHOUT a corresponding
    // shape previously no-op'd, so the new node was invisible until a full
    // sync ran.
    const h = mountRenderer();
    h.graph.addNode(makeRect('a'));
    // Simulate workspace reporting only 'a' as dirty (property change), NOT
    // '__all__'. If the renderer takes the fast path and fails to create
    // the shape, this assertion fails — which is the bug.
    flush(h.renderer, ['a']);
    expect(h.renderer.getShape('a')).toBeDefined();
  });

  it('I-S3: removeNode + targeted flush destroys the shape — regression for "deleted still visible"', async () => {
    const h = mountRenderer();
    h.graph.addNode(makeRect('a'));
    flush(h.renderer, ['a']);
    const shape = h.renderer.getShape('a') as unknown as FakeShape;
    expect(shape).toBeDefined();

    h.graph.removeNode('a');
    flush(h.renderer, ['a']);

    expect(h.renderer.getShape('a')).toBeUndefined();
    expect(shape.destroyCount).toBeGreaterThan(0);
  });

  it('I-S4: presence override does NOT mutate the graph', async () => {
    const h = mountRenderer();
    h.graph.addNode(makeRect('a'));
    flush(h.renderer, ['a']);

    const before = h.graph.getNode('a')!.components.transform.x;
    h.presence.setLocalPresence(
      makeGesturePresence(new Map([['a', { x: before + 250 }]])),
    );
    flush(h.renderer, [], true);

    // Graph is untouched.
    expect(h.graph.getNode('a')!.components.transform.x).toBe(before);

    // The shape saw the effective (overridden) transform — we expose that
    // by reading the last node it was updated with.
    const shape = h.renderer.getShape('a') as unknown as FakeShape;
    expect(shape.lastNode.components.transform.x).toBe(before + 250);
  });

  it('I-S4: clearing presence reverts the rendered shape to the real transform', async () => {
    const h = mountRenderer();
    h.graph.addNode(makeRect('a'));
    flush(h.renderer, ['a']);

    // 1. Presence overrides the transform.
    h.presence.setLocalPresence(
      makeGesturePresence(new Map([['a', { x: 999 }]])),
    );
    flush(h.renderer, [], true);
    const shape = h.renderer.getShape('a') as unknown as FakeShape;
    expect(shape.lastNode.components.transform.x).toBe(999);

    // 2. Presence cleared — renderer must re-sync to the real (0) value.
    h.presence.setLocalPresence(null);
    flush(h.renderer, [], true);
    expect(shape.lastNode.components.transform.x).toBe(0);
  });

  it('I-S5: addNode → graph signals change → next flush creates shape (pending-accumulator path)', async () => {
    // Companion to workspace's I-R3. Walks the end-to-end loop: graph
    // mutation → consumer reads `getRecentChangedNodeIds` → DirtyTracker
    // fills `dirty.nodes` → renderer creates the shape.
    //
    // NB: the engine's in-memory SceneGraph signals structural changes via
    // the `__all__` sentinel, while the Yjs-backed workspace SceneGraph
    // reports specific ids. Either signal MUST result in the shape being
    // created — so we assert "signal is non-empty" then "shape exists".
    const h = mountRenderer();
    h.graph.addNode(makeRect('a'));
    const dirty = h.graph.getRecentChangedNodeIds();
    expect(
      dirty.size,
      'I-S5: graph must report SOME change after addNode (either __all__ or the id)',
    ).toBeGreaterThan(0);
    flush(h.renderer, dirty);
    expect(h.renderer.getShape('a')).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// Property-based suites
// ---------------------------------------------------------------------------

describe('Property: shape-tree invariants hold after any add/remove/move sequence', () => {
  it('fc.commands: random sequence preserves I-S1 + I-S2 after every dirty flush', async () => {
    // Set up a single long-lived harness per property run to keep shrinking
    // fast. `numRuns` is deliberately modest — the invariant is O(N²) in the
    // graph size during assertion.
    await fc.assert(
      fc.asyncProperty(fc.commands([arbRendererCommand], { maxCommands: 20 }), async (cmds) => {
        const h = mountRenderer();

        // Take a snapshot of the root (page group) container BEFORE any
        // commands run — this is where rooted shapes must live.
        const root = activePageGroup(h.layers.content as unknown as FakeContainer);

        // fc.commands is normally synchronous. We don't use `fc.modelRun` —
        // the renderer flush has to run AFTER each graph mutation, so we
        // drive commands manually.
        const model: RendererModel = freshRendererModel();
        for (const cmd of cmds) {
          if (!cmd.check(model)) continue;
          cmd.run(model, h.graph);
          // Drain and feed to the renderer — this is what `DirtyTracker`
          // would do on the next rAF tick.
          const dirty = new Set(h.graph.getRecentChangedNodeIds());
          if (dirty.size > 0) flush(h.renderer, dirty);
          assertShapeTreeInvariants(h.renderer, h.graph, root);
        }
      }),
      { numRuns: 25 },
    );
  });
});

describe('Property: reparent under random frame keeps shape.container.parent consistent', () => {
  it('after moveNode(x, target), shape(x).container.parent is target\'s child container', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 2, max: 5 }),
        fc.integer({ min: 2, max: 5 }),
        fc.integer({ min: 0, max: 1000 }),
        async (frameCount, rectCount, seed) => {
          const h = mountRenderer();
          const root = activePageGroup(h.layers.content as unknown as FakeContainer);

          const frameIds: string[] = [];
          for (let i = 0; i < frameCount; i++) {
            const id = `f${i}`;
            h.graph.addNode(makeFrame(id));
            frameIds.push(id);
          }
          const rectIds: string[] = [];
          for (let i = 0; i < rectCount; i++) {
            const id = `r${i}`;
            h.graph.addNode(makeRect(id), frameIds[0]!);
            rectIds.push(id);
          }
          flush(h.renderer, h.graph.getRecentChangedNodeIds());
          assertShapeTreeInvariants(h.renderer, h.graph, root);

          // Deterministic "random" reparents driven by seed.
          let s = seed;
          for (const rid of rectIds) {
            s = (s * 1664525 + 1013904223) >>> 0;
            const target = frameIds[s % frameIds.length]!;
            h.graph.moveNode(rid, target);
            flush(h.renderer, h.graph.getRecentChangedNodeIds());
            assertShapeTreeInvariants(h.renderer, h.graph, root);
          }
        },
      ),
      { numRuns: 20 },
    );
  });
});

describe('Property: presence write → graph unchanged → clear → shape reverts', () => {
  it('for any (nodeId, x) override, presence leaves graph.transform.x untouched', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 8 }),
        fc.integer({ min: -1000, max: 1000 }),
        async (count, x) => {
          const h = mountRenderer();
          const ids: string[] = [];
          for (let i = 0; i < count; i++) {
            const id = `r${i}`;
            h.graph.addNode(makeRect(id));
            ids.push(id);
          }
          flush(h.renderer, h.graph.getRecentChangedNodeIds());

          // Record pre-presence transform state.
          const baselines = ids.map((id) => h.graph.getNode(id)!.components.transform.x);

          const overrides = new Map(ids.map((id) => [id, { x }]));
          h.presence.setLocalPresence(makeGesturePresence(overrides));
          flush(h.renderer, [], true);

          // I-S4: graph untouched under presence.
          for (let i = 0; i < ids.length; i++) {
            expect(h.graph.getNode(ids[i]!)!.components.transform.x).toBe(baselines[i]);
          }

          // Clearing presence reverts the shape's last-seen x to baseline.
          h.presence.setLocalPresence(null);
          flush(h.renderer, [], true);
          for (let i = 0; i < ids.length; i++) {
            const shape = h.renderer.getShape(ids[i]!) as unknown as FakeShape;
            expect(shape.lastNode.components.transform.x).toBe(baselines[i]);
          }
        },
      ),
      { numRuns: 20 },
    );
  });
});

// ---------------------------------------------------------------------------
// Regression-labeled tests
// ---------------------------------------------------------------------------

describe('Regression tests', () => {
  beforeEach(() => {
    // Prevent accidental leakage of fast-check random state into specific
    // regressions.
    fc.configureGlobal({ numRuns: 1 });
  });

  it('regression: addNode of a frame creates a shape with a childContainer (no-refresh bug)', async () => {
    const h = mountRenderer();
    h.graph.addNode(makeFrame('f'));
    flush(h.renderer, h.graph.getRecentChangedNodeIds());

    const shape = h.renderer.getShape('f') as unknown as FakeShape | undefined;
    expect(shape, 'I-S3: frame shape missing after syncTargeted').toBeDefined();
    expect(shape!.childContainer).toBeDefined();
  });

  it('regression: removeNode destroys the shape (deleted-still-visible bug)', async () => {
    const h = mountRenderer();
    h.graph.addNode(makeRect('a'));
    flush(h.renderer, h.graph.getRecentChangedNodeIds());
    const shape = h.renderer.getShape('a') as unknown as FakeShape;

    h.graph.removeNode('a');
    flush(h.renderer, h.graph.getRecentChangedNodeIds());

    expect(h.renderer.getShape('a')).toBeUndefined();
    expect(shape.destroyCount).toBeGreaterThan(0);
    expect(shape.container.destroyed).toBe(true);
  });

  it('regression: moveNode across frames reparents the PIXI container (stuck-outside bug)', async () => {
    const h = mountRenderer();
    h.graph.addNode(makeFrame('src'));
    h.graph.addNode(makeFrame('dst'));
    h.graph.addNode(makeRect('a'), 'src');
    flush(h.renderer, h.graph.getRecentChangedNodeIds());

    const srcShape = h.renderer.getShape('src') as unknown as FakeShape;
    const dstShape = h.renderer.getShape('dst') as unknown as FakeShape;
    const rectShape = h.renderer.getShape('a') as unknown as FakeShape;

    expect(rectShape.container.parent).toBe(srcShape.childContainer!);

    h.graph.moveNode('a', 'dst');
    flush(h.renderer, h.graph.getRecentChangedNodeIds());

    expect(rectShape.container.parent).toBe(dstShape.childContainer!);
  });

  it("regression: after drag-to-frame, frame.children.childrenIds includes the moved id (layers-hierarchy bug)", async () => {
    const h = mountRenderer();
    h.graph.addNode(makeFrame('f'));
    h.graph.addNode(makeRect('a'));
    flush(h.renderer, h.graph.getRecentChangedNodeIds());

    // "Drag into frame" via reparenting.
    h.graph.moveNode('a', 'f');

    const frame = h.graph.getNode('f')!;
    expect(frame.components.children?.childrenIds).toEqual(['a']);
    // Renderer view also reflects the move after the flush.
    flush(h.renderer, h.graph.getRecentChangedNodeIds());
    const frameShape = h.renderer.getShape('f') as unknown as FakeShape;
    const rectShape = h.renderer.getShape('a') as unknown as FakeShape;
    expect(rectShape.container.parent).toBe(frameShape.childContainer!);
  });
});

// ---------------------------------------------------------------------------
// Utility silence — importing these keeps tree-shaking from pruning the
// command classes; they're reachable via `arbRendererCommand` but TS wants an
// explicit link so `verbatimModuleSyntax`-style settings don't strip them.
// ---------------------------------------------------------------------------
void [AddFrameCommand, AddRectCommand, MoveCommand, RemoveCommand, collectShapes];
