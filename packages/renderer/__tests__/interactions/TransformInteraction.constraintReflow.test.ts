/**
 * TransformInteraction: a FRAME's constrained children reflow LIVE (in presence)
 * during a resize drag.
 *
 * A frame is `constrainsChildren: true`, so a plain box-drag stays `mode = 'resize'`
 * (it does NOT scale its subtree like a group). Historically the resize wrote ONLY
 * the frame's own box to presence; the children snapped into place on drop, once
 * `SceneGeometrySystem` reflowed them post-commit.
 *
 * This gesture now previews that reflow every pointermove: it runs the SAME pure
 * `resolveConstraints(oldSize, liveSize, startChildren)` the commit-time system
 * uses, and writes each child's LOCAL patch into the presence `overrides` map
 * The same resolver feeds `SceneGeometryProjection`, so preview and commit
 * produce one identical write.
 *
 * The frame is seeded at world (0,0) and resized via the E handle (left edge
 * fixed), so the parent world offset stays {0,0} and each child's WORLD override
 * equals its LOCAL constraint patch: assertions read directly.
 *
 * Data-driven: eligibility reads `getParentingConfig(node).constrainsChildren`
 * + `hasAutoLayout(node)`, never `node.type ===`.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestSceneGraphsByPage,
} from '@repo/engine/testing';
import { LocalScene, SceneGraph } from '@repo/engine/scene';
import * as Y from 'yjs';
import { createNode } from '@repo/engine/nodes';
import { WorldTransformCache } from '@repo/engine/geometry';
import {
  DEFAULT_FLEX_LAYOUT,
  DEFAULT_FLEX_ITEM_LAYOUT,
  resolveConstraints,
} from '@repo/engine/layout';
import type { ConstraintsComponent } from '@repo/engine/nodes';
import type { DirtyFlags } from '../../src/types';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { TransformInteraction } from '../../src/interactions/gestures/TransformInteraction';
import { SceneGeometrySystem } from '../../src/systems/SceneGeometryProjection';
import { nodeSelection } from '../_sceneSelection';
import { testCanvasStateProvider } from './_testCanvasStateProvider';
import { drainNodeChanges } from '../_nodeChanges';

interface TransformOverride {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  flipHorizontal?: boolean;
}
interface PresenceOverride {
  transform?: TransformOverride;
}
interface Presence {
  kind: string;
  overrides: Map<string, PresenceOverride>;
}

function makeCtx(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  selectedIds: Set<string>,
) {
  let lastPresence: Presence | null = null;
  const commit = vi.fn(
    async (_label: string, fn: (scene: typeof graph) => void) => fn(graph),
  );
  const commitEphemeral = vi.fn((fn: () => void) => fn());
  const state = testCanvasStateProvider(graph, {
    getGraph: () => graph,
    getSelection: () => nodeSelection(selectedIds),
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
    getEditingState: () => ({ nodeId: null }),
    commit,
    commitEphemeral,
  });

  const ctx = {
    state,
    localScene: new LocalScene(graph),
    keyboard: {
      onKeydown: () => () => {},
      onKeyup: () => () => {},
    },
    worldTransformCache: new WorldTransformCache(),
    presence: {
      getLocalPresence: () => lastPresence,
      getRemotePresences: () => new Map(),
      setLocalPresence: (p: Presence | null) => {
        lastPresence = p;
      },
    },
    getPlugin: (name: string) =>
      name === 'snap'
        ? { setGuides: vi.fn(), clearGuides: vi.fn() }
        : undefined,
  } as unknown as SharedEngineContext;

  return { ctx, commit, commitEphemeral, getPresence: () => lastPresence };
}

const RECT = { left: 0, top: 0 } as DOMRect;

function ptr(type: string, screenX: number, screenY: number): PointerEvent {
  return {
    clientX: screenX,
    clientY: screenY,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    ctrlKey: false,
    type,
  } as unknown as PointerEvent;
}

/** A frame at world (0,0) sized 100×100 with an id of 'f'. */
function seedFrame(graph: ReturnType<typeof createStandaloneSceneGraph>) {
  const frame = {
    ...createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    }),
    id: 'f',
  };
  graph.addNode(frame);
  return frame;
}

function addChild(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  id: string,
  parentId: string,
  transform: { x: number; y: number; width: number; height: number },
  constraints?: ConstraintsComponent,
) {
  const node = {
    ...createNode('rect', {
      transform: { ...transform, rotation: 0 },
    }),
    id,
  };
  graph.addNode(node, parentId);
  if (constraints) graph.updateComponent(id, 'constraints', constraints);
  return node;
}

