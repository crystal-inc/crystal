/**
 * Gap 1 (9b.13): under the forked render-core engine the transient GESTURE chrome
 * — marquee rubber-band, snap guide lines, and the pen-creation preview — has no
 * renderer-specific painter (`getPlugin('marquee' | 'snap' | 'pen-preview')`
 * returns undefined under the fork). `ChromeProducer` must gather that chrome from
 * the live-edit state each frame so it flows to `set_chrome` instead.
 *
 * These tests drive `ChromeProducer.build()` with a render-agnostic context whose
 * `getPlugin` exposes the gesture state the way the fork's plugin set does:
 *   - 'selection' → SelectionHandler (exposes `marquee` getter),
 *   - 'snap'      → SnapGuideStore   (exposes `getGuides`),
 *   - 'pen-creation' → PenCreationHandler (exposes `getPenPreviewState`).
 */
import { describe, it, expect, vi } from 'vitest';
import * as layoutGridsChromeModule from '../../../src/render-core/chrome/collectLayoutGridsChrome';
import {
  WorldTransformCache,
  SpatialIndex,
  type Point,
} from '@repo/engine/geometry';
import {
  componentLayerId,
  LocalScene,
  nodeSceneTarget,
  resolveSceneTarget,
  type ComponentIndexReader,
  type SceneGraph,
} from '@repo/engine/scene';
import {
  createTestNode,
  createStandaloneSceneGraph,
} from '@repo/engine/testing';
import type { NodeComponents } from '@repo/engine/nodes';
import type { SnapLine } from '@repo/engine/snapping';
import type { SharedEngineContext } from '../../../src/core/EnginePlugin';
import type { DirtyFlags } from '../../../src/types';
import type {
  GesturePresence,
  PresenceProvider,
} from '../../../src/core/PresenceProvider';
import type { CanvasStateProvider } from '../../../src/types';
import type { MarqueeState } from '../../../src/interactions/gestures/MarqueeInteraction';
import type { PenPreviewState } from '../../../src/render-core/chrome/penChromeTypes';
import type {
  FlatChromeLabel,
  FlatChromeState,
} from '../../../src/render-core/chrome/encodeChrome';
import { ChromeProducer } from '../../../src/render-core/chrome/ChromeProducer';
import { resolvedTargetHoverChrome } from '../../../src/render-core/chrome/collectResolvedTargetChrome';
import { presenceSceneGraph } from '../../../src/rendering/helpers/presenceSceneGraph';
import { contourAnchors } from './_chromeContour';
import { nodeSelection, targetSelection } from '../../_sceneSelection';
import type { RendererSceneSelection } from '../../../src/selection/projectSceneSelection';
import {
  boxGesturePresence,
  creationPresence,
  dragPresence,
  dragPresenceMany,
} from '../../_gesturePresence';
import { FULL_DETAIL } from '../../../src/core/lod';
import {
  CONTAINER_LABEL_COLOR_LIGHT,
  CONTAINER_LABEL_GAP_PX,
} from '../../../src/config';
import { computeContainerLabelLayout } from '../../../src/rendering/helpers/containerLabelLayout';
import { InteractionTaskScope } from '../../../src/interactions/InteractionTaskScope';

interface Plugins {
  marquee?: MarqueeState | null;
  snapGuides?: readonly SnapLine[];
  pen?: PenPreviewState | null;
}

interface ContextOptions {
  graph?: SceneGraph;
  componentIndex?: ComponentIndexReader;
  selectedIds?: Set<string>;
  hoveredId?: string | null;
  /**
   * The active tool AND sub-tool, as the state provider reports them. One value
   * because the producer reads only `activeTool`, and a tool whose sub-tool
   * disagreed with it would be a state the product never produces. Defaults to
   * 'move'.
   */
  activeTool?: string;
  lodFlags?: SharedEngineContext['lodFlags'];
  /** A live viewport getter so a test can mutate pan / scale between builds. */
  getViewport?: () => { x: number; y: number; scale: number };
  localPresence?: GesturePresence | null;
  /** The frame a drag is currently aimed into — chrome for the destination. */
  dropTargetFrameId?: string | null;
  /** A complete selection, for the targets `nodeSelection` cannot express. */
  selection?: RendererSceneSelection;
}

const EMPTY_COMPONENT_INDEX: ComponentIndexReader = {
  resolveComponentSet: () => undefined,
  getComponentSet: () => undefined,
  getVariant: () => undefined,
  getVariantLayer: () => undefined,
  getInstances: () => [],
};

function makeContext(
  plugins: Plugins = {},
  opts: ContextOptions = {},
): SharedEngineContext {
  const graph = opts.graph ?? createStandaloneSceneGraph();

  const presence: PresenceProvider = {
    getLocalPresence: () => opts.localPresence ?? null,
    getRemotePresences: () => new Map(),
    setLocalPresence: () => {},
    subscribe: () => () => {},
  } as unknown as PresenceProvider;

  const state = {
    getGraph: () => graph,
    getActivePageId: () => 'page',
    getComponentIndex: () => opts.componentIndex ?? EMPTY_COMPONENT_INDEX,
    getSelection: () =>
      opts.selection ??
      nodeSelection(
        opts.selectedIds,
        opts.hoveredId ?? null,
        opts.dropTargetFrameId ?? null,
      ),
    getViewport: opts.getViewport ?? (() => ({ x: 0, y: 0, scale: 1 })),
    getActiveTool: () => ({
      activeTool: opts.activeTool ?? 'move',
      activeSubTool: opts.activeTool ?? 'move',
    }),
    getTheme: () => ({ theme: 'light', selectionColor: 0x0000ffff }),
    getEditingPathId: () => null,
    getEditingState: () => ({ nodeId: null }),
  } as unknown as CanvasStateProvider;

  // The fork's plugin set: 'selection' is the SelectionHandler (marquee getter),
  // 'snap' is the SnapGuideStore (getGuides), 'pen-creation' is the handler.
  const selection = { marquee: plugins.marquee ?? null };
  const snap = { getGuides: () => plugins.snapGuides ?? [] };
  const penHandler = { getPenPreviewState: () => plugins.pen ?? null };

  return {
    canvas: undefined as unknown as HTMLCanvasElement,
    state,
    presence,
    keyboard: {} as never,
    dirtyTracker: {
      flush: () => ({}) as never,
      markAll: () => {},
      markNode: () => {},
    },
    getPlugin: <T>(name: string): T | undefined => {
      if (name === 'selection') return selection as unknown as T;
      if (name === 'snap') return snap as unknown as T;
      if (name === 'pen-creation') return penHandler as unknown as T;
      return undefined;
    },
    requestRender: () => {},
    textEditing: null,
    worldTransformCache: new WorldTransformCache(),
    spatialIndex: new SpatialIndex(),
    localScene: new LocalScene(graph),
    interactionTasks: new InteractionTaskScope(),
    lodFlags: opts.lodFlags ?? { ...FULL_DETAIL },
  };
}

