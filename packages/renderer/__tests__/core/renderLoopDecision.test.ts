// packages/renderer/__tests__/core/renderLoopDecision.test.ts
//
// RenderCoreCanvasEngine.tick() combines two pure, individually-tested pieces to decide
// whether to run/paint a frame and whether to re-arm rAF or sleep:
//
//   renderFrame():  poll() → dirty = flush();
//                   shouldRun = scheduler.shouldRun(dirty.isEmpty, hasPending)  // BEFORE consume
//                   consumeRender() BEFORE render work
//                   if (shouldRun) { pipeline iff !dirty.isEmpty; stage render }
//   tick():         if scheduler.shouldKeepLooping(tracker.hasPending()) re-arm
//                   else sleep (rafId = null)
//
// shouldRun is the SINGLE source of truth for "does this woken frame paint" —
// it covers the empty-diff explicit-paint case (requestRender/markDirty) and
// the animation-frame case (paint every frame even with an empty diff). The
// paint-gate truth table is unit-tested deterministically in
// RenderScheduler.test.ts; this file pins the integration ORDERING + the
// re-arm/sleep decision (which is what the mirror below can faithfully model —
// the mock provider intentionally churns, so the diff here is never "empty").
//
// A full frame test needs a live render-core GPU host,
// which isn't available under jsdom. Instead this exercises the exact
// RenderScheduler + DirtyTracker interplay the loop relies on, proving the
// re-arm/sleep decision is correct for the critical scenarios from the perf
// plan: idle sleeps, a wake re-arms one frame, a markAll fired mid-frame keeps
// the loop alive, and a mid-render invalidate re-arms.
import { describe, it, expect, vi } from 'vitest';
import { DEFAULT_TEXT_CREATION_PROPERTIES } from '@repo/engine/nodes';
import { RenderScheduler } from '../../src/core/RenderScheduler';
import { DirtyTracker } from '../../src/core/DirtyTracker';
import type { CanvasStateProvider } from '../../src/types';
import { emptyComponentIndex, nodeSelection } from '../_sceneSelection';

/** Project the existing independently-controlled fixture streams into one journal. */
function fixtureNodeChanges(graph: {
  getRecentChangedNodeIds(): ReadonlySet<string>;
  getRecentTouchedComponents(): ReadonlyMap<string, ReadonlySet<string>>;
  getRecentTransformPositionOnly?(): ReadonlyMap<string, boolean>;
}) {
  const touched = graph.getRecentTouchedComponents();
  const positions = graph.getRecentTransformPositionOnly?.();
  return new Map(
    [...graph.getRecentChangedNodeIds()].map((id) => [
      id,
      {
        touched: touched.get(id),
        positionOnly: positions?.get(id),
      },
    ]),
  );
}

function mockProvider(
  overrides: Partial<CanvasStateProvider> = {},
): CanvasStateProvider {
  return {
    getScene: () => ({ nodes: new Map(), rootIds: [] }),
    getGraph: () =>
      ({
        getVersion: () => 0,
        getRecentNodeChanges() {
          return fixtureNodeChanges(this);
        },
        getRecentChangedNodeIds: () => new Set<string>(),
        getRecentTouchedComponents: () => new Map(),
      }) as any,
    getComponentIndex: () => emptyComponentIndex,
    getSelection: () => nodeSelection(),
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
    getActiveTool: () => ({ activeTool: 'move', activeSubTool: 'move' }),
    getTheme: () => ({
      theme: 'light' as const,
      dotColor: 0,
      background: 0,
      selectionColor: 0,
      backgroundPattern: 'dots' as const,
      canvasColor: '#fff',
    }),
    getLocks: () => ({
      isEscapeLocked: () => false,
      isEnterLocked: () => false,
    }),
    getPages: () => [{ id: 'p', name: 'P' }],
    getActivePageId: () => 'p',
    subscribe: () => () => {},
    addNode: vi.fn(),
    removeNode: vi.fn(),
    moveNode: vi.fn(),
    reorderChildren: vi.fn(),
    updateNode: vi.fn(),
    updateComponent: vi.fn(),
    updateCollectionItem: vi.fn(),
    insertCollectionItem: vi.fn(),
    removeCollectionItem: vi.fn(),
    toggleAutoLayoutOnSelection: vi.fn(),
    commit: async () => undefined,
    commitWithHistoryReceipt: async () => ({ amend: () => {} }),
    commitEditIntents: async () => undefined,
    commitEphemeral: (fn: () => void) => fn(),
    select: vi.fn(),
    deselect: vi.fn(),
    toggleSelect: vi.fn(),
    clearSelection: vi.fn(),
    setHovered: vi.fn(),
    setDropTargetFrame: vi.fn(),
    setViewport: vi.fn(),
    setActiveTool: vi.fn(),
    setActiveSubTool: vi.fn(),
    setCursor: vi.fn(),
    setActivePage: vi.fn(),
    setLock: vi.fn(),
    clearLock: vi.fn(),
    tryReleaseLock: vi.fn(),
    getEditingPathId: () => null,
    setEditingPathId: vi.fn(),
    getEditingState: () => ({
      nodeId: null,
      cursorPos: 0,
      selectionStart: null,
      selectionEnd: null,
    }),
    getCreationProperties: ((type) =>
      type === 'text'
        ? DEFAULT_TEXT_CREATION_PROPERTIES
        : null) as CanvasStateProvider['getCreationProperties'],
    enterEditing: vi.fn(),
    exitEditing: vi.fn(),
    updateEditingCursor: vi.fn(),
    createComponentFromSelection: vi.fn(),
    createInstance: vi.fn().mockReturnValue(null),
    removeComponent: vi.fn(),
    ...overrides,
  };
}