/** Grab the E handle at world (100,50) and widen the frame 100→200. */
function resizeFrameWide(t: TransformInteraction) {
  t.onPointerDown(ptr('pointerdown', 100, 50), { x: 100, y: 50 }, RECT);
  t.onPointerMove(ptr('pointermove', 200, 50), { x: 200, y: 50 }, RECT);
}

/** Grab the E handle at world (100,50) and widen the frame 100→`newWidth`. */
function resizeFrameTo(t: TransformInteraction, newWidth: number) {
  t.onPointerDown(ptr('pointerdown', 100, 50), { x: 100, y: 50 }, RECT);
  t.onPointerMove(
    ptr('pointermove', newWidth, 50),
    { x: newWidth, y: 50 },
    RECT,
  );
}

/** Minimal DirtyFlags for driving SceneGeometrySystem.update in a test. */
function emptyDirty(): DirtyFlags {
  return {
    isEmpty: true,
    nodes: new Set(),
    nodeTouches: new Map(),
    viewport: false,
    selection: false,
    background: false,
    cursor: false,
    editing: false,
    tokens: false,
    presence: false,
  };
}

describe('TransformInteraction: frame constraint children reflow LIVE during resize', () => {
  it('commits the frame and constrained children in the same atomic and the system does not reapply them', async () => {
    const graph = createStandaloneSceneGraph();
    seedFrame(graph);
    addChild(
      graph,
      'a',
      'f',
      { x: 60, y: 10, width: 20, height: 20 },
      { horizontal: 'max', vertical: 'min' },
    );
    const { ctx, commit } = makeCtx(graph, new Set(['f']));
    const constraints = new SceneGeometrySystem();
    constraints.init(ctx);
    constraints.update(emptyDirty()); // seed 100x100 baseline

    const t = new TransformInteraction(ctx);
    resizeFrameWide(t);
    const observed: number[][] = [];
    const unsubscribe = graph.subscribeNodes(['f', 'a'], () => {
      observed.push([
        graph.getNode('f')!.components.transform.width,
        graph.getNode('a')!.components.transform.x,
      ]);
    });
    try {
      await t.onPointerUp(ptr('pointerup', 200, 50));
    } finally {
      unsubscribe();
    }

    expect(observed).toEqual([[200, 160]]);
    expect(commit.mock.calls.map(([label]) => label)).toEqual(['Resize']);
    expect(graph.getNode('f')?.components.transform.width).toBe(200);
    expect(graph.getNode('a')?.components.transform.x).toBe(160);
    const versionAfterAtomic = graph.getVersion();
    constraints.update(emptyDirty());
    expect(graph.getNode('a')?.components.transform.x).toBe(160);
    expect(graph.getVersion()).toBe(versionAfterAtomic);
  });

  it('writes reflowed LOCAL child overrides matching resolveConstraints (max + stretch)', () => {
    const graph = createStandaloneSceneGraph();
    seedFrame(graph);
    addChild(
      graph,
      'a',
      'f',
      { x: 60, y: 10, width: 20, height: 20 },
      { horizontal: 'max', vertical: 'min' },
    );
    addChild(
      graph,
      'b',
      'f',
      { x: 10, y: 40, width: 30, height: 20 },
      { horizontal: 'stretch', vertical: 'min' },
    );

    const { ctx, getPresence } = makeCtx(graph, new Set(['f']));
    const t = new TransformInteraction(ctx);
    resizeFrameWide(t);

    const p = getPresence()!;
    // Frame stays a plain resize (NOT scale: it constrains its children).
    expect(p.kind).toBe('resize');
    // The frame's own box widened to 200.
    expect(p.overrides.get('f')!.transform!.width).toBe(200);

    // Expected child patches computed by the SAME pure resolver the commit uses.
    const expected = resolveConstraints(
      { width: 100, height: 100 },
      { width: 200, height: 100 },
      [
        {
          id: 'a',
          transform: { x: 60, y: 10, width: 20, height: 20 },
          constraints: { horizontal: 'max', vertical: 'min' },
        },
        {
          id: 'b',
          transform: { x: 10, y: 40, width: 30, height: 20 },
          constraints: { horizontal: 'stretch', vertical: 'min' },
        },
      ],
    );
    // max: x' = 200 - (100-80) - 20 = 160.  stretch: w' = 200 - 10 - (100-40) = 130.
    expect(expected.get('a')).toEqual({ x: 160 });
    expect(expected.get('b')).toEqual({ width: 130 });

    // Presence overrides carry the FULL transform: the resolver's changed field
    // over the committed base (frame origin 0 → world == local). 'a' (max) moves x
    // to 160, keeps its committed y/size; 'b' (stretch) grows width to 130, keeps
    // its committed LEFT edge x=10 (the world-anchored base makes the width-only
    // patch land correctly).
    expect(p.overrides.get('a')!.transform).toMatchObject({
      x: 160,
      y: 10,
      width: 20,
      height: 20,
      rotation: 0,
    });
    expect(p.overrides.get('b')!.transform).toMatchObject({
      x: 10,
      y: 40,
      width: 130,
      height: 20,
      rotation: 0,
    });
  });

  it('center-constrained child tracks the frame center', () => {
    const graph = createStandaloneSceneGraph();
    seedFrame(graph);
    // off = 30 + 10 - 50 = -10; x' = 100 + (-10) - 10 = 80.
    addChild(
      graph,
      'c',
      'f',
      { x: 30, y: 10, width: 20, height: 20 },
      { horizontal: 'center', vertical: 'min' },
    );

    const { ctx, getPresence } = makeCtx(graph, new Set(['f']));
    const t = new TransformInteraction(ctx);
    resizeFrameWide(t);

    expect(getPresence()!.overrides.get('c')!.transform).toMatchObject({
      x: 80,
      y: 10,
      width: 20,
      height: 20,
      rotation: 0,
    });
  });

  it('min-constrained child does NOT move (no override written)', () => {
    const graph = createStandaloneSceneGraph();
    seedFrame(graph);
    addChild(
      graph,
      'm',
      'f',
      { x: 10, y: 10, width: 20, height: 20 },
      { horizontal: 'min', vertical: 'min' },
    );

    const { ctx, getPresence } = makeCtx(graph, new Set(['f']));
    const t = new TransformInteraction(ctx);
    resizeFrameWide(t);

    // A top-left pin (min/min) yields no patch → no override; it tracks the
    // frame's top-left via the moving frame container instead.
    expect(getPresence()!.overrides.get('m')).toBeUndefined();
  });

  it('nested: cascades to a constrained grandchild when the child frame stretches', () => {
    const graph = createStandaloneSceneGraph();
    seedFrame(graph);
    // Child FRAME 'g' stretches with the outer frame (100→200 wide).
    const g = {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      }),
      id: 'g',
    };
    graph.addNode(g, 'f');
    graph.updateComponent('g', 'constraints', {
      horizontal: 'stretch',
      vertical: 'stretch',
    });
    // Grandchild 'h' pinned to g's right edge.
    addChild(
      graph,
      'h',
      'g',
      { x: 60, y: 10, width: 20, height: 20 },
      { horizontal: 'max', vertical: 'min' },
    );

    const { ctx, getPresence } = makeCtx(graph, new Set(['f']));
    const t = new TransformInteraction(ctx);
    resizeFrameWide(t);

    const p = getPresence()!;
    // g stretches 100→200 wide (left+right margins 0).
    expect(p.overrides.get('g')!.transform).toMatchObject({
      x: 0,
      y: 0,
      width: 200,
      height: 100,
      rotation: 0,
    });
    // h re-pins to g's new right edge: x' = 200 - (100-80) - 20 = 160.
    expect(p.overrides.get('h')!.transform).toMatchObject({
      x: 160,
      y: 10,
      width: 20,
      height: 20,
      rotation: 0,
    });
  });

  it('control: a group still SCALES its children (constraint path not taken)', () => {
    const graph = createStandaloneSceneGraph();
    const group = {
      ...createNode('group', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      }),
      id: 'gr',
    };
    graph.addNode(group);
    addChild(
      graph,
      'gc',
      'gr',
      { x: 0, y: 0, width: 50, height: 50 },
      { horizontal: 'max', vertical: 'max' },
    );

    const { ctx, getPresence } = makeCtx(graph, new Set(['gr']));
    const t = new TransformInteraction(ctx);
    // SE corner drag scales the whole subtree.
    t.onPointerDown(ptr('pointerdown', 100, 100), { x: 100, y: 100 }, RECT);
    t.onPointerMove(ptr('pointermove', 200, 200), { x: 200, y: 200 }, RECT);

    const p = getPresence()!;
    // A group is forced to SCALE: the constraint path must never run for it.
    expect(p.kind).toBe('scale');
    // Its child is scaled (a width override is written, not the committed 50).
    const gc = p.overrides.get('gc');
    expect(gc?.transform?.width).toBeDefined();
    expect(gc?.transform?.width).not.toBe(50);
  });

  it('a section resizes its own box and leaves every child where it is', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('section', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      }),
      id: 's',
    });
    // Constraints a frame would honour must not move anything in a section.
    addChild(
      graph,
      'sc',
      's',
      { x: 60, y: 10, width: 20, height: 20 },
      { horizontal: 'max', vertical: 'min' },
    );

    const { ctx, getPresence } = makeCtx(graph, new Set(['s']));
    const t = new TransformInteraction(ctx);
    resizeFrameWide(t);

    const p = getPresence()!;
    // A plain resize, not a scale: the axes stay free and nothing is carried.
    expect(p.kind).toBe('resize');
    expect(p.overrides.get('s')!.transform!.width).toBe(200);
    expect(p.overrides.has('sc')).toBe(false);
  });

  it('control: an auto-layout frame writes NO constraint child overrides', () => {
    const graph = createStandaloneSceneGraph();
    const frame = {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      }),
      id: 'af',
    };
    graph.addNode(frame);
    graph.updateComponent('af', 'children', {
      flexLayout: DEFAULT_FLEX_LAYOUT,
    });
    addChild(
      graph,
      'ac',
      'af',
      { x: 60, y: 10, width: 20, height: 20 },
      { horizontal: 'max', vertical: 'min' },
    );

    const { ctx, getPresence } = makeCtx(graph, new Set(['af']));
    const t = new TransformInteraction(ctx);
    resizeFrameWide(t);

    const p = getPresence()!;
    // The frame's own box still resizes…
    expect(p.overrides.get('af')!.transform!.width).toBe(200);
    // …but its child is placed by the auto-layout reflow, not its constraint
    // (a `max` constraint would have moved it to x = 160).
    expect(p.overrides.get('ac')!.transform).toMatchObject({ x: 10, y: 10 });
  });
});

