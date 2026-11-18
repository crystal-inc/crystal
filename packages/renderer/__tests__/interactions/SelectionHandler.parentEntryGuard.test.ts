import { canvasStateFixture } from '../_canvasStateFixture';
/**
 * SelectionHandler — the parent-coverage entry guard.
 *
 * Selected containers stay closed until a completed double-click enters one
 * direct child. Ancestors of a selected child expose its siblings. With no
 * selection the initial pointing rules remain, including coincident-box entry.
 * Text/path entry is distinct from editing; drags and cancellation never enter.
 * Concrete and logical instance layers share the same gesture settlement.
 */
import { describe, it, expect, vi } from 'vitest';
import { isApplePlatformUA } from '@repo/shared';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
  createTestSceneGraphsByPage,
} from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import {
  DEFAULT_FLEX_LAYOUT,
  DEFAULT_FLEX_ITEM_LAYOUT,
} from '@repo/engine/layout';
import { materializeSceneGeometry } from '../../src/systems/SceneGeometryProjection';
import {
  SpatialIndex,
  WorldTransformCache,
  getWorldTransform,
} from '@repo/engine/geometry';
import {
  componentLayerId,
  LocalScene,
  nodeSceneTarget,
  sceneTargetKey,
  type SceneGraph,
  type SceneTarget,
} from '@repo/engine/scene';
import type { GesturePresence } from '../../src/core/PresenceProvider';
import type { CanvasStateProvider } from '../../src/types';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { SelectionHandler } from '../../src/interactions/handlers/SelectionHandler';
import { reconcileSpatialIndex } from '../../src/systems/SpatialIndexSystem';
import { InteractionTaskScope } from '../../src/interactions/InteractionTaskScope';
import { nodeIdsFromTargets, targetSelection } from '../_sceneSelection';

/**
 * Four independent islands, far enough apart that no press can reach two of
 * them, and every container sized so its coverage is unambiguous.
 *
 * ```
 *   frame   (0,0) 200²        loose   (400,0) 200²      textFrame (800,0) 200²
 *    └ full (0,0) 200²  1.00   └ small (50,50) 100²  0.25  └ label (0,0) 200²  1.00
 *
 *   group   (0,400) 200²      outer   (400,400) 200²
 *    └ grouped     1.00        └ middle  1.00
 *                                 └ inner 1.00
 * ```
 */
const PRESS = {
  full: { x: 100, y: 100 },
  small: { x: 500, y: 100 },
  label: { x: 900, y: 100 },
  grouped: { x: 100, y: 500 },
  inner: { x: 500, y: 500 },
  /** Instance at (800,400) 200²: its centre lies over the covering layer only. */
  instanceCover: { x: 900, y: 500 },
  /** …and its top-left corner over the small badge layer painted above. */
  instanceBadge: { x: 830, y: 430 },
  /** 200×198 in a 200² parent — two units of rim, well past the slack. */
  shortChild: { x: 100, y: 900 },
  /** 240² overhanging a 200² parent — covers it, but is not the same box. */
  overChild: { x: 500, y: 900 },
  /** A full-size PATH child, which spends its own second click. */
  pathChild: { x: 900, y: 900 },
  /** A small child painted over a full-size sibling… */
  front: { x: 40, y: 1240 },
  /** …and that full-size sibling itself, where the small one does not reach. */
  back: { x: 100, y: 1300 },
  /** The component SOURCE: a covering layer inside the Default variant. */
  variantCover: { x: 2120, y: 2120 },
  /** A single-variant set, whose auto-fit padding is 0 — so set box == variant box. */
  soloVariant: { x: 1500, y: 100 },
} as const;

/** A three-vertex open path, enough to make the node carry `path` semantics. */
const PATH_GEOMETRY = {
  subPaths: [
    {
      vertices: [
        { x: 0, y: 0, handleIn: null, handleOut: null, vertexType: 'straight' },
        {
          x: 200,
          y: 100,
          handleIn: null,
          handleOut: null,
          vertexType: 'straight',
        },
        {
          x: 0,
          y: 200,
          handleIn: null,
          handleOut: null,
          vertexType: 'straight',
        },
      ],
      closed: false,
    },
  ],
  fillRule: 'nonzero',
} as const;

function makeProvider(
  graph: SceneGraph,
  selectedIds: Set<string>,
  selectedTargets: SceneTarget[],
  scale: number,
): CanvasStateProvider {
  // A logical instance layer is a selection this fixture must be able to hold
  // and report back, so the selection is kept as targets and the node-id view
  // is derived from it — not the other way round.
  const setSelection = (targets: readonly SceneTarget[]) => {
    selectedTargets.splice(0, selectedTargets.length, ...targets);
    selectedIds.clear();
    for (const id of nodeIdsFromTargets([...targets])) selectedIds.add(id);
  };
  const without = (target: SceneTarget) =>
    selectedTargets.filter(
      (held) => sceneTargetKey(held) !== sceneTargetKey(target),
    );
  return canvasStateFixture({
    getScene: () => ({
      nodes: graph.getAllNodes(),
      rootIds: graph.getRootIds(),
    }),
    isEditable: () => true,
    getGraph: () => graph,
    getComponentIndex: () => createTestComponentIndex(graph, 'page-1'),
    getSelection: () => targetSelection(selectedTargets),
    getViewport: () => ({ x: 0, y: 0, scale }),
    getActiveTool: () => ({ activeTool: 'move', activeSubTool: 'move' }),
    getTheme: () => ({
      theme: 'light',
      dotColor: 0,
      background: 0,
      primaryColor: 0x0066ff,
      selectionColor: 0x0066ff,
      backgroundPattern: 'dots',
      canvasColor: '#fff',
    }),
    getPages: () => [{ id: 'page-1', name: 'Page 1' }],
    getActivePageId: () => 'page-1',
    addNode: (n, p) => graph.addNode(n, p),
    removeNode: (id) => graph.removeNode(id),
    moveNode: (id, p, i) => graph.moveNode(id, p, i),
    reorderChildren: (p, o) => graph.reorderChildren(p, o),
    updateNode: (id, partial) => graph.updateNode(id, partial),
    updateComponent: (id, k, partial) => graph.updateComponent(id, k, partial),
    updateCollectionItem: (id, c, i, partial) =>
      graph.updateCollectionItem(id, c, i, partial),
    insertCollectionItem: (id, c, item, i) =>
      graph.insertCollectionItem(id, c, item, i),
    removeCollectionItem: (id, c, i) => graph.removeCollectionItem(id, c, i),
    commit: (_label, fn) => {
      graph.batchUpdate(() =>
        fn(graph, createTestSceneGraphsByPage(graph, 'page-1')),
      );
      return Promise.resolve();
    },
    commitEphemeral: (fn) => fn(),
    select: vi.fn((targets) => setSelection(targets)),
    deselect: vi.fn((target) => setSelection(without(target))),
    toggleSelect: vi.fn((target) => {
      const remaining = without(target);
      setSelection(
        remaining.length === selectedTargets.length
          ? [...selectedTargets, target]
          : remaining,
      );
    }),
    clearSelection: vi.fn(() => setSelection([])),
    createInstance: vi.fn(() => null),
    getEditingState: () => ({
      nodeId: null,
      cursorPos: 0,
      selectionStart: null,
      selectionEnd: null,
      cursorVisible: true,
    }),
  });
}