describe('ChromeProducer — gesture-transient chrome (gap 1)', () => {
  it('emits no transient chrome when no gesture is active', () => {
    const chrome = new ChromeProducer(makeContext()).build();
    expect(chrome.marquee).toBeNull();
    expect(chrome.snapLines).toEqual([]);
    expect(chrome.penGuides).toEqual([]);
  });

  it('includes the marquee rect (min corner + abs size) from the active marquee', () => {
    const chrome = new ChromeProducer(
      makeContext({
        marquee: { startX: 50, startY: 80, currentX: 10, currentY: 20 },
      }),
    ).build();
    // start (50,80) → current (10,20): normalized to top-left (10,20), size (40,60).
    expect(chrome.marquee).toEqual({ x: 10, y: 20, w: 40, h: 60 });
  });

  it('includes the active snap guides on the chrome state', () => {
    const guides: SnapLine[] = [
      { axis: 'x', value: 100, sourceId: 's1' },
      { axis: 'y', value: 250, sourceId: 's2' },
    ];
    const chrome = new ChromeProducer(
      makeContext({ snapGuides: guides }),
    ).build();
    expect(chrome.snapLines).toEqual([
      { axis: 0, value: 100 },
      { axis: 1, value: 250 },
    ]);
  });

  it('includes pen-creation chrome (vertices + rubber-band guide) from the pen gesture', () => {
    const pen: PenPreviewState = {
      vertices: [
        { x: 0, y: 0, handleIn: null, handleOut: null, vertexType: 'straight' },
        {
          x: 40,
          y: 0,
          handleIn: null,
          handleOut: null,
          vertexType: 'straight',
        },
      ],
      completedSubPaths: [],
      cursorWorld: { x: 80, y: 30 },
      parentOffset: { x: 0, y: 0 },
    };
    const chrome = new ChromeProducer(makeContext({ pen })).build();
    // Two anchor squares for the two placed vertices.
    expect(chrome.pathVertices.length).toBeGreaterThanOrEqual(2);
    // One rubber-band guide: last vertex (40,0) → cursor (80,30).
    const rubber = chrome.penGuides.find((g) => g.isRubberBand);
    expect(rubber).toMatchObject({ x1: 40, y1: 0, x2: 80, y2: 30 });
  });
});

function addRect(
  graph: SceneGraph,
  transform: { x: number; y: number; width: number; height: number },
): string {
  const node = createTestNode('rect', {
    transform: { ...transform, rotation: 0 },
  });
  graph.addNode(node);
  return node.id;
}

/** The hover outline this frame, read back as the corners it draws. */
function hoverAnchors(chrome: FlatChromeState): Point[] {
  return contourAnchors(chrome.hover?.contour ?? []);
}

/**
 * Selecting an element does NOT take its hover outline away. That rule made
 * sense while the two were the same rectangle and one simply covered the other;
 * the selection frame is now a rectangle with handles and the hover outline
 * traces the element's real contour, so suppressing hover threw away the only
 * thing on screen showing the shape itself.
 *
 * The rule is pinned HERE, not on `collectHoverChrome`, because the collector
 * no longer receives the selection at all — there is nothing left to assert
 * about it in isolation. What has to stay true is that the producer, reading a
 * live selection and a live hover off the state provider, emits the outline
 * anyway; a re-introduced gate would most naturally land at this call site.
 */
describe('ChromeProducer — hover outline over a selected element', () => {
  it('outlines a selected element the pointer is still resting on', () => {
    const graph = createStandaloneSceneGraph();
    const id = addRect(graph, { x: 10, y: 20, width: 80, height: 40 });

    const chrome = new ChromeProducer(
      makeContext({}, { graph, selectedIds: new Set([id]), hoveredId: id }),
    ).build();

    expect(chrome.hover).not.toBeNull();
    expect(hoverAnchors(chrome)).toEqual([
      { x: 10, y: 20 },
      { x: 90, y: 20 },
      { x: 90, y: 60 },
      { x: 10, y: 60 },
    ]);
    // …alongside the selection frame, which is untouched: both are on screen.
    expect(chrome.selection).toHaveLength(1);
    expect(chrome.selection[0]).toMatchObject({
      bbox: { x: 10, y: 20, w: 80, h: 40 },
      showHandles: true,
    });
  });

  it('outlines the element under the pointer, not the rest of the selection', () => {
    const graph = createStandaloneSceneGraph();
    const hovered = addRect(graph, { x: 0, y: 0, width: 40, height: 20 });
    const other = addRect(graph, { x: 200, y: 100, width: 60, height: 30 });

    const chrome = new ChromeProducer(
      makeContext(
        {},
        {
          graph,
          selectedIds: new Set([hovered, other]),
          hoveredId: hovered,
        },
      ),
    ).build();

    expect(hoverAnchors(chrome)).toEqual([
      { x: 0, y: 0 },
      { x: 40, y: 0 },
      { x: 40, y: 20 },
      { x: 0, y: 20 },
    ]);
  });

  /**
   * The component families reach the outline through a second collector
   * (`resolvedTargetHoverChrome`, chosen whenever the hovered target resolves
   * with a root instance). It carried the same suppression, and an instance
   * that kept quiet while a plain rectangle spoke would be two products either
   * side of a boundary the user cannot see.
   */
  it('outlines a selected instance the pointer is still resting on', () => {
    const graph = createStandaloneSceneGraph();
    const instance = createTestNode('frame', {
      transform: { x: 10, y: 20, width: 80, height: 40, rotation: 0 },
      instance: { componentSetId: 'set', variantId: 'variant' },
    });
    graph.addNode(instance);

    const chrome = new ChromeProducer(
      makeContext(
        {},
        {
          graph,
          selectedIds: new Set([instance.id]),
          hoveredId: instance.id,
        },
      ),
    ).build();

    expect(chrome.hover).not.toBeNull();
    expect(hoverAnchors(chrome)).toEqual([
      { x: 10, y: 20 },
      { x: 90, y: 20 },
      { x: 90, y: 60 },
      { x: 10, y: 60 },
    ]);
  });

  /**
   * ...and it follows a gesture the same way the plain path does. The hit test
   * asks about the scene as DRAWN, so an instance it hands back mid-gesture is
   * the one at its gestured geometry; an outline still measured from the
   * committed document would be drawn around empty canvas, which is the very
   * detachment the plain rectangle used to suffer.
   *
   * The gesture here is a RESIZE rather than the move it was first written as,
   * because a move no longer draws a hover outline at all (see "chrome a move
   * gets out of the way of" below) and there would be nothing left to read
   * through `build()`. What is being pinned is the producer wiring — that the
   * resolved-hover path resolves its target against the scene as DRAWN.
   *
   * A resize is NOT the same transport as a drag, so this does not stand in for
   * the drag case: presence x/y are true world positions for a drag and
   * parent-local plus the committed parent offset for a box gesture, decoded by
   * different branches of `effectiveTransform`. The drag half is pinned in the
   * test below, under the collectors rather than through `build()`, so it
   * survives this ticket hiding the outline and would still be there if this
   * ticket were reverted.
   */
  it('follows a resized instance to the size the gesture is holding it at', () => {
    const graph = createStandaloneSceneGraph();
    const instance = createTestNode('frame', {
      transform: { x: 10, y: 20, width: 80, height: 40, rotation: 0 },
      instance: { componentSetId: 'set', variantId: 'variant' },
    });
    graph.addNode(instance);

    const chrome = new ChromeProducer(
      makeContext(
        {},
        {
          graph,
          hoveredId: instance.id,
          localPresence: boxGesturePresence('resize', instance.id, {
            x: 10,
            y: 20,
            width: 160,
            height: 80,
            rotation: 0,
          }),
        },
      ),
    ).build();

    expect(hoverAnchors(chrome)).toEqual([
      { x: 10, y: 20 },
      { x: 170, y: 20 },
      { x: 170, y: 100 },
      { x: 10, y: 100 },
    ]);
  });

  /**
   * The DRAG half of the rule above, asked of the three pieces the producer
   * composes rather than of the producer.
   *
   * This is where CRY-125's fault lived: a resolved instance's outline measured
   * from the committed document sat around empty canvas while the drag carried
   * the instance away. CRY-126 stops DRAWING that outline, which is a decision
   * about what to show — so the geometry underneath it is pinned here, below the
   * gate, where hiding the outline cannot take the proof away with it. Reverting
   * CRY-126 therefore cannot silently re-expose the bug.
   *
   * A drag's presence x/y are true WORLD positions, decoded by a different
   * branch of `effectiveTransform` than a box gesture's parent-local pair, so
   * the resize case above genuinely does not cover this one.
   */
  it('places a dragged instance layer outline where the drag is holding it', () => {
    const graph = createStandaloneSceneGraph();
    const instance = createTestNode('frame', {
      transform: { x: 10, y: 20, width: 80, height: 40, rotation: 0 },
      instance: { componentSetId: 'set', variantId: 'variant' },
    });
    graph.addNode(instance);

    const wtc = new WorldTransformCache();
    const drawn = presenceSceneGraph(
      graph,
      wtc,
      dragPresence(graph, instance.id, 210, 120),
    );
    const resolved = resolveSceneTarget({
      pageId: 'page',
      graph: drawn,
      components: EMPTY_COMPONENT_INDEX,
      target: nodeSceneTarget(instance.id),
    })!;

    const hover = resolvedTargetHoverChrome(resolved)!;
    expect(contourAnchors(hover.contour)).toEqual([
      { x: 210, y: 120 },
      { x: 290, y: 120 },
      { x: 290, y: 160 },
      { x: 210, y: 160 },
    ]);
  });

  /**
   * The tool condition is the one that stays. A selected, hovered element under
   * a creation tool is still silent — only the "unless selected" clause went.
   */
  it('still says nothing under a tool other than move', () => {
    const graph = createStandaloneSceneGraph();
    const id = addRect(graph, { x: 10, y: 20, width: 80, height: 40 });

    const chrome = new ChromeProducer(
      makeContext(
        {},
        {
          graph,
          selectedIds: new Set([id]),
          hoveredId: id,
          activeTool: 'rectangle',
        },
      ),
    ).build();

    expect(chrome.hover).toBeNull();
  });
});