/**
 * Preview MUST equal commit for constraint children, bit-for-bit, including
 * when `resolveConstraints` yields a FRACTIONAL size. Constraint children commit
 * through `SceneGeometrySystem` → `SceneGraph.updateComponent('transform', …)`,
 * which rounds x/y/width/height with the engine's `roundTransform` before
 * storing. The preview override must apply the SAME rounding to the raw resolver
 * patch, or a child whose resolved width/height is fractional (e.g. a `scale`
 * child) previews at the raw value and snaps ≤0.5px to the committed value on
 * release (preview ≠ commit).
 *
 * A `scale` child under a 100→150 (×1.5) width resize is the clean case:
 * width 15 → 22.5 (fractional), which the engine stores as `Math.round(22.5) = 23`.
 * The frame sits at world (0,0), so the parent offset is 0 and the WORLD override
 * equals the (rounded) LOCAL patch: compared directly to the commit.
 */
describe('TransformInteraction: constraint reflow preview matches commit exactly (no sub-px snap)', () => {
  it('a scale child with a fractional resolved size previews ROUNDED (matching the commit), not raw', () => {
    const graph = createStandaloneSceneGraph();
    seedFrame(graph);
    addChild(
      graph,
      'c',
      'f',
      { x: 10, y: 10, width: 15, height: 15 },
      { horizontal: 'scale', vertical: 'scale' },
    );

    const { ctx, getPresence } = makeCtx(graph, new Set(['f']));
    const t = new TransformInteraction(ctx);
    resizeFrameTo(t, 150); // ×1.5 on width only (height unchanged)

    const p = getPresence()!;
    // Frame's own box: 150, unchanged behavior.
    expect(p.overrides.get('f')!.transform!.width).toBe(150);

    // The raw resolver, the same pure function SceneGeometryProjection feeds the
    // engine, yields a half-pixel width here.
    const raw = resolveConstraints(
      { width: 100, height: 100 },
      { width: 150, height: 100 },
      [
        {
          id: 'c',
          transform: { x: 10, y: 10, width: 15, height: 15 },
          constraints: { horizontal: 'scale', vertical: 'scale' },
        },
      ],
    );
    expect(raw.get('c')).toEqual({ x: 15, width: 22.5 });

    const override = p.overrides.get('c')!.transform!;
    // x scaled to an integer already (10×1.5 = 15): unchanged.
    expect(override.x).toBe(15);
    // width is ROUNDED to what the engine will actually store: NOT the raw 22.5.
    expect(override.width).toBe(Math.round(22.5)); // 23
    expect(override.width).not.toBe(22.5);
  });

  it('preview override equals what SceneGeometrySystem commits, bit-for-bit', () => {
    const child = { x: 10, y: 10, width: 15, height: 15 };
    const scaleBoth: ConstraintsComponent = {
      horizontal: 'scale',
      vertical: 'scale',
    };

    // ---- Preview (gesture) side ----
    const previewGraph = createStandaloneSceneGraph();
    seedFrame(previewGraph);
    addChild(previewGraph, 'c', 'f', child, scaleBoth);
    const { ctx, getPresence } = makeCtx(previewGraph, new Set(['f']));
    const t = new TransformInteraction(ctx);
    resizeFrameTo(t, 150);
    const preview = getPresence()!.overrides.get('c')!.transform!;

    // ---- Commit side: drive SceneGeometrySystem exactly as it runs post-commit ----
    const commitGraph = createStandaloneSceneGraph();
    seedFrame(commitGraph);
    addChild(commitGraph, 'c', 'f', child, scaleBoth);
    const system = new SceneGeometrySystem();
    const localScene = new LocalScene(commitGraph);
    system.init({
      localScene,
      state: {
        getGraph: () => commitGraph,
        getEditingState: () => ({ nodeId: null }),
        commitEphemeral: (write: () => void) => write(),
      },
    } as never);
    system.update(emptyDirty()); // first sight → seed 100×100, no reflow
    // Frame box commits ROUNDED (150), exactly what the gesture's commit path writes.
    commitGraph.updateComponent('f', 'transform', { width: 150 });
    system.update(emptyDirty()); // reflow the child off the new box

    const committed = localScene.getEffectiveNode('c')!.components.transform;
    expect(commitGraph.getNode('c')!.components.transform.width).toBe(15);

    // The whole point: preview == commit, no ≤0.5px snap on release. Frame at
    // world (0,0) → the WORLD override equals the committed LOCAL transform.
    expect(committed.width).toBe(23);
    expect(preview.width).toBe(committed.width);
    expect(preview.x).toBe(committed.x);
  });
});