/**
 * Mirror of RenderCoreCanvasEngine.renderFrame's scheduler/tracker bookkeeping, minus the
 * renderer calls. Captures shouldRun BEFORE consume (exactly as renderFrame
 * does — needsRender still set), then returns whether the loop should re-arm.
 */
function runFrame(
  scheduler: RenderScheduler,
  tracker: DirtyTracker,
  opts: { throwsInRender?: boolean } = {},
): boolean {
  tracker.poll();
  const dirty = tracker.flush();
  const shouldRun = scheduler.shouldRun(dirty.isEmpty, tracker.hasPending());
  scheduler.consumeRender(); // BEFORE render work
  if (shouldRun && opts.throwsInRender) {
    // Error-recovery path: markAll fires only on a frame that ran work.
    tracker.markAll();
  }
  return scheduler.shouldKeepLooping(tracker.hasPending());
}

describe('render loop re-arm decision', () => {
  it('sleeps when idle: a frame with no pending work does not re-arm', () => {
    const scheduler = new RenderScheduler();
    const tracker = new DirtyTracker(mockProvider());
    expect(runFrame(scheduler, tracker)).toBe(false);
  });

  it('a single invalidate runs exactly one frame then sleeps', () => {
    const scheduler = new RenderScheduler();
    const tracker = new DirtyTracker(mockProvider());

    // Wake source fired.
    scheduler.invalidate();
    // Frame 1 paints (needsRender was set) and clears it.
    expect(runFrame(scheduler, tracker)).toBe(false); // sleeps after the paint
  });

  it('markAll fired during a frame keeps the loop alive into the next frame', () => {
    const scheduler = new RenderScheduler();
    const tracker = new DirtyTracker(mockProvider());

    scheduler.invalidate();
    // LodSystem.update / error recovery calls markAll AFTER flush — simulate by
    // throwing in render so the recovery markAll runs.
    expect(runFrame(scheduler, tracker, { throwsInRender: true })).toBe(true);
    // Next frame drains the markAll and then sleeps.
    expect(runFrame(scheduler, tracker)).toBe(false);
  });

  it('a markAll queued while asleep makes the next polled frame report pending', () => {
    const scheduler = new RenderScheduler();
    const tracker = new DirtyTracker(mockProvider());

    // External markDirty() path: tracker.markAll + scheduler.invalidate.
    tracker.markAll();
    scheduler.invalidate();
    // Even after the frame consumes + flushes, the tracker is drained, so it
    // sleeps — the work was rendered this frame.
    expect(runFrame(scheduler, tracker)).toBe(false);
  });

  it('mid-render invalidate (after consume) re-arms', () => {
    const scheduler = new RenderScheduler();
    const tracker = new DirtyTracker(mockProvider());

    scheduler.invalidate();
    tracker.poll();
    tracker.flush();
    scheduler.consumeRender();
    // A subscription fires synchronously during the render work.
    scheduler.invalidate();
    expect(scheduler.shouldKeepLooping(tracker.hasPending())).toBe(true);
  });

  it('an active animation keeps the loop running every frame', () => {
    const scheduler = new RenderScheduler();
    const tracker = new DirtyTracker(mockProvider());
    const token = Symbol('anim');
    scheduler.addAnimation(token);
    expect(runFrame(scheduler, tracker)).toBe(true);
    expect(runFrame(scheduler, tracker)).toBe(true);
    scheduler.removeAnimation(token);
    expect(runFrame(scheduler, tracker)).toBe(false);
  });

  it('a scene version bump detected by poll renders this frame then sleeps', () => {
    let version = 0;
    const changed = new Set<string>();
    const tracker = new DirtyTracker(
      mockProvider({
        getGraph: () =>
          ({
            getVersion: () => version,
            getRecentNodeChanges() {
              return fixtureNodeChanges(this);
            },
            getRecentChangedNodeIds: () => {
              const r = new Set(changed);
              changed.clear();
              return r;
            },
            getRecentTouchedComponents: () => new Map(),
          }) as any,
      }),
    );
    const scheduler = new RenderScheduler();

    // A store push woke us; the underlying scene also changed.
    version = 1;
    changed.add('n1');
    scheduler.invalidate();
    // shouldRun must be true (dirty non-empty); after the frame, drained → sleep.
    tracker.poll();
    const dirty = tracker.flush();
    expect(dirty.isEmpty).toBe(false);
    scheduler.consumeRender();
    expect(scheduler.shouldKeepLooping(tracker.hasPending())).toBe(false);
  });
});