/**
 * While something is being MOVED the canvas stops drawing what describes the
 * element and keeps what says where it is going.
 *
 * The two halves are asserted apart because they are two different reasons. The
 * selection frame, its handles, the corner knobs, the size badge and the hover
 * outline all answer "what am I holding?", which the user can see for
 * themselves once it is under the pointer — so they go. The snap guides, the
 * measurements and the drop-target highlight answer "where will it land?",
 * which is the whole reason the screen is being watched during a drag — so they
 * stay, untouched.
 *
 * A move ONLY. A resize or a rotate is performed BY one of those handles, and a
 * handle that vanished under the cursor holding it would be worse than the
 * clutter it removed.
 */
describe('ChromeProducer — chrome a move gets out of the way of', () => {
  /** The size badges this frame — the labels a selection contributes. */
  function sizeBadges(chrome: FlatChromeState): readonly FlatChromeLabel[] {
    return chrome.labels.filter((label) => label.sizeBadge);
  }

  function selectedRect(): { graph: SceneGraph; id: string } {
    const graph = createStandaloneSceneGraph();
    const id = addRect(graph, { x: 10, y: 20, width: 80, height: 40 });
    return { graph, id };
  }

  it('draws the frame, its handles, the corner knobs, the badge and the outline with no gesture running', () => {
    const { graph, id } = selectedRect();

    const chrome = new ChromeProducer(
      makeContext({}, { graph, selectedIds: new Set([id]), hoveredId: id }),
    ).build();

    expect(chrome.selection).toHaveLength(1);
    expect(chrome.selection[0]).toMatchObject({ showHandles: true });
    expect(chrome.cornerHandles).toHaveLength(1);
    expect(sizeBadges(chrome)).toHaveLength(1);
    expect(chrome.hover).not.toBeNull();
  });

  it('draws none of them while the element is being moved', () => {
    const { graph, id } = selectedRect();

    const chrome = new ChromeProducer(
      makeContext(
        {},
        {
          graph,
          selectedIds: new Set([id]),
          hoveredId: id,
          localPresence: dragPresence(graph, id, 210, 120),
        },
      ),
    ).build();

    expect(chrome.selection).toEqual([]);
    expect(chrome.cornerHandles).toEqual([]);
    expect(sizeBadges(chrome)).toEqual([]);
    expect(chrome.hover).toBeNull();
  });

  it('keeps the snap guides on screen throughout the move', () => {
    const { graph, id } = selectedRect();
    const guides: SnapLine[] = [
      { axis: 'x', value: 100, sourceId: 's1' },
      { axis: 'y', value: 250, sourceId: 's2' },
    ];

    const chrome = new ChromeProducer(
      makeContext(
        { snapGuides: guides },
        {
          graph,
          selectedIds: new Set([id]),
          localPresence: dragPresence(graph, id, 210, 120),
        },
      ),
    ).build();

    expect(chrome.snapLines).toEqual([
      { axis: 0, value: 100 },
      { axis: 1, value: 250 },
    ]);
  });

  /**
   * The drop-target highlight rides the same collector as the selection frame
   * and is emitted through the same wire array, so the one that describes the
   * DESTINATION has to be told apart from the ones that describe the element.
   * Hiding it with them would take away the only thing on screen saying which
   * frame the element is about to land in.
   */
  it('keeps the highlight on the frame the move is aimed into', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 300, rotation: 0 },
    });
    graph.addNode(frame);
    const id = addRect(graph, { x: 10, y: 20, width: 80, height: 40 });

    const chrome = new ChromeProducer(
      makeContext(
        {},
        {
          graph,
          selectedIds: new Set([id]),
          dropTargetFrameId: frame.id,
          localPresence: dragPresence(graph, id, 210, 120),
        },
      ),
    ).build();

    expect(chrome.selection).toHaveLength(1);
    expect(chrome.selection[0]).toMatchObject({
      isDropTarget: true,
      showHandles: false,
      bbox: { x: 0, y: 0, w: 400, h: 300 },
    });
  });

  it.each(['resize', 'rotate', 'scale'] as const)(
    'keeps the frame and its handles through a %s, whose handle is the thing being held',
    (kind) => {
      const { graph, id } = selectedRect();

      const chrome = new ChromeProducer(
        makeContext(
          {},
          {
            graph,
            selectedIds: new Set([id]),
            hoveredId: id,
            localPresence: boxGesturePresence(kind, id, {
              x: 10,
              y: 20,
              width: 160,
              height: 80,
              rotation: 0,
            }),
          },
        ),
      ).build();

      expect(chrome.selection).toHaveLength(1);
      expect(chrome.selection[0]).toMatchObject({
        showHandles: true,
        bbox: { x: 10, y: 20, w: 160, h: 80 },
      });
      expect(sizeBadges(chrome)).toHaveLength(1);
      expect(chrome.hover).not.toBeNull();
    },
  );

  /**
   * Drag creation is the OTHER gesture with a profile, and its profile now
   * decides its corner knobs the same way a move's does — the producer reads
   * `cornerRadius` off whichever profile is in force rather than naming the two
   * gesture kinds itself. That behaviour predates this ticket and had no test;
   * routing it through the profile is what makes one necessary, because a field
   * nothing reads back is a field that can be flipped without anything noticing.
   *
   * Creation keeps its frame, its handles and its badge — only the knobs and the
   * rotation control go.
   */
  it('keeps the creation frame and badge while still hiding its corner knobs', () => {
    const { graph, id } = selectedRect();

    const chrome = new ChromeProducer(
      makeContext(
        {},
        {
          graph,
          selectedIds: new Set([id]),
          localPresence: creationPresence(id, {
            x: 10,
            y: 20,
            width: 80,
            height: 40,
            rotation: 0,
          }),
        },
      ),
    ).build();

    expect(chrome.selection).toHaveLength(1);
    expect(chrome.selection[0]).toMatchObject({ showHandles: true });
    expect(sizeBadges(chrome)).toHaveLength(1);
    expect(chrome.cornerHandles).toEqual([]);
  });

  /**
   * Both endings of a move go through the same door: the gesture releases its
   * presence, whether it committed or was thrown away. So there is one rule to
   * hold — the chrome is decided by what presence says THIS frame, never by a
   * flag a completed move would have to remember to lower.
   */
  it('brings everything back the moment the move releases its presence, committed or cancelled', () => {
    const { graph, id } = selectedRect();
    let live: GesturePresence | null = dragPresence(graph, id, 210, 120);
    // ONE producer across both frames, so a latch that survived the gesture
    // would still be set on the second build.
    const opts: ContextOptions = {
      graph,
      selectedIds: new Set([id]),
      hoveredId: id,
      get localPresence() {
        return live;
      },
    };

    const producer = new ChromeProducer(makeContext({}, opts));

    expect(producer.build().selection).toEqual([]);

    live = null;

    const after = producer.build();
    expect(after.selection).toHaveLength(1);
    expect(after.selection[0]).toMatchObject({ showHandles: true });
    expect(after.cornerHandles).toHaveLength(1);
    expect(sizeBadges(after)).toHaveLength(1);
    expect(after.hover).not.toBeNull();
  });

  /**
   * A multi-element move draws a light outline per member ON TOP of the one
   * handle-bearing box per scope, and a badge per scope. All of them describe
   * what is being held, so all of them go — the count of elements is not what
   * the rule turns on.
   */
  it('draws nothing for either element of a two-element move', () => {
    const graph = createStandaloneSceneGraph();
    const a = addRect(graph, { x: 0, y: 0, width: 40, height: 20 });
    const b = addRect(graph, { x: 200, y: 100, width: 60, height: 30 });

    const opts = {
      graph,
      selectedIds: new Set([a, b]),
      hoveredId: a,
    } satisfies ContextOptions;

    const still = new ChromeProducer(makeContext({}, opts)).build();
    // Two light per-member outlines + one handle-bearing scope box.
    expect(still.selection).toHaveLength(3);
    expect(sizeBadges(still)).toHaveLength(1);

    const moving = new ChromeProducer(
      makeContext(
        {},
        {
          ...opts,
          localPresence: dragPresenceMany(graph, [
            { nodeId: a, x: 30, y: 15 },
            { nodeId: b, x: 230, y: 115 },
          ]),
        },
      ),
    ).build();

    expect(moving.selection).toEqual([]);
    expect(sizeBadges(moving)).toEqual([]);
    expect(moving.hover).toBeNull();
  });

  /**
   * A layer selected INSIDE an instance reaches the selection frame through a
   * second collector entirely. It has to obey the same rule: an instance whose
   * frame stayed put while a plain rectangle's went away would be two products
   * on either side of a boundary the user cannot see.
   */
  it('draws no frame for a selected instance layer while the move runs', () => {
    const graph = createStandaloneSceneGraph();
    const layerId = componentLayerId('label');
    const set = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    const variant = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      componentVariant: { coordinates: {} },
    });
    const source = createTestNode('rect', {
      transform: { x: 0, y: 0, width: 40, height: 20, rotation: 0 },
      componentLayer: { id: layerId },
    });
    const instance = createTestNode('frame', {
      transform: { x: 300, y: 100, width: 100, height: 100, rotation: 0 },
      instance: { componentSetId: set.id, variantId: variant.id },
      instanceOverrides: { properties: [] },
    });
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(source, variant.id);
    graph.addNode(instance);

    const componentIndex: ComponentIndexReader = {
      resolveComponentSet: ({ pageId, nodeId }) =>
        nodeId === set.id
          ? { address: { pageId, nodeId }, node: set, scene: graph }
          : undefined,
      getComponentSet: ({ nodeId }) => (nodeId === set.id ? set : undefined),
      getVariant: ({ variantId }) =>
        variantId === variant.id ? variant : undefined,
      getVariantLayer: ({ layerPath }) =>
        layerPath.length === 1 && layerPath[0] === layerId ? source : undefined,
      getInstances: () => [],
    };
    const selection = targetSelection([
      { kind: 'instance-layer', instanceId: instance.id, layerPath: [layerId] },
    ]);

    const still = new ChromeProducer(
      makeContext({}, { graph, componentIndex, selection }),
    ).build();
    // The component accent is what says this frame came from the resolved-target
    // collector rather than the concrete one, so the move rule below is being
    // read on the path it is meant for.
    expect(still.selection).toHaveLength(1);
    expect(still.selection[0]).toMatchObject({
      usesComponentAccent: true,
      showHandles: false,
    });

    const moving = new ChromeProducer(
      makeContext(
        {},
        {
          graph,
          componentIndex,
          selection,
          localPresence: dragPresence(graph, instance.id, 500, 260),
        },
      ),
    ).build();
    expect(moving.selection).toEqual([]);
  });
});