describe('TransformInteraction: constraints reach children inside groups', () => {
  /** frame f ⊃ group outer(10,20) ⊃ group inner(5,5) ⊃ leaves. */
  function seedGroups(graph: ReturnType<typeof createStandaloneSceneGraph>) {
    seedFrame(graph);
    for (const [id, parentId, transform] of [
      ['outer', 'f', { x: 10, y: 20, width: 80, height: 60 }],
      ['inner', 'outer', { x: 5, y: 5, width: 75, height: 55 }],
    ] as const) {
      graph.addNode(
        {
          ...createNode('group', { transform: { ...transform, rotation: 0 } }),
          id,
        },
        parentId,
      );
    }
    addChild(
      graph,
      'scaled',
      'inner',
      { x: 0, y: 0, width: 33, height: 20 },
      { horizontal: 'scale', vertical: 'scale' },
    );
    addChild(
      graph,
      'pinned',
      'inner',
      { x: 55, y: 35, width: 20, height: 20 },
      { horizontal: 'max', vertical: 'max' },
    );
  }

  /** Effective world box of a node, from its effective local chain. */
  function worldBox(scene: LocalScene, id: string) {
    let { x, y } = scene.getEffectiveNode(id)!.components.transform;
    const { width, height } = scene.getEffectiveNode(id)!.components.transform;
    let parentId = scene.getEffectiveNode(id)!.parentId;
    while (parentId) {
      const parent = scene.getEffectiveNode(parentId)!;
      x += parent.components.transform.x;
      y += parent.components.transform.y;
      parentId = parent.parentId;
    }
    return { x, y, width, height };
  }

  it('previews exactly the geometry the commit settles, groups refitting around it', async () => {
    const graph = createStandaloneSceneGraph();
    seedGroups(graph);
    const { ctx, getPresence } = makeCtx(graph, new Set(['f']));
    const system = new SceneGeometrySystem();
    system.init(ctx);
    system.update(emptyDirty());
    drainNodeChanges(graph);

    const t = new TransformInteraction(ctx);
    t.onPointerDown(ptr('pointerdown', 100, 100), { x: 100, y: 100 }, RECT);
    t.onPointerMove(ptr('pointermove', 151, 177), { x: 151, y: 177 }, RECT);

    // Preview: each override is local + the COMMITTED parent offset; decode it
    // against the previewed parent chain.
    const overrides = getPresence()!.overrides;
    const previewWorld = (id: string) => {
      const node = graph.getNode(id)!;
      const box = {
        ...node.components.transform,
        ...overrides.get(id)?.transform,
      };
      let committedOffset = { x: 0, y: 0 };
      let previewOffset = { x: 0, y: 0 };
      for (let p = node.parentId; p; p = graph.getNode(p)!.parentId) {
        const committed = graph.getNode(p)!.components.transform;
        committedOffset = {
          x: committedOffset.x + committed.x,
          y: committedOffset.y + committed.y,
        };
      }
      const parent = node.parentId && graph.getNode(node.parentId);
      if (parent) {
        const parentBox = previewWorld(parent.id);
        previewOffset = { x: parentBox.x, y: parentBox.y };
      }
      return {
        x: box.x - committedOffset.x + previewOffset.x,
        y: box.y - committedOffset.y + previewOffset.y,
        width: box.width,
        height: box.height,
      };
    };
    const preview = {
      scaled: previewWorld('scaled'),
      pinned: previewWorld('pinned'),
    };

    await t.onPointerUp(ptr('pointerup', 151, 177));
    // The frame the commit wrote, as the engine's dirty tracking hands it on.
    system.update({
      ...emptyDirty(),
      ...drainNodeChanges(graph),
      isEmpty: false,
    });
    const scene = ctx.localScene as LocalScene;
    const committed = {
      scaled: worldBox(scene, 'scaled'),
      pinned: worldBox(scene, 'pinned'),
    };

    // Frame 100×100 → 151×177. Scale: (15,25,33,20) × (1.51, 1.77), rounded on write.
    expect(committed.scaled).toEqual({ x: 23, y: 44, width: 50, height: 35 });
    // Max/max keeps its 10px right and bottom margins in the FRAME.
    expect(committed.pinned).toEqual({ x: 121, y: 137, width: 20, height: 20 });
    expect(preview).toEqual(committed);
    // The groups hug their children again.
    expect(worldBox(scene, 'outer')).toEqual({
      x: 23,
      y: 44,
      width: 118,
      height: 113,
    });
  });

  it('lets a frame inside a turned group place its own layers, once, in preview and commit alike', async () => {
    const graph = createStandaloneSceneGraph();
    seedFrame(graph);
    const box = (x: number, y: number, width: number, height: number) => ({
      x,
      y,
      width,
      height,
      rotation: 0,
    });
    graph.addNode(
      {
        ...createNode('group', {
          transform: { ...box(0, 0, 100, 100), rotation: 90 },
          constraints: { horizontal: 'scale', vertical: 'scale' },
        }),
        id: 'turned',
      },
      'f',
    );
    graph.addNode(
      {
        ...createNode('frame', { transform: box(0, 0, 50, 50) }),
        id: 'nested',
      },
      'turned',
    );
    graph.addNode(
      {
        ...createNode('rect', { transform: box(80, 80, 20, 20) }),
        id: 'corner',
      },
      'turned',
    );
    graph.addNode(
      { ...createNode('rect', { transform: box(10, 10, 10, 10) }), id: 'pin' },
      'nested',
    );
    graph.addNode(
      {
        ...createNode('rect', {
          transform: box(10, 30, 10, 10),
          constraints: { horizontal: 'scale', vertical: 'scale' },
        }),
        id: 'grow',
      },
      'nested',
    );
    const { ctx, getPresence } = makeCtx(graph, new Set(['f']));
    const system = new SceneGeometrySystem();
    system.init(ctx);
    system.update(emptyDirty());
    drainNodeChanges(graph);

    const t = new TransformInteraction(ctx);
    t.onPointerDown(ptr('pointerdown', 100, 100), { x: 100, y: 100 }, RECT);
    t.onPointerMove(ptr('pointermove', 200, 200), { x: 200, y: 200 }, RECT);
    const overrides = getPresence()!.overrides;
    const size = (id: string) => {
      const { width, height } = {
        ...graph.getNode(id)!.components.transform,
        ...overrides.get(id)?.transform,
      };
      return { width, height };
    };
    const preview = Object.fromEntries(
      ['nested', 'corner', 'pin', 'grow'].map((id) => [id, size(id)]),
    );

    await t.onPointerUp(ptr('pointerup', 200, 200));
    system.update({
      ...emptyDirty(),
      ...drainNodeChanges(graph),
      isEmpty: false,
    });
    const scene = ctx.localScene as LocalScene;
    const local = (id: string) => {
      const { x, y, width, height } =
        scene.getEffectiveNode(id)!.components.transform;
      return { x, y, width, height };
    };

    // The turned group scales as one unit ×2, the nested frame with it.
    expect(local('nested')).toEqual({ x: 0, y: 0, width: 100, height: 100 });
    expect(local('corner')).toEqual({ x: 160, y: 160, width: 40, height: 40 });
    // The nested frame's own constraints place its layers, applied once.
    expect(local('pin')).toEqual({ x: 10, y: 10, width: 10, height: 10 });
    expect(local('grow')).toEqual({ x: 20, y: 60, width: 20, height: 20 });
    expect(preview).toEqual(
      Object.fromEntries(
        ['nested', 'corner', 'pin', 'grow'].map((id) => {
          const { width, height } = local(id);
          return [id, { width, height }];
        }),
      ),
    );
  });
});