interface Setup {
  graph: SceneGraph;
  handler: SelectionHandler;
  state: CanvasStateProvider;
  selectedIds: Set<string>;
  selectedTargets: SceneTarget[];
  canvas: HTMLCanvasElement;
  ctx: SharedEngineContext;
}

/**
 * Zoom separates the drag threshold (world units) from the snap band (screen
 * px), so a sub-threshold nudge can be a real write. See {@link pressAt}.
 */
function setup(
  initialSelection: string[] = [],
  scale = 1,
  nestedParents: readonly string[] = [],
): Setup {
  const graph = createStandaloneSceneGraph();
  const add = (
    id: string,
    type: 'frame' | 'rect' | 'group' | 'text' | 'path',
    transform: { x: number; y: number; width: number; height: number },
    parentId: string | null = null,
    components: Record<string, unknown> = {},
  ) => {
    graph.addNode(
      {
        ...createNode(type, {
          transform: { ...transform, rotation: 0 },
          ...components,
        }),
        id,
      },
      parentId,
    );
  };

  add('frame', 'frame', { x: 0, y: 0, width: 200, height: 200 });
  add('full', 'rect', { x: 0, y: 0, width: 200, height: 200 }, 'frame');

  add('loose', 'frame', { x: 400, y: 0, width: 200, height: 200 });
  add('small', 'rect', { x: 50, y: 50, width: 100, height: 100 }, 'loose');

  add('textFrame', 'frame', { x: 800, y: 0, width: 200, height: 200 });
  add('label', 'text', { x: 0, y: 0, width: 200, height: 200 }, 'textFrame');

  add('group', 'group', { x: 0, y: 400, width: 200, height: 200 });
  add('grouped', 'rect', { x: 0, y: 0, width: 200, height: 200 }, 'group');

  add('outer', 'frame', { x: 400, y: 400, width: 200, height: 200 });
  add('middle', 'frame', { x: 0, y: 0, width: 200, height: 200 }, 'outer');
  add('inner', 'rect', { x: 0, y: 0, width: 200, height: 200 }, 'middle');

  // The two ways of ALMOST being your parent's box, neither of which counts.
  // `shortChild` leaves a two-unit rim; `overChild` swallows its parent whole.
  add('short', 'frame', { x: 0, y: 800, width: 200, height: 200 });
  add('shortChild', 'rect', { x: 0, y: 0, width: 200, height: 198 }, 'short');
  add('over', 'frame', { x: 400, y: 800, width: 200, height: 200 });
  add('overChild', 'rect', { x: -20, y: -20, width: 240, height: 240 }, 'over');

  add('pathFrame', 'frame', { x: 800, y: 800, width: 200, height: 200 });
  add(
    'pathChild',
    'path',
    { x: 0, y: 0, width: 200, height: 200 },
    'pathFrame',
    { path: PATH_GEOMETRY },
  );

  // `front` is added after `back`, so it paints above it: the hit path reaches
  // the SMALL child, and the guard must evaluate that one and nothing else.
  add('stack', 'frame', { x: 0, y: 1200, width: 200, height: 200 });
  add('back', 'rect', { x: 0, y: 0, width: 200, height: 200 }, 'stack');
  add('front', 'rect', { x: 20, y: 20, width: 40, height: 40 }, 'stack');

  // A component source parked far off-canvas plus one instance of it. `cover`
  // fills the variant, so BOTH the variant's own child and the instance's
  // LOGICAL child cover their parent exactly as `full` covers `frame` — the
  // same guard, reached through a concrete node and an instance-layer target.
  add('set', 'frame', { x: 2000, y: 2000, width: 240, height: 240 }, null, {
    componentSet: { defaultVariantId: 'variant', variantAxes: [] },
  });
  add('variant', 'frame', { x: 20, y: 20, width: 200, height: 200 }, 'set', {
    componentVariant: { coordinates: {} },
  });
  add('cover', 'rect', { x: 0, y: 0, width: 200, height: 200 }, 'variant', {
    componentLayer: { id: componentLayerId('cover') },
  });
  add('badge', 'rect', { x: 10, y: 10, width: 40, height: 40 }, 'variant', {
    componentLayer: { id: componentLayerId('badge') },
  });
  add('instance', 'frame', { x: 800, y: 400, width: 200, height: 200 }, null, {
    instance: { componentSetId: 'set', variantId: 'variant' },
    instanceOverrides: { properties: [] },
  });

  // A set with ONE variant auto-fits with ZERO padding, so its box IS the
  // variant's box. That makes the pair coincide without the variant covering
  // anything the user could otherwise click — the set is not clickable at all.
  add('soloSet', 'frame', { x: 1400, y: 0, width: 200, height: 200 }, null, {
    componentSet: { defaultVariantId: 'soloVariant', variantAxes: [] },
  });
  add(
    'soloVariant',
    'frame',
    { x: 0, y: 0, width: 200, height: 200 },
    'soloSet',
    {
      componentVariant: { coordinates: {} },
    },
  );

  for (const id of nestedParents) {
    const wrapperId = `workspace-${id}`;
    add(wrapperId, 'frame', { x: 0, y: 0, width: 4000, height: 4000 });
    graph.moveNode(id, wrapperId);
  }

  const selectedIds = new Set<string>(initialSelection);
  const selectedTargets: SceneTarget[] = initialSelection.map(nodeSceneTarget);
  const state = makeProvider(graph, selectedIds, selectedTargets, scale);

  const spatialIndex = new SpatialIndex();
  reconcileSpatialIndex(graph, spatialIndex, new Set(['__all__']));

  let localPresence: GesturePresence | null = null;
  const canvas = document.createElement('canvas');
  canvas.getBoundingClientRect = () =>
    ({
      left: 0,
      top: 0,
      right: 1200,
      bottom: 800,
      width: 1200,
      height: 800,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;

  const ctx = {
    app: {} as unknown,
    canvas,
    layers: {
      background: {},
      content: {},
      ui: { addChild: vi.fn() },
    } as unknown,
    state,
    presence: {
      getLocalPresence: () => localPresence,
      setLocalPresence: (next: GesturePresence | null) => {
        localPresence = next;
      },
      getRemotePresences: () => new Map(),
      subscribe: () => () => {},
      setLocalKey: () => {},
      setSharedKey: () => {},
      getKeyedPresences: () => new Map(),
      subscribeKeyed: () => () => {},
    },
    keyboard: {
      onKeydown: vi.fn(() => () => {}),
      onKeyup: vi.fn(() => () => {}),
    } as unknown,
    dirtyTracker: { flush: vi.fn(), markAll: vi.fn(), markNode: vi.fn() },
    getPlugin: () => undefined,
    requestRender: vi.fn(),
    textEditing: null,
    worldTransformCache: new WorldTransformCache(),
    spatialIndex,
    localScene: new LocalScene(graph),
    interactionTasks: new InteractionTaskScope(),
  } as unknown as SharedEngineContext;

  const handler = new SelectionHandler();
  handler.init(ctx);
  return { graph, handler, state, selectedIds, selectedTargets, canvas, ctx };
}

function instanceLayer(...path: string[]): SceneTarget {
  return {
    kind: 'instance-layer',
    instanceId: 'instance',
    layerPath: path.map(componentLayerId),
  };
}

interface Keys {
  shiftKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
}

/** The deep-select modifier: Cmd on Apple, Ctrl elsewhere. */
function primaryModifierEvent(): Keys {
  return isApplePlatformUA(navigator.userAgent)
    ? { metaKey: true }
    : { ctrlKey: true };
}

function pointerEvent(
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
  opts: { clientX: number; clientY: number } & Keys,
): PointerEvent {
  return new PointerEvent(type, {
    clientX: opts.clientX,
    clientY: opts.clientY,
    shiftKey: opts.shiftKey ?? false,
    altKey: opts.altKey ?? false,
    metaKey: opts.metaKey ?? false,
    ctrlKey: opts.ctrlKey ?? false,
    button: 0,
    pointerId: 1,
    bubbles: true,
  });
}

/** The client point over a world `PRESS` point, with the viewport at the origin. */
function pressAt(
  point: { readonly x: number; readonly y: number },
  scale: number,
): { readonly x: number; readonly y: number } {
  return { x: point.x * scale, y: point.y * scale };
}

/** Press and release at one point without moving — a completed CLICK. */
async function click(
  s: Setup,
  point: { readonly x: number; readonly y: number },
  opts: Keys = {},
): Promise<void> {
  const at = { clientX: point.x, clientY: point.y, ...opts };
  s.handler.onPointerDown(pointerEvent('pointerdown', at), s.canvas);
  await s.handler.onPointerUp(pointerEvent('pointerup', at), s.canvas);
}

/**
 * Press, travel well past MIN_DRAG_THRESHOLD, release — a completed DRAG, with
 * a short lead-in move first, as a real pointer emits.
 */
async function drag(
  s: Setup,
  from: { readonly x: number; readonly y: number },
  by: { readonly x: number; readonly y: number },
  opts: Keys = {},
): Promise<void> {
  const to = { clientX: from.x + by.x, clientY: from.y + by.y, ...opts };
  const via = {
    clientX: from.x + Math.sign(by.x) * 2,
    clientY: from.y + Math.sign(by.y) * 2,
    ...opts,
  };
  s.handler.onPointerDown(
    pointerEvent('pointerdown', { clientX: from.x, clientY: from.y, ...opts }),
    s.canvas,
  );
  s.handler.onPointerMove(pointerEvent('pointermove', via), s.canvas);
  s.handler.onPointerMove(pointerEvent('pointermove', to), s.canvas);
  await s.handler.onPointerUp(pointerEvent('pointerup', to), s.canvas);
}

/** Ids present in the graph, so a gesture's additions can be named exactly. */
function nodeIds(s: Setup): Set<string> {
  return new Set(s.graph.getAllNodes().keys());
}

function idsAddedSince(s: Setup, before: ReadonlySet<string>): string[] {
  return [...s.graph.getAllNodes().keys()].filter((id) => !before.has(id));
}

/** Press and abandon the stream — no release the selection may settle on. */
function pressThenCancel(
  s: Setup,
  point: { readonly x: number; readonly y: number },
): void | Promise<void> {
  const at = { clientX: point.x, clientY: point.y };
  s.handler.onPointerDown(pointerEvent('pointerdown', at), s.canvas);
  return s.handler.onPointerUp(pointerEvent('pointercancel', at), s.canvas);
}

function transformOf(s: Setup, id: string) {
  return s.graph.getNode(id)!.components.transform;
}

describe('SelectionHandler — guarded entry into a parent-covering child', () => {
  it.each([1, 0.31])(
    'enters nested Auto Layout over an image with a projected ancestor at zoom %s',
    async (scale) => {
      const s = setup([], scale);
      const layout = {
        ...DEFAULT_FLEX_LAYOUT,
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
      } as const;
      for (const [id, parentId, x, y, width, height] of [
        ['landing', null, 4000.25, 1000.125, 1440, 2200],
        ['hero', 'landing', 0, 102, 1440, 841],
        ['headline-photo', 'hero', 500, 64, 876, 713],
      ] as const) {
        s.graph.addNode(
          {
            ...createNode('frame', {
              transform: { x, y, width, height, rotation: 0 },
              children: { clipContent: true, flexLayout: layout },
            }),
            id,
          },
          parentId,
        );
      }
      s.graph.addNode(
        {
          ...createNode('image', {
            transform: { x: 0, y: 280, width: 876, height: 420, rotation: 0 },
          }),
          id: 'photo',
        },
        'headline-photo',
      );
      s.graph.updateComponent('landing', 'transform', { width: 1440.25 });
      for (const id of ['hero', 'headline-photo', 'photo']) {
        s.graph.updateComponent(id, 'layoutChild', {
          ...DEFAULT_FLEX_ITEM_LAYOUT,
          sizing: { horizontal: 'fill', vertical: 'fixed' },
        });
      }
      materializeSceneGeometry(s.graph, ['landing']);
      reconcileSpatialIndex(s.graph, s.ctx.spatialIndex, new Set(['__all__']));
      const preview = s.ctx.localScene.forOwner(Symbol('external-layout'));
      preview.overrideNode('landing', { transform: { x: 4050.25 } });
      try {
        s.state.select([nodeSceneTarget('hero')]);
        const photo = getWorldTransform(s.graph, 'photo');
        const extent = s.graph.getNode('photo')!.components.transform;
        const point = pressAt(
          {
            x: photo.x + extent.width / 2 + 50,
            y: photo.y + extent.height / 2,
          },
          scale,
        );
        await click(s, point);
        expect(s.selectedIds).toEqual(new Set(['hero']));
        await click(s, point);
        expect(s.selectedIds).toEqual(new Set(['headline-photo']));
        await click(s, point);
        expect(s.selectedIds).toEqual(new Set(['headline-photo']));
        await click(s, point);
        expect(s.selectedIds).toEqual(new Set(['photo']));
      } finally {
        s.handler.destroy();
        preview.clear();
      }
    },
  );

  it('keeps a selected nested frame closed, enters a smaller child only after the second release, and closes again on parent selection', async () => {
    const s = setup(['loose'], 1, ['loose']);
    const at = { clientX: PRESS.small.x, clientY: PRESS.small.y };
    s.handler.onPointerMove(pointerEvent('pointermove', at), s.canvas);
    expect(s.state.setHovered).toHaveBeenLastCalledWith(
      nodeSceneTarget('loose'),
    );
    await click(s, PRESS.small);
    expect(s.selectedIds).toEqual(new Set(['loose']));
    s.handler.onPointerDown(pointerEvent('pointerdown', at), s.canvas);
    expect(s.selectedIds).toEqual(new Set(['loose']));
    await s.handler.onPointerUp(pointerEvent('pointerup', at), s.canvas);
    expect(s.selectedIds).toEqual(new Set(['small']));
    s.state.select([nodeSceneTarget('loose')]);
    s.handler.onPointerMove(pointerEvent('pointermove', at), s.canvas);
    expect(s.state.setHovered).toHaveBeenLastCalledWith(
      nodeSceneTarget('loose'),
    );
  });

  it.each([
    { parent: 'textFrame', child: 'label', point: PRESS.label, mode: 'text' },
    {
      parent: 'pathFrame',
      child: 'pathChild',
      point: PRESS.pathChild,
      mode: 'contour',
    },
  ])(
    'enters $mode children before a separate double-click edits them',
    async ({ parent, child, point, mode }) => {
      const s = setup([parent], 1, [parent]);
      const enterEditing = vi.fn();
      s.ctx.textEditing = {
        enterEditing,
        exitEditing: vi.fn(),
        destroy: vi.fn(),
      };
      await click(s, point);
      expect(s.selectedIds).toEqual(new Set([parent]));
      await click(s, point);
      expect(s.selectedIds).toEqual(new Set([child]));
      expect(enterEditing).not.toHaveBeenCalled();
      expect(s.state.setEditingPathId).not.toHaveBeenCalled();
      await click(s, point);
      await click(s, point);
      if (mode === 'text') expect(enterEditing).toHaveBeenCalledWith(child);
      else expect(s.state.setEditingPathId).toHaveBeenCalledWith(child);
    },
  );

  it('does not enter a smaller child when the second press is cancelled or becomes a drag', async () => {
    const s = setup(['loose'], 1, ['loose']);
    await click(s, PRESS.small);
    await pressThenCancel(s, PRESS.small);
    expect(s.selectedIds).toEqual(new Set(['loose']));
    await drag(s, PRESS.small, { x: 30, y: 20 });
    expect(s.selectedIds).toEqual(new Set(['loose']));
    expect(transformOf(s, 'loose')).toMatchObject({ x: 430, y: 20 });
    expect(transformOf(s, 'small')).toMatchObject({ x: 50, y: 50 });
  });

  it.each(['click', 'cancel', 'drag'] as const)(
    'settles a quick follow-up on multiselected text as a %s',
    async (outcome) => {
      const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
      const s = setup(['loose']);
      const enterEditing = vi.fn();
      s.ctx.textEditing = {
        enterEditing,
        exitEditing: vi.fn(),
        destroy: vi.fn(),
      };
      try {
        await click(s, PRESS.label, { shiftKey: true });
        expect(s.selectedIds).toEqual(new Set(['loose', 'label']));

        if (outcome === 'drag') {
          await drag(s, PRESS.label, { x: -230, y: 37 });
        } else {
          const at = { clientX: PRESS.label.x, clientY: PRESS.label.y };
          s.handler.onPointerDown(pointerEvent('pointerdown', at), s.canvas);
          expect(enterEditing).not.toHaveBeenCalled();
          expect(s.selectedIds).toEqual(new Set(['loose', 'label']));
          const release = outcome === 'click' ? 'pointerup' : 'pointercancel';
          await s.handler.onPointerUp(pointerEvent(release, at), s.canvas);
        }

        if (outcome === 'click') {
          expect(enterEditing).toHaveBeenCalledExactlyOnceWith('label');
          expect(s.selectedIds).toEqual(new Set(['label']));
        } else {
          expect(enterEditing).not.toHaveBeenCalled();
          expect(s.selectedIds).toEqual(new Set(['loose', 'label']));
        }
        if (outcome === 'drag') {
          expect(transformOf(s, 'loose')).toMatchObject({ x: 170, y: 37 });
        } else {
          expect(transformOf(s, 'loose')).toMatchObject({ x: 400, y: 0 });
        }
      } finally {
        clock.mockRestore();
        s.handler.destroy();
      }
    },
  );

  it.each([
    { reason: 'pointer-cancel', retryAt: 1250, edits: true },
    { reason: 'lost-capture', retryAt: 1250, edits: true },
    { reason: 'pointer-cancel', retryAt: 1350, edits: false },
  ] as const)(
    'keeps the original double-click window after $reason and retry at $retryAt',
    async ({ reason, retryAt, edits }) => {
      const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
      const s = setup(['loose']);
      const enterEditing = vi.fn();
      s.ctx.textEditing = {
        enterEditing,
        exitEditing: vi.fn(),
        destroy: vi.fn(),
      };
      const at = { clientX: PRESS.label.x, clientY: PRESS.label.y };
      try {
        await click(s, PRESS.label, { shiftKey: true });
        clock.mockReturnValue(1175);
        s.handler.onPointerDown(pointerEvent('pointerdown', at), s.canvas);
        await s.handler.onCancel(
          reason,
          pointerEvent('pointercancel', at),
          s.canvas,
        );
        expect(s.selectedIds).toEqual(new Set(['loose', 'label']));
        expect(enterEditing).not.toHaveBeenCalled();

        clock.mockReturnValue(retryAt);
        await click(s, PRESS.label);
        if (edits) expect(enterEditing).toHaveBeenCalledExactlyOnceWith('label');
        else expect(enterEditing).not.toHaveBeenCalled();
        expect(s.selectedIds).toEqual(new Set(['label']));
        expect(transformOf(s, 'loose')).toMatchObject({ x: 400, y: 0 });
      } finally {
        clock.mockRestore();
        s.handler.destroy();
      }
    },
  );

  it('selects the parent frame on the first click over a full-size child', async () => {
    const s = setup();

    await click(s, PRESS.full);

    expect(s.selectedIds).toEqual(new Set(['frame']));
  });

  it('enters the child on the completed second click', async () => {
    const s = setup();

    await click(s, PRESS.full);
    expect(s.selectedIds).toEqual(new Set(['frame']));

    await click(s, PRESS.full);
    expect(s.selectedIds).toEqual(new Set(['full']));
  });

  it.each([false, true])(
    'reaches a full-size child of a selected root (Auto Layout: %s)',
    async (autoLayout) => {
      const s = setup(['frame']);
      if (autoLayout) {
        s.graph.updateComponent('frame', 'children', {
          flexLayout: { ...DEFAULT_FLEX_LAYOUT },
        });
      }
      await click(s, PRESS.full);
      expect(s.selectedIds).toEqual(new Set(['full']));
    },
  );

  it('enters the child when the second press nudged too little to be a drag', async () => {
    // At 2000%, a 10px nudge is half a world unit — under the per-axis world
    // floor, so it moves nothing and is still the second click.
    const s = setup([], 20);

    await click(s, pressAt(PRESS.full, 20));
    expect(s.selectedIds).toEqual(new Set(['frame']));

    const at = pressAt(PRESS.full, 20);
    const nudged = { x: at.x + 10, y: at.y };
    s.handler.onPointerDown(
      pointerEvent('pointerdown', { clientX: at.x, clientY: at.y }),
      s.canvas,
    );
    s.handler.onPointerMove(
      pointerEvent('pointermove', { clientX: nudged.x, clientY: nudged.y }),
      s.canvas,
    );
    await s.handler.onPointerUp(
      pointerEvent('pointerup', { clientX: nudged.x, clientY: nudged.y }),
      s.canvas,
    );

    expect(transformOf(s, 'frame').x).toBe(0);
    expect(s.selectedIds).toEqual(new Set(['full']));
  });

  it('leaves a child below the threshold selectable with one click', async () => {
    const s = setup();

    await click(s, PRESS.small);

    expect(s.selectedIds).toEqual(new Set(['small']));
  });

  // IMPORTANT: unrelated selection must not change hover or single-click
  // entry. Keep the same expected target for empty, single and multi-selection.
  it.each(
    [[], ['loose'], ['small', 'loose']].map((selected) => ({ selected })),
  )(
    'keeps coincident parent entry independent of unrelated selection $selected',
    async ({ selected }) => {
      const s = setup(selected);
      s.handler.onPointerMove(
        pointerEvent('pointermove', {
          clientX: PRESS.full.x,
          clientY: PRESS.full.y,
        }),
        s.canvas,
      );
      expect
        .soft(s.state.setHovered)
        .toHaveBeenLastCalledWith(nodeSceneTarget('frame'));
      await click(s, PRESS.full);
      expect(s.selectedIds).toEqual(new Set(['frame']));
    },
  );

  it('keeps an entered sibling reachable in a mixed selection', async () => {
    const s = setup(['front', 'loose']);
    await click(s, PRESS.back);
    expect(s.selectedIds).toEqual(new Set(['back']));
  });
});

describe('SelectionHandler — guarded entry, modifiers and containers', () => {
  it('Option-click follows the ordinary guarded click result', async () => {
    // A press that never becomes a drag is a plain click: it lands on the parent.
    const s = setup();

    await click(s, PRESS.full, { altKey: true });

    expect(s.selectedIds).toEqual(new Set(['frame']));
  });

  it('leaves no copy behind when an Option press never becomes a drag', async () => {
    const s = setup();
    const before = nodeIds(s);

    await click(s, PRESS.full, { altKey: true });

    expect(idsAddedSince(s, before)).toEqual([]);
  });

  it('Cmd/Ctrl-click selects the deepest raw target', async () => {
    // The primary modifier bypasses the guard and takes the literal hit.
    const s = setup();

    await click(s, PRESS.full, primaryModifierEvent());

    expect(s.state.select).toHaveBeenCalledWith(
      [nodeSceneTarget('full')],
      'preview',
    );
    expect(s.selectedIds).toEqual(new Set(['full']));
  });

  it('Cmd/Ctrl drag without Option moves the deeply resolved target', async () => {
    // The modifier picks the element once, at the press, for click and drag alike.
    const s = setup();

    await drag(s, PRESS.full, { x: 40, y: 40 }, primaryModifierEvent());

    expect(transformOf(s, 'full')).toMatchObject({ x: 40, y: 40 });
    expect(transformOf(s, 'frame')).toMatchObject({ x: 0, y: 0 });
  });

  it('Cmd/Ctrl+Option drag duplicates the deeply resolved target', async () => {
    // Primary picks the child, Option makes it a Duplicate; the parent is not copied.
    const s = setup();
    const before = nodeIds(s);

    await drag(
      s,
      PRESS.full,
      { x: 40, y: 40 },
      {
        ...primaryModifierEvent(),
        altKey: true,
      },
    );

    const added = idsAddedSince(s, before);
    expect(added).toHaveLength(1);
    expect(s.graph.getNode(added[0]!)?.type).toBe('rect');
    // The source pair is untouched.
    expect(transformOf(s, 'full')).toMatchObject({ x: 0, y: 0 });
    expect(transformOf(s, 'frame')).toMatchObject({ x: 0, y: 0 });
  });

  it('toggles the guarded parent on Shift-click without drilling', async () => {
    const s = setup();

    await click(s, PRESS.full, { shiftKey: true });

    expect(s.state.toggleSelect).toHaveBeenCalledWith(
      nodeSceneTarget('frame'),
      'preview',
    );
    expect(s.selectedIds).toEqual(new Set(['frame']));
  });

  it('keeps a Shift press on the guarded parent when it follows a first click', async () => {
    const s = setup([], 1, ['frame']);
    await click(s, PRESS.full);
    expect(s.selectedIds).toEqual(new Set(['frame']));

    // Shift is a selection operation, never an entry: a second Shift press
    // inside the double-click window toggles the PARENT back off rather than
    // spending the pair the guard was holding.
    await click(s, PRESS.full, { shiftKey: true });

    expect(s.state.toggleSelect).toHaveBeenCalledWith(
      nodeSceneTarget('frame'),
      'preview',
    );
    expect(s.selectedIds).toEqual(new Set());
  });

  it('preserves the child after a primary-modifier bypass', async () => {
    const s = setup();

    // The bypass took the child outright. The next ordinary click is a FIRST
    // click again — the bypass is not half of a double-click.
    await click(s, PRESS.full, primaryModifierEvent());
    expect(s.selectedIds).toEqual(new Set(['full']));

    await click(s, PRESS.full);

    expect(s.selectedIds).toEqual(new Set(['full']));
  });

  it.each([
    ['full', PRESS.full],
    ['grouped', PRESS.grouped],
    ['inner', PRESS.inner],
    ['cover', PRESS.variantCover],
  ])(
    'preserves an already selected %s inside coincident ancestors',
    async (id, point) => {
      const s = setup([id]);
      await click(s, point);
      expect(s.selectedIds).toEqual(new Set([id]));
    },
  );

  it('drags the entered child rather than its coincident frame', async () => {
    const s = setup(['full']);
    await drag(s, PRESS.full, { x: 40, y: 40 });
    expect(s.selectedIds).toEqual(new Set(['full']));
    expect(transformOf(s, 'full')).toMatchObject({ x: 40, y: 40 });
    expect(transformOf(s, 'frame')).toMatchObject({ x: 0, y: 0 });
  });

  it('keeps an entered logical layer selected on its next ordinary click', async () => {
    const s = setup();
    await click(s, PRESS.instanceCover);
    await click(s, PRESS.instanceCover);
    expect(s.selectedTargets).toEqual([instanceLayer('cover')]);
    await click(s, PRESS.instanceCover);
    expect(s.selectedTargets).toEqual([instanceLayer('cover')]);
  });

  it('toggles an entered child with Shift even immediately after an ordinary click', async () => {
    const s = setup(['full']);
    await click(s, PRESS.full);
    await click(s, PRESS.full, { shiftKey: true });
    expect(s.selectedIds).toEqual(new Set());
  });

  it('guards a single-child group the same way, before and after it opens', async () => {
    const s = setup();

    await click(s, PRESS.grouped);
    expect(s.selectedIds).toEqual(new Set(['group']));

    await click(s, PRESS.grouped);
    expect(s.selectedIds).toEqual(new Set(['grouped']));
  });

  it('enters exactly one level per double-click in nested full-size containers', async () => {
    const s = setup();

    await click(s, PRESS.inner);
    expect(s.selectedIds).toEqual(new Set(['outer']));

    await click(s, PRESS.inner);
    expect(s.selectedIds).toEqual(new Set(['middle']));
  });

  it('leaves a full-size text child on its unguarded one-click behaviour', async () => {
    const s = setup();

    await click(s, PRESS.label);

    expect(s.selectedIds).toEqual(new Set(['label']));
  });

  it('leaves a full-size path child on its unguarded one-click behaviour', async () => {
    const s = setup();

    await click(s, PRESS.pathChild);

    expect(s.selectedIds).toEqual(new Set(['pathChild']));
  });

  it('leaves a child that only ALMOST fills its parent on one click', async () => {
    // A two-unit rim is still the parent's to grab, so the guard stays out of
    // the way — it is for the perfectly stacked pair and nothing else.
    const short = setup();
    await click(short, PRESS.shortChild);
    expect(short.selectedIds).toEqual(new Set(['shortChild']));
  });

  it('leaves a child that swallows its parent on one click', async () => {
    // It covers every pixel of the parent, which the old ratio rule counted as
    // full coverage. Covering is not being the same box: the overhang is the
    // child's own, and the parent is still reachable at its edge.
    const over = setup();
    await click(over, PRESS.overChild);
    expect(over.selectedIds).toEqual(new Set(['overChild']));
  });

  it('evaluates the hit child alone, not a full-size sibling behind it', async () => {
    const s = setup();

    // The small child is on top, so one click takes it — the full-size sibling
    // underneath is never consulted.
    await click(s, PRESS.front);
    expect(s.selectedIds).toEqual(new Set(['front']));

    // Once inside this parent, a full-size sibling is also one click away.
    await click(s, PRESS.back);
    expect(s.selectedIds).toEqual(new Set(['back']));

    // And where only the full-size sibling lies, the guard does apply.
    const behind = setup();
    await click(behind, PRESS.back);
    expect(behind.selectedIds).toEqual(new Set(['stack']));
  });

  it('reaches a variant directly through a selected organizational component set', async () => {
    const s = setup(['soloSet']);
    const at = { clientX: PRESS.soloVariant.x, clientY: PRESS.soloVariant.y };
    s.handler.onPointerMove(pointerEvent('pointermove', at), s.canvas);
    expect(s.state.setHovered).toHaveBeenLastCalledWith(
      nodeSceneTarget('soloVariant'),
    );
    await click(s, PRESS.soloVariant);
    expect(s.selectedIds).toEqual(new Set(['soloVariant']));
  });

  it('moves the selected coincident set when a press becomes a drag', async () => {
    const s = setup(['soloSet']);
    await drag(s, PRESS.soloVariant, { x: 40, y: 20 });
    expect(s.selectedIds).toEqual(new Set(['soloSet']));
    expect(transformOf(s, 'soloSet').x).toBe(1440);
    expect(transformOf(s, 'soloVariant').x).toBe(0);
  });

  it('keeps primary-modifier deep selection available inside the selected set', async () => {
    const s = setup(['soloSet']);
    await click(s, PRESS.soloVariant, primaryModifierEvent());
    expect(s.selectedIds).toEqual(new Set(['soloVariant']));
  });

  it('never hands a click to a component set, even when its only variant fills it', async () => {
    // A set with one variant fits it with zero padding, so the boxes coincide
    // and the coverage question says "guard". Inertness answers first: a set is
    // reachable by its name alone, so there is no click for the guard to hand
    // it — the variant keeps its own.
    const s = setup();

    await click(s, PRESS.soloVariant);

    expect(s.selectedIds).toEqual(new Set(['soloVariant']));
  });

  it('guards a covering layer inside a component variant', async () => {
    const s = setup();

    await click(s, PRESS.variantCover);
    expect(s.selectedIds).toEqual(new Set(['variant']));

    await click(s, PRESS.variantCover);
    expect(s.selectedIds).toEqual(new Set(['cover']));
  });
});

describe('SelectionHandler — the child is owed the second RELEASE, not the press', () => {
  it('still shows the parent selected between the second press and its release', async () => {
    const s = setup();
    await click(s, PRESS.full);

    s.handler.onPointerDown(
      pointerEvent('pointerdown', {
        clientX: PRESS.full.x,
        clientY: PRESS.full.y,
      }),
      s.canvas,
    );
    expect(s.selectedIds).toEqual(new Set(['frame']));

    await s.handler.onPointerUp(
      pointerEvent('pointerup', {
        clientX: PRESS.full.x,
        clientY: PRESS.full.y,
      }),
      s.canvas,
    );
    expect(s.selectedIds).toEqual(new Set(['full']));
  });

  it('still shows the instance root selected between the second press and its release', async () => {
    const s = setup();
    await click(s, PRESS.instanceCover);

    s.handler.onPointerDown(
      pointerEvent('pointerdown', {
        clientX: PRESS.instanceCover.x,
        clientY: PRESS.instanceCover.y,
      }),
      s.canvas,
    );
    expect(s.selectedTargets).toEqual([nodeSceneTarget('instance')]);

    await s.handler.onPointerUp(
      pointerEvent('pointerup', {
        clientX: PRESS.instanceCover.x,
        clientY: PRESS.instanceCover.y,
      }),
      s.canvas,
    );
    expect(s.selectedTargets).toEqual([instanceLayer('cover')]);
  });
});

describe('SelectionHandler — a guarded press that never completes as a click', () => {
  it('drags the parent, not the child, out of a guarded first press', async () => {
    const s = setup();

    await drag(s, PRESS.full, { x: 40, y: 40 });

    expect(s.selectedIds).toEqual(new Set(['frame']));
    // The parent moved and the child rode along inside it: a child that had
    // been dragged itself would show the offset on its OWN local transform.
    expect(transformOf(s, 'frame')).toMatchObject({ x: 40, y: 40 });
    expect(transformOf(s, 'full')).toMatchObject({ x: 0, y: 0 });
  });

  it('a selected parent grab ignores a hovered descendant', async () => {
    // The selected parent's box owns the press even over the child, which
    // rides along inside it.
    const s = setup(['frame']);

    await drag(s, PRESS.full, { x: 40, y: 40 });

    expect(transformOf(s, 'frame')).toMatchObject({ x: 40, y: 40 });
    expect(transformOf(s, 'full')).toMatchObject({ x: 0, y: 0 });
  });

  it('keeps the parent selected when the second press becomes a drag', async () => {
    const s = setup();
    await click(s, PRESS.full);

    await drag(s, PRESS.full, { x: 40, y: 40 });

    expect(s.selectedIds).toEqual(new Set(['frame']));
    expect(transformOf(s, 'frame')).toMatchObject({ x: 40, y: 40 });
    expect(transformOf(s, 'full')).toMatchObject({ x: 0, y: 0 });
  });

  it('does not enter the child when the second press is cancelled', async () => {
    const s = setup();
    await click(s, PRESS.full);

    await pressThenCancel(s, PRESS.full);

    expect(s.selectedIds).toEqual(new Set(['frame']));
  });

  it('does not enter a grouped child when the second press is cancelled', async () => {
    const s = setup();
    await click(s, PRESS.grouped);

    await pressThenCancel(s, PRESS.grouped);

    expect(s.selectedIds).toEqual(new Set(['group']));
  });

  it('keeps the entered child on subsequent ordinary clicks', async () => {
    const s = setup();
    await click(s, PRESS.full);
    expect(s.selectedIds).toEqual(new Set(['frame']));
    await click(s, PRESS.full);
    expect(s.selectedIds).toEqual(new Set(['full']));
    await click(s, PRESS.full);
    expect(s.selectedIds).toEqual(new Set(['full']));
    await click(s, PRESS.full);
    expect(s.selectedIds).toEqual(new Set(['full']));
  });

  it('re-arms the guard after an abandoned second press', async () => {
    const s = setup();
    await click(s, PRESS.full);
    await pressThenCancel(s, PRESS.full);

    await click(s, PRESS.full);

    expect(s.selectedIds).toEqual(new Set(['full']));
  });
});

describe('SelectionHandler — the deferred selection-box click obeys the guard', () => {
  it('keeps initial parent entry through an unrelated overlapping selection box', async () => {
    // The unrelated selection box covers the hit. Its deferred release must
    // retain the same initial parent entry as a press without selection.
    const s = setup(['loose', 'group']);

    await click(s, PRESS.full);

    expect(s.selectedIds).toEqual(new Set(['frame']));
  });

  it('enters the child on a second click settled through the same box', async () => {
    const s = setup(['loose', 'group']);

    await click(s, PRESS.full);
    await click(s, PRESS.full);

    expect(s.selectedIds).toEqual(new Set(['full']));
  });

  it('reaches a smaller child of a selected root frame through the selection box', async () => {
    const s = setup(['loose', 'group']);
    await click(s, PRESS.small);
    expect(s.selectedIds).toEqual(new Set(['small']));
  });
});

describe('SelectionHandler — the guard reaches logical instance layers', () => {
  it('keeps unrelated logical selection from opening a concrete root', async () => {
    const s = setup();
    await click(s, PRESS.instanceCover);
    await click(s, PRESS.instanceBadge);
    expect(s.selectedTargets).toEqual([instanceLayer('badge')]);

    await click(s, PRESS.full);
    expect(s.selectedTargets).toEqual([nodeSceneTarget('frame')]);
  });

  it.each(['loose', 'badge'])(
    'keeps selection outside the placed instance from opening it (%s)',
    async (selected) => {
      const s = setup([selected]);
      await click(s, PRESS.instanceCover);
      expect(s.selectedTargets).toEqual([nodeSceneTarget('instance')]);
    },
  );

  it('selects the instance root on the first click over a covering layer', async () => {
    const s = setup();

    await click(s, PRESS.instanceCover);

    expect(s.selectedTargets).toEqual([nodeSceneTarget('instance')]);
  });

  it('enters the covering logical layer on the completed second click', async () => {
    const s = setup();

    await click(s, PRESS.instanceCover);
    await click(s, PRESS.instanceCover);

    expect(s.selectedTargets).toEqual([instanceLayer('cover')]);
  });

  it('does not enter the logical layer when the second press is cancelled', async () => {
    const s = setup();
    await click(s, PRESS.instanceCover);

    await pressThenCancel(s, PRESS.instanceCover);

    expect(s.selectedTargets).toEqual([nodeSceneTarget('instance')]);
  });

  it('opens logical siblings and keeps another ordinary root frame child reachable', async () => {
    const s = setup();
    await click(s, PRESS.instanceCover);

    await click(s, PRESS.instanceBadge);

    expect(s.selectedTargets).toEqual([instanceLayer('badge')]);
    await click(s, PRESS.instanceCover);
    expect(s.selectedTargets).toEqual([instanceLayer('cover')]);
    await click(s, PRESS.small);
    expect(s.selectedTargets).toEqual([nodeSceneTarget('small')]);
  });

  it('does not move a subset of a mixed selection from over an entered instance sibling', async () => {
    const s = setup(['outer', 'soloVariant']);
    // The instance is inside the concrete selection box, but adding a logical
    // layer makes the overall selection ineligible for canvas movement.
    s.selectedTargets.push(instanceLayer('badge'));

    await drag(s, PRESS.instanceCover, { x: 40, y: 20 });

    expect(transformOf(s, 'outer')).toMatchObject({ x: 400, y: 400 });
    expect(transformOf(s, 'soloVariant')).toMatchObject({ x: 0, y: 0 });
    expect(transformOf(s, 'instance')).toMatchObject({ x: 800, y: 400 });
    expect(s.selectedTargets).toEqual([instanceLayer('cover')]);
  });
});

it('keeps the selected root frame grabbable on its blank body', async () => {
  const s = setup(['loose']);
  await drag(s, { x: 430, y: 100 }, { x: 30, y: 20 });
  expect(s.selectedIds).toEqual(new Set(['loose']));
  expect(transformOf(s, 'loose')).toMatchObject({ x: 430, y: 20 });
  expect(transformOf(s, 'small')).toMatchObject({ x: 50, y: 50 });
});