describe('ChromeProducer — persistent Component Set outlines', () => {
  function addComponentSet(graph: SceneGraph, variantCount: number) {
    const set = createTestNode('frame', {
      transform: { x: 10, y: 20, width: 300, height: 180, rotation: 0 },
      componentSet: { defaultVariantId: 'placeholder', variantAxes: [] },
    });
    graph.addNode(set);
    for (let index = 0; index < variantCount; index++) {
      const variant = createTestNode('frame', {
        componentVariant: { coordinates: {} },
      });
      graph.addNode(variant, set.id);
      if (index === 0) {
        graph.updateComponent(set.id, 'componentSet', {
          defaultVariantId: variant.id,
        });
      }
    }
    return set;
  }

  it('emits a rectangular wrapper only when a Component Set has at least two variants', () => {
    const oneVariantGraph = createStandaloneSceneGraph();
    addComponentSet(oneVariantGraph, 1);
    expect(
      new ChromeProducer(makeContext({}, { graph: oneVariantGraph })).build()
        .componentSetOutlines,
    ).toEqual([]);

    const twoVariantGraph = createStandaloneSceneGraph();
    const set = addComponentSet(twoVariantGraph, 2);
    expect(
      new ChromeProducer(makeContext({}, { graph: twoVariantGraph })).build()
        .componentSetOutlines,
    ).toEqual([{ x: 10, y: 20, w: 300, h: 180 }]);

    twoVariantGraph.removeNode(twoVariantGraph.getChildIds(set.id)[1]!);
    expect(
      new ChromeProducer(makeContext({}, { graph: twoVariantGraph })).build()
        .componentSetOutlines,
    ).toEqual([]);
  });

  it('projects a Component Set wrapper through its live transform override', () => {
    const graph = createStandaloneSceneGraph();
    const set = addComponentSet(graph, 2);
    const localPresence: GesturePresence = {
      gestureId: 'component-set-live-resize',
      kind: 'resize',
      nodeIds: [set.id],
      overrides: new Map([
        [
          set.id,
          {
            transform: {
              ...set.components.transform,
              x: 110,
              y: 220,
              width: 450,
              height: 270,
            },
          },
        ],
      ]),
    };

    const chrome = new ChromeProducer(
      makeContext({}, { graph, localPresence }),
    ).build();

    expect(chrome.componentSetOutlines).toEqual([
      { x: 110, y: 220, w: 450, h: 270 },
    ]);
  });

  it('invalidates the committed Component Set wrapper cache on a live presence frame', () => {
    const graph = createStandaloneSceneGraph();
    const set = addComponentSet(graph, 2);
    const opts: ContextOptions = { graph, localPresence: null };
    const producer = new ChromeProducer(makeContext({}, opts));

    expect(producer.build(emptyDirty()).componentSetOutlines).toEqual([
      { x: 10, y: 20, w: 300, h: 180 },
    ]);

    opts.localPresence = {
      gestureId: 'component-set-cached-live-resize',
      kind: 'resize',
      nodeIds: [set.id],
      overrides: new Map([
        [
          set.id,
          {
            transform: {
              ...set.components.transform,
              x: 110,
              y: 220,
              width: 450,
              height: 270,
            },
          },
        ],
      ]),
    };

    expect(
      producer.build({ ...emptyDirty(), isEmpty: false, presence: true })
        .componentSetOutlines,
    ).toEqual([{ x: 110, y: 220, w: 450, h: 270 }]);
  });

  it('projects the auto-fit wrapper from a variant live drag before commit', () => {
    const graph = createStandaloneSceneGraph();
    const set = addComponentSet(graph, 2);
    const [firstId, secondId] = graph.getChildIds(set.id);
    graph.updateComponent(firstId!, 'transform', {
      x: 20,
      y: 20,
      width: 100,
      height: 80,
      rotation: 0,
    });
    graph.updateComponent(secondId!, 'transform', {
      x: 160,
      y: 20,
      width: 100,
      height: 80,
      rotation: 0,
    });
    graph.updateComponent(set.id, 'transform', {
      x: 10,
      y: 20,
      width: 280,
      height: 120,
      rotation: 0,
    });

    const second = graph.getNode(secondId!)!;
    const localPresence: GesturePresence = {
      gestureId: 'component-set-variant-live-drag',
      kind: 'drag',
      nodeIds: [second.id],
      overrides: new Map([
        [
          second.id,
          {
            transform: {
              ...second.components.transform,
              // World x/y: move the second variant +100 along the set's X axis.
              x: 270,
              y: 40,
            },
          },
        ],
      ]),
    };

    const chrome = new ChromeProducer(
      makeContext({}, { graph, localPresence }),
    ).build();

    // The committed auto-fit pass will grow the wrapper from 280 to 380.
    // Live chrome must already show that final box, without a pointerup jump.
    expect(chrome.componentSetOutlines).toEqual([
      { x: 10, y: 20, w: 380, h: 120 },
    ]);
  });

  it('fails the live auto-fit wrapper closed when any variant transform is non-finite', () => {
    const graph = createStandaloneSceneGraph();
    const set = addComponentSet(graph, 2);
    const [firstId] = graph.getChildIds(set.id);
    const first = graph.getNode(firstId!)!;
    const localPresence: GesturePresence = {
      gestureId: 'component-set-invalid-variant-live-drag',
      kind: 'drag',
      nodeIds: [first.id],
      overrides: new Map([
        [
          first.id,
          {
            transform: {
              ...first.components.transform,
              x: Number.POSITIVE_INFINITY,
              y: first.components.transform.y,
            },
          },
        ],
      ]),
    };

    const chrome = new ChromeProducer(
      makeContext({}, { graph, localPresence }),
    ).build();

    expect(chrome.componentSetOutlines).toEqual([]);
  });

  it('keeps auto-fit stable when a live drag carries the set and its variants together', () => {
    const graph = createStandaloneSceneGraph();
    const set = addComponentSet(graph, 2);
    const [firstId, secondId] = graph.getChildIds(set.id);
    graph.updateComponent(firstId!, 'transform', {
      x: 20,
      y: 20,
      width: 100,
      height: 80,
      rotation: 0,
    });
    graph.updateComponent(secondId!, 'transform', {
      x: 160,
      y: 20,
      width: 100,
      height: 80,
      rotation: 0,
    });
    graph.updateComponent(set.id, 'transform', {
      x: 10,
      y: 20,
      width: 280,
      height: 120,
      rotation: 0,
    });

    const localPresence: GesturePresence = {
      gestureId: 'component-set-carried-live-drag',
      kind: 'drag',
      nodeIds: [set.id, firstId!, secondId!],
      overrides: new Map([
        [
          set.id,
          {
            transform: {
              ...set.components.transform,
              x: 110,
              y: 220,
            },
          },
        ],
        [
          firstId!,
          {
            transform: {
              ...graph.getNode(firstId!)!.components.transform,
              x: 130,
              y: 240,
            },
          },
        ],
        [
          secondId!,
          {
            transform: {
              ...graph.getNode(secondId!)!.components.transform,
              x: 270,
              y: 240,
            },
          },
        ],
      ]),
    };

    const chrome = new ChromeProducer(
      makeContext({}, { graph, localPresence }),
    ).build();

    expect(chrome.componentSetOutlines).toEqual([
      { x: 110, y: 220, w: 280, h: 120 },
    ]);
  });
});