/** Cmd on Apple, Ctrl elsewhere: set both so the test is platform-independent. */
function primaryPtr(
  type: string,
  screenX: number,
  screenY: number,
): PointerEvent {
  return {
    ...ptr(type, screenX, screenY),
    metaKey: true,
    ctrlKey: true,
  } as PointerEvent;
}

describe('TransformInteraction: the primary modifier ignores constraints (Figma Cmd-resize)', () => {
  it('resizes the frame alone and the system does not reflow the children afterwards', async () => {
    const graph = createStandaloneSceneGraph();
    seedFrame(graph);
    addChild(
      graph,
      'a',
      'f',
      { x: 60, y: 10, width: 20, height: 20 },
      { horizontal: 'max', vertical: 'min' },
    );
    const { ctx, commit } = makeCtx(graph, new Set(['f']));
    const constraints = new SceneGeometrySystem();
    constraints.init(ctx);
    constraints.update(emptyDirty());

    const t = new TransformInteraction(ctx);
    t.onPointerDown(ptr('pointerdown', 100, 50), { x: 100, y: 50 }, RECT);
    t.onPointerMove(
      primaryPtr('pointermove', 200, 50),
      { x: 200, y: 50 },
      RECT,
    );
    await t.onPointerUp(primaryPtr('pointerup', 200, 50));

    expect(commit).toHaveBeenCalledTimes(1);
    expect(graph.getNode('f')?.components.transform.width).toBe(200);
    expect(graph.getNode('a')?.components.transform.x).toBe(60);
    constraints.update(emptyDirty());
    expect(graph.getNode('a')?.components.transform.x).toBe(60);
  });

  it('puts an already reflowed child back when the modifier is pressed mid-drag', () => {
    const graph = createStandaloneSceneGraph();
    seedFrame(graph);
    addChild(
      graph,
      'a',
      'f',
      { x: 60, y: 10, width: 20, height: 20 },
      { horizontal: 'max', vertical: 'min' },
    );
    const { ctx, getPresence } = makeCtx(graph, new Set(['f']));
    const t = new TransformInteraction(ctx);

    resizeFrameWide(t);
    expect(getPresence()!.overrides.get('a')!.transform!.x).toBe(160);

    t.onPointerMove(
      primaryPtr('pointermove', 200, 50),
      { x: 200, y: 50 },
      RECT,
    );
    expect(getPresence()!.overrides.get('f')!.transform!.width).toBe(200);
    expect(getPresence()!.overrides.get('a')!.transform!.x).toBe(60);
  });
});

