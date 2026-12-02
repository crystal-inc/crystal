/**
 * Shared harness for the `SelectionHandler` tests: a minimal engine context, a
 * canvas, and a `pointermove`.
 *
 * Underscore-prefixed, so vitest's discovery glob never treats it as a suite —
 * the repo's convention for test support code.
 *
 * Extracted when a second suite needed it: the F-064 re-measurement drives the
 * same handler through the same context, and a second hand-built harness would
 * have measured a slightly different scene without anyone noticing.
 */
import { vi } from 'vitest';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import type { GesturePresence } from '../../src/core/PresenceProvider';
import type { ContainerLabelHitProvider } from '../../src/interactions/helpers/chromeHitTest';
import { reconcileSpatialIndex } from '../../src/systems/SpatialIndexSystem';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { WorldTransformCache, SpatialIndex } from '@repo/engine/geometry';
import { isApplePlatformUA } from '@repo/shared';
import {
  emptyComponentIndex,
  nodeIdsFromTargets,
  nodeSelection,
} from '../_sceneSelection';

export interface SelectionState {
  selectedIds: Set<string>;
  hoveredId: string | null;
  dropTargetFrameId: string | null;
}

export interface TestHarness {
  ctx: SharedEngineContext;
  selection: SelectionState;
  setActiveTool: (tool: string) => void;
  setLabelHit: (id: string | null) => void;
  setPresence: (presence: GesturePresence | null) => void;
  /** Deliver a key event to every handler subscribed through `ctx.keyboard`. */
  keydown: (e: KeyboardEvent) => void;
  keyup: (e: KeyboardEvent) => void;
}

export function makeHarness(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
): TestHarness {
  const selection: SelectionState = {
    selectedIds: new Set<string>(),
    hoveredId: null,
    dropTargetFrameId: null,
  };
  let activeTool = 'move';
  let labelHit: string | null = null;
  let localPresence: GesturePresence | null = null;
  const keydownListeners = new Set<(e: KeyboardEvent) => void>();
  const keyupListeners = new Set<(e: KeyboardEvent) => void>();

  const containerLabelsPlugin: ContainerLabelHitProvider = {
    hitTestLabel() {
      return labelHit === null ? null : { nodeId: labelHit, distancePx: 0 };
    },
  };

  // Real spatial index populated from the graph, matching production wiring —
  // the hover hit-test searches it for candidate filtering.
  const spatialIndex = new SpatialIndex();
  reconcileSpatialIndex(graph, spatialIndex, new Set(['__all__']));

  const ctx = {
    localScene: new LocalScene(graph),
    layers: {
      ui: { addChild: () => {} },
      content: { addChild: () => {} },
      background: { addChild: () => {} },
    },
    state: {
      isEditable: () => true,
      getGraph: () => graph,
      getActivePageId: () => 'page',
      getComponentIndex: () => emptyComponentIndex,
      getScene: () => ({
        nodes: graph.getAllNodes(),
        rootIds: graph.getRootIds(),
      }),
      getSelection: () =>
        nodeSelection(
          selection.selectedIds,
          selection.hoveredId,
          selection.dropTargetFrameId,
        ),
      getActiveTool: () => ({ activeTool, activeSubTool: '' }),
      getViewport: () => ({ x: 0, y: 0, scale: 1 }),
      getTheme: () => ({ selectionColor: 0x0d99ff }),
      getEditingState: () => ({ nodeId: null }),
      getEditingPathId: () => null,
      getLocks: () => ({
        isEscapeLocked: () => false,
        isEnterLocked: () => false,
      }),
      setHovered: vi.fn(
        (target: Parameters<SharedEngineContext['state']['setHovered']>[0]) => {
          selection.hoveredId = target?.kind === 'node' ? target.nodeId : null;
        },
      ),
      select: vi.fn(
        (targets: Parameters<SharedEngineContext['state']['select']>[0]) => {
          selection.selectedIds = new Set(nodeIdsFromTargets(targets));
        },
      ),
      toggleSelect: vi.fn(
        (
          target: Parameters<SharedEngineContext['state']['toggleSelect']>[0],
        ) => {
          if (target.kind !== 'node') return;
          const next = new Set(selection.selectedIds);
          if (next.has(target.nodeId)) next.delete(target.nodeId);
          else next.add(target.nodeId);
          selection.selectedIds = next;
        },
      ),
      clearSelection: vi.fn(() => {
        selection.selectedIds = new Set();
      }),
      setEditingPathId: vi.fn(),
      setDropTargetFrame: vi.fn(),
      setLock: vi.fn(),
      clearLock: vi.fn(),
      tryReleaseLock: vi.fn(),
      tryReleaseLocks: vi.fn(),
      setCursor: vi.fn(),
      commit: vi.fn(async () => undefined),
      commitEphemeral: (fn: () => void) => fn(),
      subscribe: () => () => {},
    },
    presence: {
      getLocalPresence: () => localPresence,
      setLocalPresence: (next: GesturePresence | null) => {
        localPresence = next;
      },
      getRemotePresences: () => new Map(),
      subscribe: () => () => {},
    },
    keyboard: {
      onKeydown: (listener: (e: KeyboardEvent) => void) => {
        keydownListeners.add(listener);
        return () => keydownListeners.delete(listener);
      },
      onKeyup: (listener: (e: KeyboardEvent) => void) => {
        keyupListeners.add(listener);
        return () => keyupListeners.delete(listener);
      },
    },
    worldTransformCache: new WorldTransformCache(),
    spatialIndex,
    textEditing: null,
    getPlugin: <T>(name: string): T | undefined =>
      name === 'containerLabels'
        ? (containerLabelsPlugin as unknown as T)
        : undefined,
    requestRender: () => {},
  };

  return {
    ctx: ctx as unknown as SharedEngineContext,
    selection,
    keydown: (e: KeyboardEvent) => {
      for (const listener of [...keydownListeners]) listener(e);
    },
    keyup: (e: KeyboardEvent) => {
      for (const listener of [...keyupListeners]) listener(e);
    },
    setActiveTool: (t: string) => {
      activeTool = t;
    },
    setLabelHit: (id: string | null) => {
      labelHit = id;
    },
    setPresence: (presence: GesturePresence | null) => {
      localPresence = presence;
    },
  };
}