/**
 * Production-wiring coverage for the frame-name container labels (the bug a user
 * hit on the live render-core `/editor`: a top-level frame showed NO name). The
 * gesture-transient tests above seed an EMPTY graph and never assert labels emit,
 * so they don't guard the `ChromeProducer.build → collectContainerLabelsChrome`
 * wire. These do: drive the FULL producer with real frame nodes and assert the
 * label record reaches `chrome.labels` with the show/hide rules
 *   (top-level shows, nested-in-frame hides, LOD gate, ellipsis, collision).
 *
 * Anchor/font/color resolution + the deterministic 8px/char measurer live in the
 * shared `layoutContainerLabels` (covered by its own suite); here we assert the
 * producer ROUTES through it for a real scene. The DOM canvas measurer is absent
 * under jsdom, so the producer falls back to a `{ width: 0 }` box — which makes
 * `truncateToWidth` keep the full name (0 < maxWidth always) — so ellipsis is
 * driven from the dedicated layout suite, not here.
 */
function addFrame(
  graph: SceneGraph,
  name: string,
  transform: { x: number; y: number; width: number; height: number },
  parentId: string | null = null,
): string {
  const node = createTestNode('frame', { transform });
  node.name = name;
  graph.addNode(node, parentId);
  return node.id;
}