describe('absolute constraint commits inside Auto Layout', () => {
  it.each([
    'owned-gesture',
    'received-resize',
    'owned-nested-gesture',
    'received-nested-resize',
  ] as const)(
    'keeps flow layout and received geometry ownership during %s',
    async (mode) => {
      const nested = mode.includes('nested');
      const owned = mode.startsWith('owned');
      const beforeX = nested ? 40 : 60;
      const afterX = beforeX + 40;
      const doc = new Y.Doc();
      const authoredOrigin = {};
      const graph = new SceneGraph(doc, doc.getMap('nodes'), authoredOrigin);
      const { ctx } = makeCtx(graph, new Set(['f']));
      const commit = vi.fn<typeof ctx.state.commit>(async (_label, action) => {
        await doc.transact(
          () => action(graph, createTestSceneGraphsByPage(graph, 'page-1')),
          authoredOrigin,
        );
      });
      ctx.state.commit = commit;
      ctx.state.commitEphemeral = (write) => graph.batchUpdate(write);
      ctx.state.canProjectDerivedGeometry = () => true;
      ctx.state.getGeometryPublicationPermit = (source) =>
        source.kind === 'local-authored' ? () => true : null;
      const system = new SceneGeometrySystem();
      // A frame reports the nodes the graph changed since the last one, as the
      // engine's DirtyTracker does; container sizes are tracked from them.
      let seenVersion = graph.getVersion();
      const settle = () => {
        for (let frame = 0; frame < 3; frame += 1) {
          const changed = graph.getVersion() !== seenVersion;
          seenVersion = graph.getVersion();
          system.update(
            changed
              ? {
                  ...emptyDirty(),
                  isEmpty: false,
                  nodes: new Set(graph.getAllNodes().keys()),
                }
              : emptyDirty(),
          );
        }
      };
      system.init(ctx);
      settle();
      // The view observes received scene data before the authored gesture.
      doc.transact(() => {
        seedFrame(graph);
        graph.updateComponent('f', 'children', {
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            sizing: { horizontal: 'fixed', vertical: 'fixed' },
            padding: { top: 10, right: 10, bottom: 10, left: 10 },
          },
        });
        if (nested) {
          graph.addNode(
            {
              ...createNode('frame', {
                transform: { x: 10, y: 10, width: 80, height: 80 },
                children: {
                  clipContent: false,
                  flexLayout: {
                    ...DEFAULT_FLEX_LAYOUT,
                    sizing: { horizontal: 'fixed', vertical: 'fixed' },
                    padding: { top: 10, right: 10, bottom: 10, left: 10 },
                  },
                },
                layoutChild: {
                  ...DEFAULT_FLEX_ITEM_LAYOUT,
                  sizing: { horizontal: 'fill', vertical: 'fill' },
                },
              }),
              id: 'flow',
            },
            'f',
          );
          addChild(
            graph,
            'absolute',
            'flow',
            { x: 40, y: 10, width: 20, height: 20 },
            { horizontal: 'max', vertical: 'max' },
          );
          graph.updateComponent('absolute', 'layoutChild', {
            ...DEFAULT_FLEX_ITEM_LAYOUT,
            participation: 'absolute',
          });
        } else {
          for (const [id, x, participation] of [
            ['flow', 10, 'flow'],
            ['absolute', 60, 'absolute'],
          ] as const) {
            addChild(
              graph,
              id,
              'f',
              { x, y: 10, width: 20, height: 20 },
              { horizontal: 'max', vertical: 'max' },
            );
            graph.updateComponent(id, 'layoutChild', {
              ...DEFAULT_FLEX_ITEM_LAYOUT,
              participation,
            });
          }
        }
        // An unrelated received island must keep its derived box private.
        graph.addNode({
          ...createNode('frame', {
            transform: { x: 300, y: 0, width: 100, height: 100 },
            children: {
              clipContent: false,
              flexLayout: {
                ...DEFAULT_FLEX_LAYOUT,
                sizing: { horizontal: 'hug', vertical: 'hug' },
                padding: { top: 10, right: 10, bottom: 10, left: 10 },
              },
            },
          }),
          id: 'unrelated',
        });
        graph.addNode(
          {
            ...createNode('rect', {
              transform: { x: 10, y: 10, width: 40, height: 20 },
            }),
            id: 'unrelated-child',
          },
          'unrelated',
        );
      }, {});
      settle();
      const undo = new Y.UndoManager(doc.getMap('nodes'), {
        trackedOrigins: new Set([authoredOrigin]),
      });
      try {
        if (owned) {
          const gesture = new TransformInteraction(ctx);
          expect(
            gesture.onPointerDown(
              ptr('pointerdown', 100, 100),
              { x: 100, y: 100 },
              RECT,
            ),
          ).toBe(true);
          gesture.onPointerMove(
            ptr('pointermove', 140, 130),
            { x: 140, y: 130 },
            RECT,
          );
          await gesture.onPointerUp(ptr('pointerup', 140, 130));
          // Child constraints commit in the gesture, before a background pass.
          expect(graph.getNode('absolute')!.components.transform).toMatchObject(
            {
              x: afterX,
              y: 40,
            },
          );
          expect(commit).toHaveBeenCalledTimes(1);
        } else {
          doc.transact(
            () =>
              graph.updateComponent('f', 'transform', {
                width: 140,
                height: 130,
              }),
            {},
          );
        }
        settle();
        expect(graph.getNode('f')!.components.transform).toMatchObject({
          width: 140,
          height: 130,
        });
        expect(graph.getNode('absolute')!.components.transform).toMatchObject({
          x: owned ? afterX : beforeX,
          y: owned ? 40 : 10,
        });
        expect(
          ctx.localScene.getEffectiveNode('absolute')!.components.transform,
        ).toMatchObject({ x: afterX, y: 40 });
        // Even max/max flow children remain owned by Auto Layout placement.
        expect(graph.getNode('flow')!.components.transform).toMatchObject({
          x: 10,
          y: 10,
        });
        if (nested)
          expect(graph.getNode('flow')!.components.transform).toMatchObject({
            width: owned ? 120 : 80,
            height: owned ? 110 : 80,
          });
        expect(graph.getNode('unrelated')!.components.transform).toMatchObject({
          width: 100,
          height: 100,
        });
        expect(
          ctx.localScene.getEffectiveNode('unrelated')!.components.transform,
        ).toMatchObject({ width: 60, height: 40 });
        expect(undo.undoStack).toHaveLength(owned ? 1 : 0);
        if (owned) {
          undo.undo();
          expect(graph.getNode('f')!.components.transform).toMatchObject({
            width: 100,
            height: 100,
          });
          expect(graph.getNode('absolute')!.components.transform).toMatchObject(
            {
              x: beforeX,
              y: 10,
            },
          );
          settle();
          expect(graph.getNode('absolute')!.components.transform).toMatchObject(
            { x: beforeX, y: 10 },
          );
          expect(
            ctx.localScene.getEffectiveNode('absolute')!.components.transform,
          ).toMatchObject({ x: beforeX, y: 10 });
        }
      } finally {
        undo.destroy();
        system.destroy();
        ctx.worldTransformCache.dispose();
        graph.destroy();
        doc.destroy();
      }
    },
  );
});