export function makeCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    right: 800,
    bottom: 600,
    width: 800,
    height: 600,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect);
  return canvas;
}

export function move(x: number, y: number): PointerEvent {
  return new PointerEvent('pointermove', { clientX: x, clientY: y, button: 0 });
}

export function down(x: number, y: number): PointerEvent {
  return new PointerEvent('pointerdown', { clientX: x, clientY: y, button: 0 });
}

/** A press holding the deep-select modifier: Cmd on Apple, Ctrl elsewhere. */
export function primaryDown(x: number, y: number): PointerEvent {
  return new PointerEvent('pointerdown', {
    clientX: x,
    clientY: y,
    button: 0,
    ...(isApplePlatformUA(navigator.userAgent)
      ? { metaKey: true }
      : { ctrlKey: true }),
  });
}

/** The platform primary modifier (Cmd on Apple, Ctrl elsewhere) as event flags. */
export function primaryFlags(): { metaKey?: boolean; ctrlKey?: boolean } {
  return isApplePlatformUA(navigator.userAgent)
    ? { metaKey: true }
    : { ctrlKey: true };
}

export function up(x: number, y: number): PointerEvent {
  return new PointerEvent('pointerup', { clientX: x, clientY: y, button: 0 });
}

export function shiftDown(x: number, y: number): PointerEvent {
  return new PointerEvent('pointerdown', {
    clientX: x,
    clientY: y,
    button: 0,
    shiftKey: true,
  });
}

export function shiftUp(x: number, y: number): PointerEvent {
  return new PointerEvent('pointerup', {
    clientX: x,
    clientY: y,
    button: 0,
    shiftKey: true,
  });
}