describe('ChromeProducer — container labels (frame names)', () => {
  it('uses the effective semantic name of an instance root', () => {
    const graph = createStandaloneSceneGraph();
    const source = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    set.id = 'set';
    set.name = 'Source card';
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    variant.id = 'variant';
    source.addNode(set);
    source.addNode(variant, set.id);
    const instance = createTestNode('frame', {
      instance: { componentSetId: set.id, variantId: variant.id },
      instanceOverrides: {
        properties: [
          {
            layerPath: [],
            property: { kind: 'node-field', field: 'name' },
            value: { kind: 'value', value: 'Renamed instance' },
          },
        ],
      },
    });
    instance.id = 'instance';
    instance.name = 'Stale instance';
    graph.addNode(instance);
    const componentIndex: ComponentIndexReader = {
      resolveComponentSet: ({ pageId, nodeId }) =>
        pageId === 'page' && nodeId === set.id
          ? {
              address: { pageId: 'components', nodeId },
              node: set,
              scene: source,
            }
          : undefined,
      getComponentSet: ({ pageId, nodeId }) =>
        pageId === 'components' && nodeId === set.id ? set : undefined,
      getVariant: ({ pageId, componentSetId, variantId }) =>
        pageId === 'components' &&
        componentSetId === set.id &&
        variantId === variant.id
          ? variant
          : undefined,
      getVariantLayer: () => undefined,
      getInstances: () => [],
    };

    const chrome = new ChromeProducer(
      makeContext({}, { graph, componentIndex }),
    ).build();

    expect(chrome.labels.map(({ text }) => text)).toEqual([
      'Renamed instance',
    ]);
  });

  it('emits a label for a top-level frame carrying its world box + name', () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'Frame 1', { x: 10, y: 20, width: 300, height: 150 });

    const chrome = new ChromeProducer(makeContext({}, { graph })).build();

    expect(chrome.labels).toHaveLength(1);
    expect(chrome.labels[0]).toMatchObject({
      x: 10,
      y: 20,
      w: 300,
      h: 150,
      rotation: 0,
      fontSize: 11,
      text: 'Frame 1',
    });
    // Idle (unselected, unhovered) → theme-default gray, opaque (0xRRGGBBAA).
    expect(chrome.labels[0]!.color).toBe(
      ((CONTAINER_LABEL_COLOR_LIGHT << 8) | 0xff) >>> 0,
    );
    expect(chrome.labels[0]!.selected).toBe(false);
  });

  it('HIDES the label of a frame nested inside another frame (nested-hide)', () => {
    const graph = createStandaloneSceneGraph();
    const outerId = addFrame(graph, 'Outer', {
      x: 0,
      y: 0,
      width: 400,
      height: 400,
    });
    addFrame(
      graph,
      'Inner',
      { x: 20, y: 20, width: 100, height: 100 },
      outerId,
    );

    const chrome = new ChromeProducer(makeContext({}, { graph })).build();

    // Only the top-level frame labels; the nested child is suppressed.
    expect(chrome.labels.map((l) => l.text)).toEqual(['Outer']);
  });

  it('HIDES all labels below LOD_MIN_LABEL (showContainerLabels false)', () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'Frame 1', { x: 0, y: 0, width: 300, height: 150 });

    const chrome = new ChromeProducer(
      makeContext(
        {},
        { graph, lodFlags: { ...FULL_DETAIL, showContainerLabels: false } },
      ),
    ).build();

    expect(chrome.labels).toEqual([]);
  });

  it('flags a selected frame label as selected (color resolution covered by the layout suite)', () => {
    const graph = createStandaloneSceneGraph();
    const id = addFrame(graph, 'Picked', {
      x: 0,
      y: 0,
      width: 300,
      height: 150,
    });

    const idle = new ChromeProducer(makeContext({}, { graph })).build();
    const picked = new ChromeProducer(
      makeContext({}, { graph, selectedIds: new Set([id]) }),
    ).build();

    expect(idle.labels[0]!.selected).toBe(false);
    expect(picked.labels[0]!.selected).toBe(true);
    // Selection flips the color away from the idle gray default.
    expect(picked.labels[0]!.color).not.toBe(idle.labels[0]!.color);
  });
});

/**
 * Click-to-select on a container's NAME label. `SelectionHandler` resolves the
 * hit test via `getPlugin('containerLabels').hitTestLabel`; under render-core the
 * `ChromeProducer` is that provider (the previous label producer that used
 * to answer it isn't in the fork). The hit area is the PAINTED TEXT extent only —
 * a click past the name but still inside the (wider) frame box must NOT select.
 */
describe('ChromeProducer — container-label hit test (click-to-select)', () => {
  // Deterministic measurer (jsdom has no canvas 2d): 8px/char wide, height = fontSize.
  const hitMeasure = (text: string, fontSize: number) => ({
    width: text.length * 8,
    height: fontSize,
  });

  function producerWithFrame() {
    const graph = createStandaloneSceneGraph();
    // Frame far wider (300) than its 7-char name (56px) — so a click past the
    // text but still within the frame width proves the hit area is the TEXT.
    const id = addFrame(graph, 'Frame 1', {
      x: 10,
      y: 20,
      width: 300,
      height: 150,
    });
    const producer = new ChromeProducer(makeContext({}, { graph }), hitMeasure);
    // Label anchor (text bottom-left) in screen space at scale 1, no pan.
    const anchor = computeContainerLabelLayout(
      10,
      20,
      300,
      150,
      0,
      0,
      { x: 0, y: 0, scale: 1 },
      CONTAINER_LABEL_GAP_PX,
    );
    const textWidth = 'Frame 1'.length * 8; // 56
    return { producer, id, anchor, textWidth };
  }

  it('selects the frame when the click lands on its name text', () => {
    const { producer, id, anchor } = producerWithFrame();
    // A couple px inside the text rect ([anchorX, anchorX+w] × [anchorY-h, anchorY]).
    expect(producer.hitTestLabel(anchor.x + 2, anchor.y - 2)).toBe(id);
  });

  it('does NOT select past the text — even though the point is inside the frame width', () => {
    const { producer, anchor, textWidth } = producerWithFrame();
    const x = anchor.x + textWidth + 30; // 96: past the text (right edge 66) …
    expect(x).toBeLessThan(10 + 300); // … but well inside the 300px-wide frame box
    expect(producer.hitTestLabel(x, anchor.y - 2)).toBeNull();
  });

  it('does NOT select below the label, in the frame body', () => {
    const { producer, anchor } = producerWithFrame();
    // anchorY is the rect's bottom; a point below it is the body, not the label.
    expect(producer.hitTestLabel(anchor.x + 2, anchor.y + 20)).toBeNull();
  });

  it('returns null when LOD hides labels', () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'Frame 1', { x: 10, y: 20, width: 300, height: 150 });
    const producer = new ChromeProducer(
      makeContext(
        {},
        { graph, lodFlags: { ...FULL_DETAIL, showContainerLabels: false } },
      ),
      hitMeasure,
    );
    const anchor = computeContainerLabelLayout(
      10,
      20,
      300,
      150,
      0,
      0,
      { x: 0, y: 0, scale: 1 },
      CONTAINER_LABEL_GAP_PX,
    );
    expect(producer.hitTestLabel(anchor.x + 2, anchor.y - 2)).toBeNull();
  });
});

/**
 * #6: the container-label layout is the ONLY O(scene) collector (it walks
 * `getAllNodes()` + `measureText`s every label). It used to re-run on EVERY awake
 * frame, including every Partial-settle drain frame — a fixed O(scene) per-frame
 * tax. The producer now caches it and recomputes only on a label-relevant
 * `DirtyFlags` change.
 *
 * The cache is asserted BEHAVIOURALLY: a rename that ISN'T signalled in `dirty`
 * stays STALE (proof the scene wasn't re-walked); the same rename WITH its dirty
 * signal rebuilds. Pan / fill-only edits keep the cache; scale / transform /
 * selection rebuild it.
 */
function emptyDirty(): DirtyFlags {
  return {
    isEmpty: true,
    nodes: new Set<string>(),
    nodeTouches: new Map<string, Set<keyof NodeComponents>>(),
    viewport: false,
    selection: false,
    background: false,
    cursor: false,
    editing: false,
    variables: false,
    presence: false,
  };
}

describe('ChromeProducer — container-label caching (#6)', () => {
  it('reuses the cached layout until a label-relevant input changes', () => {
    const graph = createStandaloneSceneGraph();
    const id = addFrame(graph, 'Frame 1', {
      x: 0,
      y: 0,
      width: 300,
      height: 150,
    });
    const producer = new ChromeProducer(makeContext({}, { graph }));

    expect(producer.build(emptyDirty()).labels.map((l) => l.text)).toEqual([
      'Frame 1',
    ]);

    // Rename WITHOUT signalling a node-dirty: the cache must hold (the STALE label is
    // the proof it did not re-walk the scene). The real engine always signals a rename.
    graph.updateNode(id, { name: 'Renamed' });
    expect(producer.build(emptyDirty()).labels.map((l) => l.text)).toEqual([
      'Frame 1',
    ]);

    // Signal the node change (a rename lands the id in `dirty.nodes` with no component
    // touch → structural) → the layout re-runs and reflects it.
    const renamed: DirtyFlags = {
      ...emptyDirty(),
      isEmpty: false,
      nodes: new Set([id]),
    };
    expect(producer.build(renamed).labels.map((l) => l.text)).toEqual([
      'Renamed',
    ]);
  });

  it('keeps the cache on a pure pan and a fill-only edit', () => {
    const graph = createStandaloneSceneGraph();
    const id = addFrame(graph, 'F', { x: 0, y: 0, width: 300, height: 150 });
    let viewport = { x: 0, y: 0, scale: 1 };
    const producer = new ChromeProducer(
      makeContext({}, { graph, getViewport: () => viewport }),
    );
    producer.build(emptyDirty());
    graph.updateNode(id, { name: 'STALE' }); // only a re-run would surface this

    // Pure PAN (viewport flag set, scale unchanged) → labels are pan-invariant → cache holds.
    viewport = { x: -500, y: 200, scale: 1 };
    const pan: DirtyFlags = { ...emptyDirty(), isEmpty: false, viewport: true };
    expect(producer.build(pan).labels.map((l) => l.text)).toEqual(['F']);

    // FILL-only edit → not label-relevant (DENY-list) → cache holds.
    const fill: DirtyFlags = {
      ...emptyDirty(),
      isEmpty: false,
      nodes: new Set([id]),
      nodeTouches: new Map<string, Set<keyof NodeComponents>>([
        [id, new Set(['fills'])],
      ]),
    };
    expect(producer.build(fill).labels.map((l) => l.text)).toEqual(['F']);
  });

  it('rebuilds on a scale change, a transform touch, and a selection change', () => {
    const graph = createStandaloneSceneGraph();
    const id = addFrame(graph, 'F', { x: 0, y: 0, width: 300, height: 150 });
    let viewport = { x: 0, y: 0, scale: 1 };
    const producer = new ChromeProducer(
      makeContext({}, { graph, getViewport: () => viewport }),
    );
    producer.build(emptyDirty());

    // SCALE change (ellipsis + min-width gate + collision scale with zoom) → rebuild.
    graph.updateNode(id, { name: 'S' });
    viewport = { x: 0, y: 0, scale: 2 };
    expect(
      producer
        .build({ ...emptyDirty(), isEmpty: false, viewport: true })
        .labels.map((l) => l.text),
    ).toEqual(['S']);

    // TRANSFORM touch (move / resize) → rebuild.
    graph.updateNode(id, { name: 'T' });
    const move: DirtyFlags = {
      ...emptyDirty(),
      isEmpty: false,
      nodes: new Set([id]),
      nodeTouches: new Map<string, Set<keyof NodeComponents>>([
        [id, new Set(['transform'])],
      ]),
    };
    expect(producer.build(move).labels.map((l) => l.text)).toEqual(['T']);

    // SELECTION change (label color is selection-aware) → rebuild.
    graph.updateNode(id, { name: 'X' });
    expect(
      producer
        .build({ ...emptyDirty(), isEmpty: false, selection: true })
        .labels.map((l) => l.text),
    ).toEqual(['X']);

    // COMPONENT-marker touch (it recolors the label to the purple component color) →
    // rebuild. Defence-in-depth: in practice the marker co-bundles a structural change.
    graph.updateNode(id, { name: 'C' });
    const comp: DirtyFlags = {
      ...emptyDirty(),
      isEmpty: false,
      nodes: new Set([id]),
      nodeTouches: new Map<string, Set<keyof NodeComponents>>([
        [id, new Set(['componentVariant'])],
      ]),
    };
    expect(producer.build(comp).labels.map((l) => l.text)).toEqual(['C']);

    // INSTANCE-marker touch can add or remove the light-purple label role.
    graph.updateNode(id, { name: 'I' });
    const instance: DirtyFlags = {
      ...emptyDirty(),
      isEmpty: false,
      nodes: new Set([id]),
      nodeTouches: new Map<string, Set<keyof NodeComponents>>([
        [id, new Set(['instance'])],
      ]),
    };
    expect(producer.build(instance).labels.map((l) => l.text)).toEqual(['I']);
  });
});

/**
 * #1: `collectLayoutGridsChrome` is the SECOND O(scene) collector — it walks
 * `getAllNodes()` + a per-node `hasComponent('layoutGrids')` check. It used to
 * re-run on EVERY awake frame (a fixed O(scene) tax during any drag, even in a
 * doc with ZERO grids). The producer now caches it like the labels and recomputes
 * only on a grid-relevant `DirtyFlags` change.
 *
 * The cache is asserted BEHAVIOURALLY: a grid mutation that ISN'T signalled in
 * `dirty` stays STALE (proof the scene wasn't re-walked); the signalled mutation
 * rebuilds. Pan / zoom / fill-only edits keep the cache. Presence (a drag)
 * invalidates ONLY when the scene actually has grids — the grid-free-doc drag
 * (the headline case) never re-walks.
 */
function addGridFrame(
  graph: SceneGraph,
  transform: { x: number; y: number; width: number; height: number },
  grid: { count: number; size: number; gutter: number },
): string {
  const node = createTestNode('frame', {
    transform,
    layoutGrids: {
      grids: [
        {
          pattern: 'columns',
          visible: true,
          color: { r: 1, g: 0, b: 0, a: 0.2 },
          count: grid.count,
          size: grid.size,
          gutter: grid.gutter,
          margin: 0,
          alignment: 'min',
        },
      ],
    },
  });
  graph.addNode(node);
  return node.id;
}

describe('ChromeProducer — layout-grid caching (#1)', () => {
  it('reuses the cached bands until a grid-relevant change (STALE proof)', () => {
    const graph = createStandaloneSceneGraph();
    // count 1, size 40 → exactly ONE band.
    const id = addGridFrame(
      graph,
      { x: 0, y: 0, width: 200, height: 100 },
      { count: 1, size: 40, gutter: 0 },
    );
    const producer = new ChromeProducer(makeContext({}, { graph }));

    expect(producer.build(emptyDirty()).layoutGrids).toHaveLength(1);

    // Re-grid to TWO columns WITHOUT signalling: a re-walk would surface 2 bands;
    // the cache must hold at 1 (proof it did not re-walk the scene).
    graph.updateComponent(id, 'layoutGrids', {
      grids: [
        {
          pattern: 'columns',
          visible: true,
          color: { r: 1, g: 0, b: 0, a: 0.2 },
          count: 2,
          size: 40,
          gutter: 20,
          margin: 0,
          alignment: 'min',
        },
      ],
    });
    expect(producer.build(emptyDirty()).layoutGrids).toHaveLength(1);

    // Signal the grid change (a `layoutGrids` touch) → the walk re-runs → 2 bands.
    const gridEdit: DirtyFlags = {
      ...emptyDirty(),
      isEmpty: false,
      nodes: new Set([id]),
      nodeTouches: new Map<string, Set<keyof NodeComponents>>([
        [id, new Set(['layoutGrids'])],
      ]),
    };
    expect(producer.build(gridEdit).layoutGrids).toHaveLength(2);
  });

  it('keeps the cache on a pure pan/zoom and a fill-only edit (grids are pan/zoom-invariant)', () => {
    const graph = createStandaloneSceneGraph();
    const id = addGridFrame(
      graph,
      { x: 0, y: 0, width: 200, height: 100 },
      { count: 1, size: 40, gutter: 0 },
    );
    let viewport = { x: 0, y: 0, scale: 1 };
    const producer = new ChromeProducer(
      makeContext({}, { graph, getViewport: () => viewport }),
    );
    producer.build(emptyDirty());

    // Re-grid to 2 columns; only a re-walk would surface it.
    graph.updateComponent(id, 'layoutGrids', {
      grids: [
        {
          pattern: 'columns',
          visible: true,
          color: { r: 1, g: 0, b: 0, a: 0.2 },
          count: 2,
          size: 40,
          gutter: 20,
          margin: 0,
          alignment: 'min',
        },
      ],
    });

    // Pure PAN (viewport flag, scale unchanged) → grids are pan-invariant world rects → cache holds.
    viewport = { x: -500, y: 200, scale: 1 };
    expect(
      producer.build({ ...emptyDirty(), isEmpty: false, viewport: true })
        .layoutGrids,
    ).toHaveLength(1);

    // ZOOM (scale change) → grids carry NO scale-dependent layout (unlike labels) → cache holds.
    viewport = { x: -500, y: 200, scale: 2.5 };
    expect(
      producer.build({ ...emptyDirty(), isEmpty: false, viewport: true })
        .layoutGrids,
    ).toHaveLength(1);

    // FILL-only edit → not grid-relevant (DENY-list) → cache holds.
    const fill: DirtyFlags = {
      ...emptyDirty(),
      isEmpty: false,
      nodes: new Set([id]),
      nodeTouches: new Map<string, Set<keyof NodeComponents>>([
        [id, new Set(['fills'])],
      ]),
    };
    expect(producer.build(fill).layoutGrids).toHaveLength(1);
  });

  it('rebuilds on a transform touch (the world box the bands ride)', () => {
    const graph = createStandaloneSceneGraph();
    const id = addGridFrame(
      graph,
      { x: 0, y: 0, width: 200, height: 100 },
      { count: 1, size: 40, gutter: 0 },
    );
    const producer = new ChromeProducer(makeContext({}, { graph }));
    expect(producer.build(emptyDirty()).layoutGrids[0]).toMatchObject({ x: 0 });

    // Move the frame; a TRANSFORM touch is grid-relevant → the band's world x shifts.
    graph.updateComponent(id, 'transform', { x: 300 });
    const move: DirtyFlags = {
      ...emptyDirty(),
      isEmpty: false,
      nodes: new Set([id]),
      nodeTouches: new Map<string, Set<keyof NodeComponents>>([
        [id, new Set(['transform'])],
      ]),
    };
    expect(producer.build(move).layoutGrids[0]).toMatchObject({ x: 300 });
  });

  it('does NOT re-invoke the grid collector on a presence-only frame when the doc has ZERO grids (headline case)', () => {
    // A grid-free scene: an ordinary frame, no layoutGrids anywhere. (Spy on the
    // grid collector directly — the container-label collector ALSO walks
    // getAllNodes and DOES rebuild on presence, so a getAllNodes count conflates
    // the two; the spy isolates the grid walk. `vi.spyOn` keeps the real impl so
    // the cache still populates from a real result.)
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'plain', { x: 0, y: 0, width: 200, height: 100 });

    const spy = vi.spyOn(layoutGridsChromeModule, 'collectLayoutGridsChrome');
    const producer = new ChromeProducer(makeContext({}, { graph }));
    producer.build(emptyDirty()); // first build populates the cache (one walk)
    expect(spy).toHaveBeenCalledTimes(1);

    // A drag ticks presence every frame with an otherwise-empty dirty. With zero
    // grids emitted, presence must NOT invalidate the grid cache → no re-walk.
    for (let i = 0; i < 5; i++) {
      producer.build({ ...emptyDirty(), isEmpty: false, presence: true });
    }
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  it('DOES re-invoke the grid collector on a presence frame when the scene has grids (bands follow a drag)', () => {
    const graph = createStandaloneSceneGraph();
    addGridFrame(
      graph,
      { x: 0, y: 0, width: 200, height: 100 },
      { count: 1, size: 40, gutter: 0 },
    );

    const spy = vi.spyOn(layoutGridsChromeModule, 'collectLayoutGridsChrome');
    const producer = new ChromeProducer(makeContext({}, { graph }));
    producer.build(emptyDirty());
    expect(spy).toHaveBeenCalledTimes(1);

    // Grids present → a presence tick invalidates so the bands can follow the drag.
    producer.build({ ...emptyDirty(), isEmpty: false, presence: true });
    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });
});
